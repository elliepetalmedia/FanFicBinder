import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { act, createElement } from "react";
import { JSDOM } from "jsdom";
import JSZip from "jszip";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EpubCoverForm } from "../client/src/components/reading/EpubCoverForm";
import { openEpubArchive } from "../client/src/lib/epubArchive";
import { createEpubBlob } from "../client/src/lib/exporters/epub";
import { repackageEpubWithResources } from "../client/src/lib/epubMetadataArchive";
import type { CoverExportReply, CoverExportRequest } from "../client/src/lib/epubCoverWorkerProtocol";
import type { ArchiveReply, ArchiveRequest } from "../client/src/lib/epubWorkerProtocol";
import { createEpub3InspectorFixture } from "./fixtures/epubInspectorFixtures";

class LocalArchiveWorker {
  static instances: LocalArchiveWorker[] = [];
  onmessage: ((event: { data: ArchiveReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  file?: File;
  exported?: Blob;
  private reader?: Awaited<ReturnType<typeof openEpubArchive>>;

  constructor() {
    LocalArchiveWorker.instances.push(this);
  }

  postMessage(message: ArchiveRequest | CoverExportRequest) {
    if ("replacements" in message) {
      void this.export(message);
      return;
    }
    if (message.type === "open") this.file = message.file;
    void this.process(message);
  }

  private async export(message: CoverExportRequest) {
    const reply = this.onmessage as ((event: { data: CoverExportReply }) => void) | null;
    try {
      const result = await repackageEpubWithResources(message.file, message.packagePath, message.replacements, message.additions);
      this.exported = result.blob;
      reply?.({ data: { ok: true, result } });
    } catch (error) {
      reply?.({ data: { ok: false, message: String(error) } });
    }
  }

  terminate() {
    this.terminated = true;
  }

  private async process(message: ArchiveRequest) {
    try {
      if (message.type === "open") {
        this.reader = await openEpubArchive(message.file);
        this.reply(message.id, {
          type: "index",
          count: this.reader.entryCount,
          entries: this.reader.paths.map((path) => [path, this.reader!.size(path)!]),
        });
      } else {
        assert.ok(this.reader);
        const bytes = await this.reader.read(message.path, message.maxBytes);
        this.reply(message.id, { type: "entry", bytes });
      }
    } catch (problem) {
      this.onmessage?.({
        data: { id: message.id, ok: false, message: problem instanceof Error ? problem.message : "fixture worker error" },
      });
    }
  }

  private reply(id: number, payload: Extract<ArchiveReply, { ok: true }>["payload"]) {
    this.onmessage?.({ data: { id, ok: true, payload } });
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function createCoverlessBook(filename: string, fixedLayout = false) {
  const archive = await JSZip.loadAsync(await createEpub3InspectorFixture());
  const packageFile = archive.file("OPS/Book Files/package.opf");
  assert.ok(packageFile);
  let packageXml = await packageFile.async("string");
  packageXml = packageXml.replace(/\s*<item id="cover"[^>]*\/>/, "");
  if (fixedLayout) {
    packageXml = packageXml.replace(/(<metadata\b[^>]*>)/, "$1<meta property=\"rendition:layout\">pre-paginated</meta>");
  }
  archive.file("OPS/Book Files/package.opf", packageXml);
  archive.remove("OPS/Images/cover.png");
  archive.file("mimetype", "application/epub+zip", { compression: "STORE" });
  return new File([await archive.generateAsync({ type: "uint8array", compression: "DEFLATE" })], filename, {
    type: "application/epub+zip",
  });
}

test("cover artwork guards navigation and refresh until discard or download", async () => {
  LocalArchiveWorker.instances = [];
  const png = await fixtureCoverPng();
  const book = await createCoverlessBook("Unsaved cover.epub");
  let confirm = false;
  let prompts = 0;
  let bitmapCloses = 0;
  const harness = await mountForm({
    confirmNavigation() {
      prompts += 1;
      return confirm;
    },
    async createImageBitmap() {
      return { width: 80, height: 120, close() { bitmapCloses += 1; } } as ImageBitmap;
    },
  });
  try {
    const untouchedNavigation = harness.navigateInternally();
    assert.equal(untouchedNavigation.reachedBubble, true);
    assert.equal(prompts, 0, "an untouched form does not ask before navigation");
    assert.equal(harness.dispatchBeforeUnload(), false);

    await harness.selectFile("cover-epub-file", book);
    await harness.waitFor(() => harness.container.textContent?.includes(book.name) === true, "the EPUB to open");
    await harness.selectFile("cover-image-file", new File([png], "replacement.png", { type: "image/png" }));
    await harness.waitFor(() => harness.container.querySelector("#cover-fit") !== null, "replacement image controls");
    await act(async () => {
      const format = harness.container.querySelector<HTMLSelectElement>("#cover-format")!;
      format.value = "image/png";
      format.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    await harness.waitFor(() => Array.from(harness.container.querySelectorAll("button"))
      .some((button) => button.textContent === "Review cover change" && !button.disabled), "the replacement preview");
    assert.equal(harness.dispatchBeforeUnload(), true);

    const cancelledNavigation = harness.navigateInternally();
    assert.equal(cancelledNavigation.defaultPrevented, true);
    assert.equal(cancelledNavigation.reachedBubble, false);
    assert.equal(prompts, 1);
    assert.ok(harness.container.querySelector("#cover-fit"), "cancelling navigation preserves the crop controls");

    await harness.click("Review cover change");
    await harness.waitFor(() => harness.container.textContent?.includes("Generate updated EPUB") === true, "cover review");
    await harness.click("Generate updated EPUB");
    await harness.waitFor(() => harness.container.textContent?.includes("Download updated EPUB") === true, "the prepared EPUB");
    const cancelledGeneratedNavigation = harness.navigateInternally();
    assert.equal(cancelledGeneratedNavigation.defaultPrevented, true);
    assert.equal(prompts, 2, "an undownloaded result remains protected");
    assert.match(harness.container.textContent ?? "", /Download updated EPUB/);

    confirm = true;
    const confirmedNavigation = harness.navigateInternally();
    assert.equal(confirmedNavigation.reachedBubble, true, "confirming discard allows navigation to continue");
    assert.equal(prompts, 3);
  } finally {
    await harness.unmount();
  }
  assert.equal(bitmapCloses, 1, "discarding the session closes the decoded local image");
  assert.deepEqual(new Set(harness.revokedUrls), new Set(harness.createdUrls), "discarding the session releases its preview URLs");
});

test("cover download hands the sanitized edited EPUB filename to the browser", async () => {
  LocalArchiveWorker.instances = [];
  const png = await fixtureCoverPng();
  const filename = "雪の森.epub";
  const book = await createCoverlessBook(filename);
  const image = new File([png], "replacement.png", { type: "image/png" });
  let prompts = 0;
  const harness = await mountForm({
    confirmNavigation() {
      prompts += 1;
      return false;
    },
  });
  try {
    await makeDownloadReady(harness, book, image, false);
    await harness.click("Download updated EPUB");
    assert.equal(harness.downloads.length, 1);
    assert.equal(harness.downloads[0].filename, "雪の森-cover-edited.epub");
    const navigation = harness.navigateInternally();
    assert.equal(navigation.reachedBubble, true);
    assert.equal(prompts, 0, "a requested download clears the cover editor's unsaved state");
  } finally {
    await harness.unmount();
  }
});

async function fixtureCoverPng() {
  const archive = await JSZip.loadAsync(await createEpub3InspectorFixture());
  const cover = archive.file("OPS/Images/cover.png");
  assert.ok(cover);
  return cover.async("uint8array");
}

async function createSpineNavBook(ambiguous: boolean) {
  const archive = await JSZip.loadAsync(await createEpub3InspectorFixture());
  const packagePath = "OPS/Book Files/package.opf";
  const navPath = "OPS/Navigation/nav.xhtml";
  const xhtml = (body: string) => `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Cover</title></head><body>${body}</body></html>`;
  const cover = '<section epub:type="cover"><img src="../Images/cover.png" alt="Original cover"/></section>';
  archive.file("OPS/Text/cover.xhtml", xhtml(cover));
  if (ambiguous) archive.file("OPS/Text/other-cover.xhtml", xhtml(cover));
  archive.file(navPath, xhtml('<nav epub:type="toc"><ol><li><a href="../Text/chapter-one.xhtml">Chapter</a></li></ol></nav><nav epub:type="landmarks"><ol><li><a epub:type="cover" href="../Text/cover.xhtml">Cover</a></li></ol></nav>'));
  const opf = (await archive.file(packagePath)!.async("string"))
    .replace("</manifest>", '<item id="cover-page" href="../Text/cover.xhtml" media-type="application/xhtml+xml"/>' +
      (ambiguous ? '<item id="other-cover" href="../Text/other-cover.xhtml" media-type="application/xhtml+xml"/>' : "") + "</manifest>")
    .replace("<spine>", '<spine><itemref idref="nav"/><itemref idref="cover-page"/>' +
      (ambiguous ? '<itemref idref="other-cover"/>' : ""));
  archive.file(packagePath, opf);
  archive.file("mimetype", "application/epub+zip", { compression: "STORE" });
  return new File([await archive.generateAsync({ type: "uint8array", compression: "DEFLATE" })], "Spine nav.epub", {
    type: "application/epub+zip",
  });
}

interface HarnessOptions {
  initialImage?: File;
  createImageBitmap?: (blob: Blob) => Promise<ImageBitmap>;
  confirmNavigation?: () => boolean;
}

async function mountForm(options: HarnessOptions = {}) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://example.test/" });
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (name: string, value: unknown) => {
    savedGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("navigator", dom.window.navigator);
  setGlobal("HTMLElement", dom.window.HTMLElement);
  setGlobal("Element", dom.window.Element);
  setGlobal("Node", dom.window.Node);
  setGlobal("DOMParser", dom.window.DOMParser);
  setGlobal("XMLSerializer", dom.window.XMLSerializer);
  setGlobal("Event", dom.window.Event);
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setGlobal("React", React);
  setGlobal("Worker", LocalArchiveWorker);
  setGlobal("location", dom.window.location);
  Object.defineProperty(dom.window, "confirm", { configurable: true, value: options.confirmNavigation ?? (() => false) });
  setGlobal("createImageBitmap", options.createImageBitmap ?? (async () => ({
    width: 80,
    height: 120,
    close() {},
  } as ImageBitmap)));
  setGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0));
  setGlobal("cancelAnimationFrame", (handle: number) => clearTimeout(handle));

  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  const blobs = new Map<string, Blob>();
  const downloads: Array<{ filename: string; blob: Blob }> = [];
  const previousCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const previousRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (blob: Blob) => {
      const url = `blob:epub-form-${createdUrls.length + 1}`;
      createdUrls.push(url);
      blobs.set(url, blob);
      return url;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: (url: string) => revokedUrls.push(url),
  });

  const document = dom.window.document;
  const originalCreateElement = document.createElement.bind(document);
  Object.defineProperty(document, "createElement", {
    configurable: true,
    value: (tag: string) => {
      if (tag.toLowerCase() === "a") {
        const anchor = originalCreateElement("a");
        anchor.click = () => {
          const blob = blobs.get(anchor.href);
          if (blob && anchor.download) downloads.push({ filename: anchor.download, blob });
        };
        return anchor;
      }
      if (tag.toLowerCase() !== "canvas") return originalCreateElement(tag);
      let width = 0;
      let height = 0;
      const context = {
        clearRect() {}, fillRect() {}, drawImage() {},
        set imageSmoothingEnabled(_value: boolean) {},
        set imageSmoothingQuality(_value: string) {},
        set fillStyle(_value: string) {},
      };
      return {
        get width() { return width; }, set width(value: number) { width = value; },
        get height() { return height; }, set height(value: number) { height = value; },
        getContext() { return context; },
        toBlob(callback: BlobCallback, type = "image/png") {
          void fixtureCoverPng().then((png) => callback(new Blob([png], { type })));
        },
      } as unknown as HTMLCanvasElement;
    },
  });

  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (initialImage?: File) => createElement(EpubCoverForm, {
    ...(initialImage ? { initialImage, analyticsContext: "cover-studio" as const } : {}),
  });
  await act(async () => root.render(createElement(EpubCoverForm, {
    ...(options.initialImage ? { initialImage: options.initialImage, analyticsContext: "cover-studio" as const } : {}),
  })));

  const selectFile = async (id: string, ...files: File[]) => {
    await act(async () => {
      const input = container.querySelector<HTMLInputElement>(`#${id}`);
      assert.ok(input, `expected #${id} file input`);
      Object.defineProperty(input, "files", { configurable: true, value: files });
      input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
  };
  const click = async (label: string) => {
    await act(async () => {
      const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes(label));
      assert.ok(button, `expected button containing ${label}`);
      button.click();
    });
  };
  const navigateInternally = () => {
    const anchor = document.createElement("a");
    anchor.href = "/next/";
    anchor.textContent = "Next";
    document.body.append(anchor);
    let reachedBubble = false;
    const containNavigation = (event: Event) => {
      reachedBubble = true;
      event.preventDefault();
    };
    document.addEventListener("click", containNavigation);
    const event = new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    anchor.dispatchEvent(event);
    document.removeEventListener("click", containNavigation);
    anchor.remove();
    return { defaultPrevented: event.defaultPrevented, reachedBubble };
  };
  const dispatchBeforeUnload = () => {
    const event = new dom.window.Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    dom.window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  const setInitialImage = async (initialImage: File) => {
    await act(async () => root.render(render(initialImage)));
  };
  const waitFor = async (predicate: () => boolean, description: string) => {
    const deadline = Date.now() + 5_000;
    while (!predicate()) {
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${description}. Text was: ${container.textContent}`);
      await flush();
    }
  };
  const unmount = async () => {
    await act(async () => root.unmount());
    Object.defineProperty(URL, "createObjectURL", previousCreate ?? { configurable: true, value: undefined });
    Object.defineProperty(URL, "revokeObjectURL", previousRevoke ?? { configurable: true, value: undefined });
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  };

  return { container, createdUrls, revokedUrls, downloads, selectFile, setInitialImage, click, navigateInternally, dispatchBeforeUnload, flush, waitFor, unmount };
}

async function makeDownloadReady(
  harness: Awaited<ReturnType<typeof mountForm>>,
  book: File,
  image: File,
  studio: boolean,
) {
  await harness.selectFile("cover-epub-file", book);
  await harness.waitFor(() => harness.container.textContent?.includes(book.name) === true, `${book.name} to open`);
  if (studio) {
    await harness.waitFor(() => harness.container.textContent?.includes("Studio cover ready for review.") === true, "Studio cover validation");
  } else {
    await harness.selectFile("cover-image-file", image);
    await harness.waitFor(() => harness.container.querySelector("#cover-format") !== null, "cover adjustment controls");
    await act(async () => {
      const fit = harness.container.querySelector<HTMLSelectElement>("#cover-fit")!;
      fit.value = "fill";
      fit.dispatchEvent(new window.Event("change", { bubbles: true }));
      const format = harness.container.querySelector<HTMLSelectElement>("#cover-format")!;
      format.value = "image/png";
      format.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    await act(async () => {
      const setRange = (selector: string, value: string) => {
        const input = harness.container.querySelector<HTMLInputElement>(selector)!;
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
      };
      setRange("#cover-cropX", "23");
      setRange("#cover-cropY", "67");
    });
  }
  await harness.waitFor(() => Array.from(harness.container.querySelectorAll("button"))
    .some((button) => button.textContent === "Review cover change" && !button.disabled), "the replacement cover preview");
  await harness.click("Review cover change");
  await harness.waitFor(() => harness.container.textContent?.includes("Generate updated EPUB") === true, "cover review");
  await harness.click("Generate updated EPUB");
  await harness.waitFor(() => harness.container.textContent?.includes("Download updated EPUB") === true, "verified cover export");
}

function delayFileRead(file: File) {
  const original = file.arrayBuffer.bind(file);
  const gate = deferred<ArrayBuffer>();
  const started = deferred<void>();
  Object.defineProperty(file, "arrayBuffer", {
    configurable: true,
    value: () => {
      started.resolve();
      return gate.promise;
    },
  });
  return {
    started: started.promise,
    async release() { gate.resolve(await original()); },
  };
}

test("a late review cannot replace a newer unsupported EPUB", async () => {
  LocalArchiveWorker.instances = [];
  const png = await fixtureCoverPng();
  const approvedImage = new File([png], "studio-cover.png", { type: "image/png" });
  const firstBook = await createCoverlessBook("A supported.epub");
  const unsupportedBook = await createCoverlessBook("B fixed-layout.epub", true);
  const harness = await mountForm({ initialImage: approvedImage });
  try {
    await harness.selectFile("cover-epub-file", firstBook, unsupportedBook);
    const selectionNotice = () => [...harness.container.querySelectorAll('[role="status"]')]
      .map((element) => element.textContent).join(" ");
    assert.match(selectionNotice(), /No new book was opened\. No EPUB is selected/);
    assert.equal(LocalArchiveWorker.instances.length, 0);
    await harness.selectFile("cover-epub-file", firstBook);
    await harness.waitFor(() => harness.container.textContent?.includes("Studio cover ready for review.") === true, "the studio artwork to load");

    const delayedReviewRead = delayFileRead(firstBook);
    const priorWorkers = LocalArchiveWorker.instances.length;
    await harness.click("Review cover change");
    await delayedReviewRead.started;
    const [reviewWorker] = LocalArchiveWorker.instances.slice(priorWorkers);
    assert.equal(reviewWorker?.file, firstBook);
    assert.equal(reviewWorker.terminated, false);
    await harness.selectFile("cover-epub-file", firstBook, unsupportedBook);
    assert.match(selectionNotice(), /No new book was opened\. Active EPUB: A supported\.epub\. Its cover review is still in progress/);
    assert.equal(reviewWorker.terminated, false);
    assert.equal(LocalArchiveWorker.instances.length, priorWorkers + 1);

    await harness.selectFile("cover-epub-file", unsupportedBook);
    assert.equal(reviewWorker.terminated, true);
    await harness.waitFor(() => harness.container.textContent?.includes("B fixed-layout.epub") === true, "the replacement EPUB");
    assert.match(harness.container.textContent ?? "", /fixed-layout/i);
    assert.doesNotMatch(harness.container.textContent ?? "", /Review cover change/);

    await delayedReviewRead.release();
    await harness.flush();
    assert.match(harness.container.textContent ?? "", /B fixed-layout\.epub/);
    assert.match(harness.container.textContent ?? "", /fixed-layout/i);
    assert.doesNotMatch(harness.container.textContent ?? "", /Review cover change/);
  } finally {
    await harness.unmount();
  }
});

test("Studio image validation can retry in place and standalone cover selection remains available", async () => {
  LocalArchiveWorker.instances = [];
  const png = await fixtureCoverPng();
  const approvedImage = new File([png], "studio-cover.png", { type: "image/png" });
  const book = await createCoverlessBook("supported.epub");
  let decoderCalls = 0;
  const studio = await mountForm({
    initialImage: approvedImage,
    async createImageBitmap() {
      decoderCalls += 1;
      if (decoderCalls === 1) throw new Error("temporary decoder error");
      return { width: 80, height: 120, close() {} } as ImageBitmap;
    },
  });
  try {
    await studio.selectFile("cover-epub-file", book);
    await studio.waitFor(() => studio.container.textContent?.includes("Retry cover validation") === true, "the in-place image retry");
    assert.match(studio.container.textContent ?? "", /supported\.epub/);
    assert.ok(studio.container.querySelector("#cover-epub-file"));

    await studio.click("Retry cover validation");
    await studio.waitFor(() => studio.container.textContent?.includes("Studio cover ready for review.") === true, "the retry to validate the cover");
    assert.equal(studio.container.querySelector("#cover-image-file"), null);
    assert.equal(decoderCalls, 2);
    assert.deepEqual(new Uint8Array(await approvedImage.arrayBuffer()), png);
  } finally {
    await studio.unmount();
  }

  const standalone = await mountForm();
  try {
    await standalone.selectFile("cover-epub-file", book);
    await standalone.waitFor(() => standalone.container.textContent?.includes("supported.epub") === true, "the standalone EPUB to open");
    assert.ok(standalone.container.querySelector("#cover-image-file"));
    await standalone.selectFile("cover-image-file", approvedImage);
    await standalone.waitFor(() => standalone.container.textContent?.includes("Replacement image ready to adjust.") === true, "standalone cover image validation");
    assert.ok(standalone.container.querySelector("#cover-aspect"));
    assert.ok(standalone.container.querySelector("#cover-fit"));
  } finally {
    await standalone.unmount();
  }
});

test("a rejected selection preserves the review and generated EPUB for the active book", async () => {
  LocalArchiveWorker.instances = [];
  const png = await fixtureCoverPng();
  const image = new File([png], "approved.png", { type: "image/png" });
  const book = await createCoverlessBook("current.epub");
  const other = await createCoverlessBook("other.epub");
  const original = await book.arrayBuffer();
  const harness = await mountForm({ initialImage: image });
  try {
    await harness.selectFile("cover-epub-file", book);
    await harness.waitFor(() => harness.container.textContent?.includes("Studio cover ready for review.") === true, "approved cover");
    const delayedRead = delayFileRead(book);
    await harness.click("Review cover change");
    await delayedRead.started;
    await harness.selectFile("cover-epub-file", book, other);
    await delayedRead.release();
    await harness.waitFor(() => harness.container.textContent?.includes("Its cover change is ready for your review.") === true,
      "review completion for the previous book");
    await harness.click("Generate updated EPUB");
    await harness.waitFor(() => harness.container.textContent?.includes("Download updated EPUB") === true, "generated EPUB");
    await harness.selectFile("cover-epub-file", book, other);
    assert.match(harness.container.textContent ?? "", /No new book was opened\. Active EPUB: current\.epub\. Its updated EPUB is still available to download/);
    const exported = LocalArchiveWorker.instances.find((worker) => worker.exported)?.exported;
    assert.ok(exported);
    const archive = await JSZip.loadAsync(await exported.arrayBuffer());
    const opf = await archive.file("OPS/Book Files/package.opf")!.async("string");
    const manifest = new DOMParser().parseFromString(opf, "application/xml");
    const cover = [...manifest.getElementsByTagNameNS("http://www.idpf.org/2007/opf", "item")]
      .find((item) => item.getAttribute("properties")?.split(/\s+/).includes("cover-image"));
    assert.equal(cover?.getAttribute("media-type"), "image/png");
    const path = new URL(cover!.getAttribute("href")!, "https://example.test/OPS/Book%20Files/package.opf").pathname;
    assert.deepEqual(await archive.file(decodeURIComponent(path.slice(1)))!.async("uint8array"), png);
    assert.deepEqual(await book.arrayBuffer(), original);
  } finally {
    await harness.unmount();
  }
});

test("a failed EPUB replacement keeps each entry point's ready cover session and a later EPUB replaces it", async () => {
  const png = await fixtureCoverPng();
  const image = new File([png], "approved.png", { type: "image/png" });
  for (const studio of [false, true]) {
    LocalArchiveWorker.instances = [];
    const book = await createCoverlessBook("current.epub");
    const replacement = await createCoverlessBook("replacement.epub");
    const harness = await mountForm(studio ? { initialImage: image } : {});
    try {
      await makeDownloadReady(harness, book, image, studio);
      const priorPreviewUrls = [...harness.createdUrls];
      assert.ok(priorPreviewUrls.length > 0);

      await harness.selectFile("cover-epub-file", new File(["not an EPUB"], "broken.epub", { type: "application/epub+zip" }));
      await harness.waitFor(() => Boolean(harness.container.querySelector('[role="alert"]')?.textContent), "the failed EPUB replacement notice");
      assert.match(harness.container.textContent ?? "", /current\.epub/);
      assert.ok(harness.container.querySelector("#cover-review-heading"));
      assert.ok(Array.from(harness.container.querySelectorAll("button")).some((button) => button.textContent?.includes("Download updated EPUB")));
      assert.deepEqual(harness.revokedUrls.filter((url) => priorPreviewUrls.includes(url)), []);
      if (!studio) {
        assert.equal(harness.container.querySelector<HTMLSelectElement>("#cover-fit")?.value, "fill");
        assert.equal(harness.container.querySelector<HTMLInputElement>("#cover-cropX")?.value, "23");
        assert.equal(harness.container.querySelector<HTMLInputElement>("#cover-cropY")?.value, "67");
      }

      await harness.click("Download updated EPUB");
      assert.equal(harness.downloads.length, 1);
      const downloaded = await JSZip.loadAsync(await harness.downloads[0].blob.arrayBuffer());
      assert.equal(await downloaded.file("mimetype")!.async("string"), "application/epub+zip");
      const replacedSessionUrls = [...harness.createdUrls];

      await harness.selectFile("cover-epub-file", replacement);
      await harness.waitFor(() => harness.container.textContent?.includes("replacement.epub") === true, "the successful EPUB replacement");
      if (studio) await harness.waitFor(() => harness.container.textContent?.includes("Studio cover ready for review.") === true, "the replacement book's Studio artwork");
      assert.equal(harness.container.querySelector("#cover-review-heading"), null);
      assert.doesNotMatch(harness.container.textContent ?? "", /Generate updated EPUB|Download updated EPUB/);
      assert.ok(replacedSessionUrls.length > priorPreviewUrls.length);
      assert.ok(replacedSessionUrls.every((url) => harness.revokedUrls.includes(url)));
    } finally {
      await harness.unmount();
    }
  }
});

test("a failed image replacement keeps preview, crop, review, and download in both entry points", async () => {
  const png = await fixtureCoverPng();
  const image = new File([png], "approved.png", { type: "image/png" });
  let failNextDecode = false;
  for (const studio of [false, true]) {
    LocalArchiveWorker.instances = [];
    failNextDecode = false;
    const book = await createCoverlessBook(studio ? "studio-current.epub" : "standalone-current.epub");
    const replacement = new File([png], "bad-decoder-replacement.png", { type: "image/png" });
    const harness = await mountForm({
      ...(studio ? { initialImage: image } : {}),
      async createImageBitmap() {
        if (failNextDecode) {
          failNextDecode = false;
          throw new Error("decoder rejected the replacement");
        }
        return { width: 80, height: 120, close() {} } as ImageBitmap;
      },
    });
    try {
      await makeDownloadReady(harness, book, image, studio);
      const priorPreviewUrls = [...harness.createdUrls];
      assert.ok(priorPreviewUrls.length > 0);
      failNextDecode = true;

      if (studio) await harness.setInitialImage(replacement);
      else await harness.selectFile("cover-image-file", replacement);
      await harness.waitFor(() => Boolean(harness.container.querySelector('[role="alert"]')?.textContent), "the failed image replacement notice");
      assert.match(harness.container.textContent ?? "", new RegExp(book.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.ok(harness.container.querySelector("#cover-review-heading"));
      assert.ok(Array.from(harness.container.querySelectorAll("button")).some((button) => button.textContent?.includes("Download updated EPUB")));
      assert.ok(harness.container.querySelector('img[alt="Replacement preview"]'));
      assert.deepEqual(harness.revokedUrls.filter((url) => priorPreviewUrls.includes(url)), []);
      if (!studio) {
        assert.equal(harness.container.querySelector<HTMLSelectElement>("#cover-fit")?.value, "fill");
        assert.equal(harness.container.querySelector<HTMLInputElement>("#cover-cropX")?.value, "23");
        assert.equal(harness.container.querySelector<HTMLInputElement>("#cover-cropY")?.value, "67");
      }

      await harness.click("Download updated EPUB");
      assert.equal(harness.downloads.length, 1);
      const downloaded = await JSZip.loadAsync(await harness.downloads[0].blob.arrayBuffer());
      assert.equal(await downloaded.file("mimetype")!.async("string"), "application/epub+zip");
      const replacedSessionUrls = [...harness.createdUrls];

      const approvedReplacement = new File([png], "approved-replacement.png", { type: "image/png" });
      if (studio) await harness.setInitialImage(approvedReplacement);
      else {
        await harness.selectFile("cover-image-file", approvedReplacement);
        await harness.waitFor(() => harness.container.querySelector("#cover-format") !== null, "replacement image adjustment controls");
        await act(async () => {
          const format = harness.container.querySelector<HTMLSelectElement>("#cover-format")!;
          format.value = "image/png";
          format.dispatchEvent(new window.Event("change", { bubbles: true }));
        });
      }
      await harness.waitFor(() => studio
        ? harness.container.textContent?.includes("Studio cover ready for review.") === true
        : Array.from(harness.container.querySelectorAll("button")).some((button) => button.textContent === "Review cover change" && !button.disabled),
      "the successful image replacement");
      assert.equal(harness.container.querySelector("#cover-review-heading"), null);
      assert.doesNotMatch(harness.container.textContent ?? "", /Generate updated EPUB|Download updated EPUB/);
      assert.ok(replacedSessionUrls.length > priorPreviewUrls.length);
      assert.ok(replacedSessionUrls.every((url) => harness.revokedUrls.includes(url)));
    } finally {
      await harness.unmount();
    }
  }
});

test("a superseded EPUB and Studio image candidate cannot replace the newest selection", async () => {
  LocalArchiveWorker.instances = [];
  const png = await fixtureCoverPng();
  const image = new File([png], "studio-cover.png", { type: "image/png" });
  const book = await createCoverlessBook("current.epub");
  const slowBook = await createCoverlessBook("slow.epub");
  const latestBook = await createCoverlessBook("latest.epub");
  const harness = await mountForm({ initialImage: image });
  try {
    await makeDownloadReady(harness, book, image, true);
    const delayedRead = delayFileRead(slowBook);
    await harness.selectFile("cover-epub-file", slowBook);
    await delayedRead.started;
    assert.match(harness.container.textContent ?? "", /current\.epub/);
    assert.ok(harness.container.querySelector("#cover-review-heading"));

    await harness.selectFile("cover-epub-file", latestBook);
    await harness.waitFor(() => harness.container.textContent?.includes("latest.epub") === true, "the latest EPUB selection");
    await harness.waitFor(() => harness.container.textContent?.includes("Studio cover ready for review.") === true, "latest EPUB's Studio cover");
    await delayedRead.release();
    await harness.flush();
    assert.match(harness.container.textContent ?? "", /latest\.epub/);
    assert.doesNotMatch(harness.container.textContent ?? "", /slow\.epub/);
    assert.equal(harness.container.querySelector("#cover-review-heading"), null);
  } finally {
    await harness.unmount();
  }

  LocalArchiveWorker.instances = [];
  const oldImage = new File([png], "old.png", { type: "image/png" });
  const slowImage = new File([png], "slow.png", { type: "image/png" });
  const latestImage = new File([png], "latest.png", { type: "image/png" });
  const imageBook = await createCoverlessBook("image-candidates.epub");
  const started = deferred<void>();
  const release = deferred<void>();
  let decodeCalls = 0;
  const imageHarness = await mountForm({
    initialImage: oldImage,
    async createImageBitmap() {
      decodeCalls += 1;
      const call = decodeCalls;
      if (call === 2) {
        started.resolve();
        await release.promise;
      }
      return { width: 80, height: 120, close() {} } as ImageBitmap;
    },
  });
  try {
    await imageHarness.selectFile("cover-epub-file", imageBook);
    await imageHarness.waitFor(() => imageHarness.container.textContent?.includes("Studio cover ready for review.") === true, "the initial Studio cover");
    const priorUrlCount = imageHarness.createdUrls.length;
    await imageHarness.setInitialImage(slowImage);
    await started;
    await imageHarness.setInitialImage(latestImage);
    release.resolve();
    await imageHarness.waitFor(() => imageHarness.container.textContent?.includes("Studio cover ready for review.") === true && decodeCalls === 3,
      "the latest Studio image candidate");
    await imageHarness.flush();
    assert.equal(imageHarness.createdUrls.length, priorUrlCount + 1, "the superseded candidate must not create a preview URL");
    assert.equal(imageHarness.container.querySelector("#cover-review-heading"), null);
  } finally {
    release.resolve();
    await imageHarness.unmount();
  }
});

test("unmount aborts a pending review and releases preview object URLs", async () => {
  LocalArchiveWorker.instances = [];
  const png = await fixtureCoverPng();
  const approvedImage = new File([png], "studio-cover.png", { type: "image/png" });
  const book = await createCoverlessBook("pending-review.epub");
  const harness = await mountForm({ initialImage: approvedImage });
  await harness.selectFile("cover-epub-file", book);
  await harness.waitFor(() => harness.container.textContent?.includes("Studio cover ready for review.") === true, "the studio artwork to load");
  const delayedReviewRead = delayFileRead(book);
  const priorWorkers = LocalArchiveWorker.instances.length;
  await harness.click("Review cover change");
  await delayedReviewRead.started;
  const [reviewWorker] = LocalArchiveWorker.instances.slice(priorWorkers);
  assert.equal(reviewWorker?.file, book);
  assert.equal(reviewWorker.terminated, false);

  await harness.unmount();
  assert.equal(reviewWorker.terminated, true);
  assert.ok(harness.createdUrls.length > 0);
  assert.deepEqual(harness.revokedUrls, harness.createdUrls);

  await delayedReviewRead.release();
  await new Promise((resolve) => setTimeout(resolve, 10));
});

test("both cover form entry points update a simple landmark target and preserve genuinely ambiguous pages", async () => {
  const image = new File([await fixtureCoverPng()], "approved.png", { type: "image/png" });
  for (const studio of [false, true]) {
    for (const ambiguous of [false, true]) {
      LocalArchiveWorker.instances = [];
      const book = await createSpineNavBook(ambiguous);
      const original = await JSZip.loadAsync(await book.arrayBuffer());
      const harness = await mountForm(studio ? { initialImage: image } : {});
      const review = () => Array.from(harness.container.querySelectorAll("button"))
        .find((button) => button.textContent === "Review cover change");
      try {
        await harness.selectFile("cover-epub-file", book);
        await harness.waitFor(() => harness.container.textContent?.includes("Spine nav.epub") === true, "the EPUB to open");
        if (!studio) {
          await harness.selectFile("cover-image-file", image);
          await harness.waitFor(() => harness.container.querySelector("#cover-format") !== null, "cover adjustment controls");
          await act(async () => {
            const format = harness.container.querySelector<HTMLSelectElement>("#cover-format")!;
            format.value = "image/png";
            format.dispatchEvent(new window.Event("change", { bubbles: true }));
          });
        }
        await harness.waitFor(() => review() !== undefined, "the cover review button");
        const libraryOnly = harness.container.querySelector<HTMLInputElement>('fieldset[aria-label="Review options"] input');
        assert.equal(Boolean(libraryOnly), ambiguous);
        if (libraryOnly) {
          assert.equal(review()?.disabled, true);
          await act(async () => libraryOnly.click());
        }
        await harness.waitFor(() => review()?.disabled === false, "the cover preview to be encoded");
        await harness.click("Review cover change");
        await harness.waitFor(() => harness.container.textContent?.includes("Generate updated EPUB") === true, "mutation review");
        await harness.click("Generate updated EPUB");
        await harness.waitFor(() => harness.container.textContent?.includes("Download updated EPUB") === true, "verified cover export");
        const exported = LocalArchiveWorker.instances.find((worker) => worker.exported)?.exported;
        assert.ok(exported);
        const output = await JSZip.loadAsync(await exported.arrayBuffer());
        const paths = ["OPS/Navigation/nav.xhtml", "OPS/Text/chapter-one.xhtml", "OPS/Text/chapter-two.xhtml"];
        if (ambiguous) paths.push("OPS/Text/cover.xhtml", "OPS/Text/other-cover.xhtml");
        for (const path of paths) {
          assert.deepEqual(await output.file(path)!.async("uint8array"), await original.file(path)!.async("uint8array"), path);
        }
        if (!ambiguous) {
          assert.match(await output.file("OPS/Text/cover.xhtml")!.async("string"), /src="[^"]*cover-edited\.png"/);
        }
        const packagePath = "OPS/Book Files/package.opf";
        const spine = (xml: string) => Array.from(new DOMParser().parseFromString(xml, "application/xml").getElementsByTagName("itemref"),
          (item) => item.getAttribute("idref"));
        assert.deepEqual(spine(await output.file(packagePath)!.async("string")), spine(await original.file(packagePath)!.async("string")));
      } finally {
        await harness.unmount();
      }
    }
  }
});

for (const studio of [false, true]) {
  const tool = studio ? "cover-studio" : "epub-cover-changer";
  test(`${tool} keeps the Binder nav and refuses a legacy EPUB 3 with no nav`, async () => {
    const image = new File([await fixtureCoverPng()], "replacement.png", { type: "image/png" });
    const harness = await mountForm(studio ? { initialImage: image } : {});
    try {
      const packagePath = "OEBPS/content.opf";
      const navPath = "OEBPS/nav.xhtml";
      const original = await createEpubBlob(
        [{ id: "one", title: "First chapter", content: "<p>Distinctive binder text.</p>", wordCount: 3 }],
        { title: "Navigation regression", author: "Fixture Author" },
      );
      const fixture = await JSZip.loadAsync(await original.arrayBuffer());
      const packageXml = await fixture.file(packagePath)!.async("string");
      const navXml = await fixture.file(navPath)!.async("string");
      fixture.file(packagePath, packageXml.replace('properties="nav"', 'properties="nav svg"'));
      fixture.file(navPath, navXml.replace("</body>", '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><title>Decoration</title><circle cx="5" cy="5" r="4"/></svg></body>'));
      const input = await fixture.generateAsync({ type: "uint8array" });
      await harness.selectFile("cover-epub-file", new File([input], "binder.epub", { type: "application/epub+zip" }));
      await harness.waitFor(() => harness.container.textContent?.includes("binder.epub") === true, "Binder EPUB inspection");
      if (!studio) {
        await harness.selectFile("cover-image-file", image);
        await harness.waitFor(() => harness.container.querySelector("#cover-format") !== null, "cover adjustment controls");
        await act(async () => {
          const format = harness.container.querySelector<HTMLSelectElement>("#cover-format")!;
          format.value = "image/png";
          format.dispatchEvent(new window.Event("change", { bubbles: true }));
        });
      }
      await harness.waitFor(() => Array.from(harness.container.querySelectorAll("button"))
        .some((button) => button.textContent === "Review cover change" && !button.disabled), "cover preview");
      await harness.click("Review cover change");
      await harness.waitFor(() => harness.container.textContent?.includes("Generate updated EPUB") === true, "cover review");
      await harness.click("Generate updated EPUB");
      await harness.waitFor(() => harness.container.textContent?.includes("Download updated EPUB") === true, "cover export");
      await harness.click("Download updated EPUB");
      assert.equal(harness.downloads.length, 1);
      const bytes = await harness.downloads[0].blob.arrayBuffer();
      const output = await JSZip.loadAsync(bytes);
      const document = new DOMParser().parseFromString(await output.file(packagePath)!.async("string"), "application/xml");
      const items = Array.from(document.getElementsByTagNameNS("http://www.idpf.org/2007/opf", "item"));
      const navItems = items.filter((item) => item.getAttribute("properties")?.split(/\s+/).includes("nav"));
      assert.deepEqual(navItems.map((item) => [item.id, item.getAttribute("href"), item.getAttribute("properties")]),
        [["nav", "nav.xhtml", "nav svg"]]);
      for (const path of [navPath, "OEBPS/chapter_1.xhtml", "OEBPS/toc.ncx"]) {
        assert.deepEqual(await output.file(path)!.async("uint8array"), await fixture.file(path)!.async("uint8array"));
      }
      const evidenceDirectory = process.env.FANFICBINDER_COVER_EVIDENCE;
      if (evidenceDirectory) {
        await mkdir(evidenceDirectory, { recursive: true });
        await writeFile(join(evidenceDirectory, `${tool}-binder.epub`), new Uint8Array(bytes), { flag: "wx" });
      }

      fixture.file(packagePath, packageXml.replace(/\s*<item id="nav"[^>]*\/>/, ""));
      fixture.remove(navPath);
      const legacy = await fixture.generateAsync({ type: "uint8array" });
      await harness.selectFile("cover-epub-file", new File([legacy], "legacy.epub", { type: "application/epub+zip" }));
      const status = () => harness.container.textContent ?? "";
      await harness.waitFor(() => status().includes("EPUB cover inspection complete."), "legacy EPUB inspection");
      assert.match(status(), /EPUB 3 package must declare exactly one existing XHTML navigation document/);
      assert.doesNotMatch(status(), /Review cover change|Download updated EPUB/);
      assert.equal(harness.downloads.length, 1);
    } finally {
      await harness.unmount();
    }
  });
}

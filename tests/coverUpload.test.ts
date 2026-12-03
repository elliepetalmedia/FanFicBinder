import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import { JSDOM } from "jsdom";
import JSZip from "jszip";
import { useCoverImage } from "../client/src/hooks/useCoverImage";
import { deserializeBinder, serializeBinder } from "../client/src/lib/persistence/binderStore";
import { createEpub3InspectorFixture } from "./fixtures/epubInspectorFixtures";

function makeJpeg(includeMetadata = false): Uint8Array {
  const metadata = includeMetadata ? Uint8Array.of(0xff, 0xe1, 0x00, 0x06, 1, 2, 3, 4) : new Uint8Array();
  return Uint8Array.from([
    0xff, 0xd8,
    ...metadata,
    0xff, 0xc0, 0x00, 0x11, 0x08,
    0x00, 0x12, 0x00, 0x0c,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xda,
  ]);
}

function makeBitmap(width: number, height: number, onClose = () => {}): ImageBitmap {
  return { width, height, close: onClose } as unknown as ImageBitmap;
}

async function readFixturePng(): Promise<Uint8Array> {
  const archive = await JSZip.loadAsync(await createEpub3InspectorFixture());
  const entry = archive.file("OPS/Images/cover.png");
  assert.ok(entry);
  return entry.async("uint8array");
}

type Decoder = (source: Blob, options?: ImageBitmapOptions) => Promise<ImageBitmap>;

async function mountCoverHook(png: Uint8Array, jpeg: Uint8Array, decoder: Decoder) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://example.test/" });
  const previousGlobals = new Map<string, PropertyDescriptor | undefined>();
  const replaceGlobal = (name: string, value: unknown) => {
    previousGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  replaceGlobal("window", dom.window);
  replaceGlobal("document", dom.window.document);
  replaceGlobal("navigator", dom.window.navigator);
  replaceGlobal("HTMLElement", dom.window.HTMLElement);
  replaceGlobal("Node", dom.window.Node);
  replaceGlobal("Event", dom.window.Event);
  replaceGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  replaceGlobal("createImageBitmap", decoder);

  let canvasCount = 0;
  const originalCreateElement = dom.window.document.createElement.bind(dom.window.document);
  Object.defineProperty(dom.window.document, "createElement", {
    configurable: true,
    value: (tagName: string) => {
      if (tagName.toLowerCase() !== "canvas") return originalCreateElement(tagName);
      canvasCount += 1;
      let width = 0;
      let height = 0;
      return {
        get width() { return width; },
        set width(value: number) { width = value; },
        get height() { return height; },
        set height(value: number) { height = value; },
        getContext() {
          return {
            clearRect() {},
            fillRect() {},
            drawImage() {},
            set imageSmoothingEnabled(_value: boolean) {},
            set imageSmoothingQuality(_value: string) {},
            set fillStyle(_value: string) {},
          };
        },
        toBlob(callback: BlobCallback, type = "image/png") {
          callback(new Blob([type === "image/jpeg" ? jpeg : png], { type }));
        },
      } as unknown as HTMLCanvasElement;
    },
  });

  const createdPreviewTypes: string[] = [];
  const revokedPreviewUrls: string[] = [];
  const previousCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const previousRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (blob: Blob) => {
      createdPreviewTypes.push(blob.type);
      return `blob:cover-${createdPreviewTypes.length}`;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: (url: string) => revokedPreviewUrls.push(url),
  });

  const { createRoot } = await import("react-dom/client");
  const container = dom.window.document.createElement("div");
  dom.window.document.body.append(container);
  let state!: ReturnType<typeof useCoverImage>;
  const errors: Array<{ title: string; description: string }> = [];
  function Harness() {
    state = useCoverImage((error) => errors.push(error));
    return null;
  }
  const root = createRoot(container);
  await act(async () => root.render(createElement(Harness)));

  const restore = async () => {
    await act(async () => root.unmount());
    Object.defineProperty(URL, "createObjectURL", previousCreateObjectUrl ?? { configurable: true, value: undefined });
    Object.defineProperty(URL, "revokeObjectURL", previousRevokeObjectUrl ?? { configurable: true, value: undefined });
    for (const [name, descriptor] of previousGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  };

  return {
    get state() { return state; },
    errors,
    canvasCount: () => canvasCount,
    createdPreviewTypes,
    revokedPreviewUrls,
    restore,
  };
}

function uploadEvent(file: Blob) {
  const input = { files: [file], value: "selected" };
  return { target: input, currentTarget: input } as unknown as React.ChangeEvent<HTMLInputElement>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("sniffs file bytes, strips image metadata, and keeps preview and export data coherent", async () => {
  const png = await readFixturePng();
  const jpeg = makeJpeg();
  const harness = await mountCoverHook(png, jpeg, async (blob) =>
    blob.type === "image/jpeg" ? makeBitmap(12, 18) : makeBitmap(80, 120));
  try {
    const original = makeJpeg(true);
    const event = uploadEvent(new Blob([original], { type: "image/svg+xml" }));
    await act(async () => harness.state.handleCoverUpload(event));

    assert.equal(event.currentTarget.value, "");
    assert.equal(harness.state.coverMimeType, "image/jpeg");
    assert.equal(harness.state.coverMetadataStripped, true);
    assert.deepEqual(new Uint8Array(harness.state.coverImage!), jpeg);
    assert.equal(harness.createdPreviewTypes.at(-1), "image/jpeg");
    assert.equal(harness.state.isCoverProcessing, false);
    assert.equal(harness.errors.length, 0);

    const saved = serializeBinder({
      bookTitle: "Example",
      authorName: "Example Author",
      font: "serif",
      spacing: "1.6",
      dropCaps: false,
      outputFormat: "epub",
      coverImage: harness.state.coverImage,
      coverMimeType: harness.state.coverMimeType,
      coverMetadataStripped: harness.state.coverMetadataStripped,
      chapters: [],
      ao3Import: null,
    });
    assert.equal(saved.cover?.metadataStripped, true);
    assert.equal(saved.cover?.mimeType, "image/jpeg");
  } finally {
    await harness.restore();
  }
});

test("normalizes an older saved cover once and validates marked bytes without re-encoding", async () => {
  const png = await readFixturePng();
  const harness = await mountCoverHook(png, makeJpeg(), async () => makeBitmap(80, 120));
  try {
    const legacyData = png.slice().buffer;
    const legacy = deserializeBinder({
      version: 1,
      bookTitle: "Legacy binder",
      authorName: "Example Author",
      cover: { data: legacyData, mimeType: "image/jpeg" },
      chapters: [],
    });
    assert.equal(legacy.snapshot?.cover?.metadataStripped, undefined);

    const firstRestore = await act(async () => harness.state.restoreCoverImage(
      legacy.snapshot!.cover!.data,
      legacy.snapshot!.cover!.metadataStripped === true,
    ));
    assert.equal(firstRestore, "restored");
    assert.equal(harness.canvasCount(), 1);
    assert.equal(harness.state.coverMimeType, "image/png");
    assert.equal(harness.state.coverMetadataStripped, true);

    const persisted = serializeBinder({
      bookTitle: "Legacy binder",
      authorName: "Example Author",
      font: "serif",
      spacing: "1.6",
      dropCaps: false,
      outputFormat: "epub",
      coverImage: harness.state.coverImage,
      coverMimeType: harness.state.coverMimeType,
      coverMetadataStripped: harness.state.coverMetadataStripped,
      chapters: [],
      ao3Import: null,
    });
    assert.equal(persisted.cover?.metadataStripped, true);

    const secondRestore = await act(async () => harness.state.restoreCoverImage(
      persisted.cover!.data,
      persisted.cover!.metadataStripped === true,
    ));
    assert.equal(secondRestore, "restored");
    assert.equal(harness.canvasCount(), 1);
  } finally {
    await harness.restore();
  }
});

test("a first user upload wins over a delayed restore and removing an image cancels pending work", async () => {
  const png = await readFixturePng();
  const pending: Array<ReturnType<typeof deferred<ImageBitmap>>> = [];
  const started = deferred<void>();
  const harness = await mountCoverHook(png, makeJpeg(), () => {
    const item = deferred<ImageBitmap>();
    pending.push(item);
    started.resolve();
    return item.promise;
  });
  try {
    let upload!: Promise<void>;
    act(() => {
      upload = harness.state.handleCoverUpload(uploadEvent(new Blob([png], { type: "image/png" })));
    });
    await started.promise;
    assert.equal(pending.length, 1);
    assert.equal(harness.state.isCoverProcessing, true);

    const ignoredRestore = await harness.state.restoreCoverImage(png.slice().buffer, false);
    assert.equal(ignoredRestore, "superseded");

    await act(async () => harness.state.handleRemoveCover());
    assert.equal(harness.state.isCoverProcessing, false);
    pending[0].resolve(makeBitmap(80, 120));
    await act(async () => upload);
    assert.equal(harness.state.coverImage, null);
    assert.equal(harness.state.coverPreview, null);
    assert.equal(harness.errors.length, 0);
  } finally {
    await harness.restore();
  }
});
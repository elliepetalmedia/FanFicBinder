import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import * as React from "react";
import { JSDOM } from "jsdom";
import JSZip from "jszip";
import { createBinderDatabase } from "./fixtures/binderDatabase";

test("binder fences late fetches, resumes an ordered draft, and reports exact local analytics", async (t) => {
  const dom = new JSDOM("<!doctype html><main></main>", { url: "https://example.test/" });
  const { window } = dom;
  const { document } = window;
  const db = createBinderDatabase();
  const events: unknown[][] = [];
  const downloads: { blob: Blob; name: string }[] = [];
  const downloadBlobs = new Map<string, Blob>();
  let blockNextDownloadRequest = false;
  const requests: { source: string; signal: AbortSignal; reply: (response: Response) => void }[] = [];
  Object.assign(window, {
    gtag: (...args: unknown[]) => events.push(args),
    confirm: () => true,
  });
  t.mock.method(URL, "createObjectURL", (blob: Blob) => {
    if (blockNextDownloadRequest) {
      blockNextDownloadRequest = false;
      throw new Error("Test browser blocked the first save");
    }
    const url = `blob:${window.location.origin}/fixture-${downloadBlobs.size}`;
    downloadBlobs.set(url, blob);
    return url;
  });
  document.addEventListener("click", (event) => {
    const link = event.target;
    if (!(link instanceof window.HTMLAnchorElement) || !link.download) return;
    event.preventDefault();
    assert.ok(downloadBlobs.has(link.href));
    downloads.push({ blob: downloadBlobs.get(link.href)!, name: link.download });
  });
  const globals = {
    React, window, document, navigator: window.navigator, history: window.history, location: window.location, localStorage: window.localStorage,
    Element: window.Element, HTMLElement: window.HTMLElement, HTMLAnchorElement: window.HTMLAnchorElement,
    HTMLInputElement: window.HTMLInputElement,
    Node: window.Node, NodeFilter: window.NodeFilter, CustomEvent: window.CustomEvent, Event: window.Event,
    DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer, MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window), addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window), dispatchEvent: window.dispatchEvent.bind(window),
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 0),
    cancelAnimationFrame: clearTimeout, indexedDB: db.api, IS_REACT_ACT_ENVIRONMENT: true,
    fetch: (request: string, options: RequestInit) => new Promise<Response>((reply) => {
      const endpoint = new URL(request, window.location.href);
      assert.equal(endpoint.pathname, "/api/proxy");
      requests.push({ source: endpoint.searchParams.get("url")!, signal: options.signal!, reply });
    }),
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const { act, createElement } = React;
  const { createRoot } = await import("react-dom/client");
  const { default: Home } = await import("../client/src/pages/Home");
  const { DisclosureBanner } = await import("../client/src/components/public/DisclosureBanner");
  const binderWithBanner = () => createElement(React.Fragment, null, createElement(DisclosureBanner), createElement(Home));
  const { loadBinderSnapshot } = await import("../client/src/lib/persistence/binderStore");
  const container = document.querySelector("main")!;
  let root = createRoot(container);
  let mounted = true;
  let now = Date.now();
  t.mock.method(Date, "now", () => now += 2200);
  t.after(async () => {
    if (mounted) await act(async () => root.unmount());
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
    window.close();
  });
  async function until(condition: () => boolean, description: string) {
    for (let attempt = 0; attempt < 300 && !condition(); attempt++) await act(async () => { await wait(10); });
    assert.equal(condition(), true, description);
  }
  const click = async (text: string, selector = "button") => {
    const element = Array.from(document.querySelectorAll<HTMLElement>(selector))
      .find((candidate) => candidate.textContent?.trim().startsWith(text));
    assert.ok(element, `Expected ${selector} labeled ${text}`);
    await act(async () => {
      if (element.getAttribute("role") === "tab") {
        element.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      } else {
        element.click();
      }
    });
  };
  const prepare = async (format: string) => {
    const requestCount = downloads.length;
    await click(`Prepare ${format}`);
    await until(() => [...document.querySelectorAll("button")].some((button) =>
      button.textContent?.trim() === `Download ${format}`), "The file becomes ready for a separate download click");
    assert.equal(downloads.length, requestCount, "Preparing does not request a download");
  };
  const field = async (id: string, value: string) => {
    const input = document.getElementById(id);
    assert.ok(input);
    const prototype = input instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  };
  const request = async (index: number, expectedUrl: string) => {
    await until(() => requests.length > index, `Expected request ${index}`);
    assert.equal(requests[index].source, expectedUrl);
    return requests[index];
  };
  const reply = (item: typeof requests[number], html: string, status = 200, effectiveUrl = item.source) => act(async () => {
    item.reply(new Response(html, { status, headers: { "content-type": status === 200 ? "text/html" : "application/json", "x-source-url": effectiveUrl } }));
  });
  const ready = () => document.body.textContent!.includes("Binder saved on this device");
  const queue = () => Array.from(document.querySelectorAll("h3"), (element) => element.textContent).filter((title) =>
    ["Chapter One", "Chapter Two", "Chapter Three", "Accepted Fetch", "Manual Chapter"].includes(title ?? ""));

  await act(async () => root.render(binderWithBanner()));
  await until(ready, "Binder should load");
  await field("url-input", "https://user:secret@example.test/rejected");
  assert.equal((Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.includes("Fetch Chapter")))?.disabled, true);
  assert.equal(requests.length, 0);
  await field("url-input", "https://www.royalroad.com/fiction/12/part-1");
  assert.match(document.body.textContent!, /Royal Road chapters use Manual Entry/);
  assert.equal((Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.includes("Fetch Chapter")))?.disabled, true);
  assert.equal(requests.length, 0);
  const work = "https://archiveofourown.org/works/42";
  const ids = [111, 222, 333];
  const names = ["Chapter One", "Chapter Two", "Chapter Three"];
  const prose = ["Distinct moonlight", "Distinct midnight", "Distinct twilight"];
  const shell = (body: string) => `<main><div id="workskin">
    <div class="preface"><h2 class="title">Synthetic Book</h2><h3 class="byline"><a rel="author">Example A</a> and <a rel="author">Example B</a></h3></div>
    <dl><dt>Language</dt><dd class="language" lang="fr">Français</dd></dl>${body}</div></main>`;
  const chapterHtml = (i: number) => shell(`<div id="chapters"><div class="chapter" id="chapter-${i + 1}">
    <div class="chapter preface"><h3 class="title"><a href="${work}/chapters/${ids[i]}">${names[i]}</a></h3></div>
    <div class="userstuff"><p>${prose[i]}</p>${i === 1
      ? '<img src="https://images.example.test/synthetic.png" srcset="https://images.example.test/synthetic-large.png 2x" alt="Illustration">'
      : ""}</div></div></div>`);
  const indexHtml = chapterHtml(0)
    .replace('<main><div id="workskin">', `<main><div class="work">
      <ul class="work navigation actions">
        <li class="chapter next"><a href="${work}/chapters/222#workskin">Chapitre suivant</a></li>
        <li class="chapter"><ul id="chapter_index"><li><form><select id="selected_id">
          ${ids.map((id, i) => `<option value="${id}"${i === 0 ? " selected" : ""}>${i + 1}. ${names[i]}</option>`).join("")}
        </select></form></li></ul></li>
      </ul><div id="work-skin"><div id="workskin">`)
    .replace('</main>', '</div></div></main>');

  await field("url-input", work);
  await click("Detect AO3 Chapters");
  const obsolete = await request(0, work);
  await field("url-input", "https://example.test/old");
  assert.equal(obsolete.signal.aborted, true);
  await reply(obsolete, indexHtml);
  assert.equal(document.body.textContent!.includes("3 chapters detected"), false);
  await click("Fetch Chapter");
  const stopped = await request(1, "https://example.test/old");
  await click("Stop Import");
  assert.equal(stopped.signal.aborted, true);
  await field("url-input", "https://example.test/new");
  await click("Fetch Chapter");
  const active = await request(2, "https://example.test/new");
  await reply(stopped, "<title>Old Chapter</title><article><p>Old response.</p></article>");
  assert.equal(document.body.textContent!.includes("Fetching chapter…"), true);
  await field("url-input", work);
  await reply(active, "<title>Accepted Fetch</title><article><p>Accepted generic text. “Café déjà vu.”</p></article>", 200, "https://example.test/final/new");
  await until(() => queue()[0] === "Accepted Fetch", "Generic chapter accepted");
  assert.equal((document.getElementById("url-input") as HTMLInputElement).value, work);

  await click("Detect AO3 Chapters");
  await reply(await request(3, work), indexHtml, 200, work + "/chapters/111");
  await until(() => document.body.textContent!.includes("Import All 3 Chapters"), "AO3 manifest displayed");
  await click("Use Title & Authors");
  await click("Import All 3 Chapters");
  await reply(await request(4, `${work}/chapters/111`), chapterHtml(0));
  await reply(await request(5, `${work}/chapters/222`), '{"error":"Missing chapter","kind":"permanent"}', 404);
  await reply(await request(6, `${work}/chapters/333`), chapterHtml(2));
  await until(() => ready() && document.body.textContent!.includes("1 chapters left"), "Failed chapter saved for resume");
  assert.deepEqual(queue(), ["Accepted Fetch", "Chapter One", "Chapter Three"]);
  assert.equal(events.length, 3);

  await act(async () => root.unmount());
  mounted = false;
  root = createRoot(container);
  mounted = true;
  await act(async () => root.render(binderWithBanner()));
  await until(() => ready() && document.body.textContent!.includes("Resume AO3 Import"), "Interrupted work is restored");
  assert.equal(events.length, 3, "Restore should not count as adding chapters");
  await click("Resume AO3 Import");
  await reply(await request(7, `${work}/chapters/222`), chapterHtml(1));
  await until(() => queue().includes("Chapter Two"), "Retry succeeded");
  assert.deepEqual(queue(), ["Accepted Fetch", "Chapter One", "Chapter Two", "Chapter Three"]);
  assert.equal(requests.length, 8, "Resume skips verified chapters");

  const beforeRepeatedSource = queue().length;
  await field("url-input", "https://example.test/new");
  await click("Fetch Chapter");
  await until(() => (document.getElementById("url-input") as HTMLInputElement).value === "", "Direct repeats are rejected in the UI");
  assert.equal(requests.length, 8, "A saved requested URL is recognized before another fetch");
  assert.equal(queue().length, beforeRepeatedSource);

  await act(async () => root.unmount());
  mounted = false;
  root = createRoot(container);
  mounted = true;
  await act(async () => root.render(binderWithBanner()));
  await until(() => ready() && queue().includes("Chapter Three"), "The redirect identity is restored from the saved binder");
  await field("url-input", "https://example.test/new");
  await click("Fetch Chapter");
  await until(() => (document.getElementById("url-input") as HTMLInputElement).value === "", "The restored requested URL is recognized");
  assert.equal(requests.length, 8, "Reload does not lose the requested source identity");

  const beforeRedirectAlias = queue().length;
  await field("url-input", "https://example.test/redirect-alias");
  await click("Fetch Chapter");
  const redirectAlias = await request(8, "https://example.test/redirect-alias");
  await reply(redirectAlias, "<title>Alias response</title><article><p>Same chapter through a redirect alias.</p></article>", 200, "https://example.test/final/new");
  await until(() => (document.getElementById("url-input") as HTMLInputElement).value === "",
    "An effective redirect URL already in the binder is handled as a duplicate");
  assert.equal(queue().length, beforeRedirectAlias, "A redirect alias cannot append the same chapter twice");
  assert.equal(queue().filter((title) => title === "Accepted Fetch").length, 1);

  await until(ready, "Imported chapters are saved before Manual Entry");
  const writesBeforeManual = db.controls.writes;
  await click("Manual", '[role="tab"]');
  await click("Add Custom Chapter");
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(document.getElementById(dialog?.getAttribute("aria-describedby") ?? "")?.textContent, "Enter a title and paste or type the chapter text.");
  await field("chapter-title", "Manual Chapter");
  await field("chapter-content", "Manual plain text 你好世界.");
  assert.equal(db.controls.writes, writesBeforeManual, "Unsubmitted Manual Entry is not persisted");
  assert.ok(Array.from(document.querySelectorAll('[role="status"]')).some((element) =>
    element.textContent?.includes("Manual Entry is not saved until you select Save Chapter")));
  let manualConfirmations = 0;
  window.confirm = () => { manualConfirmations++; return false; };
  const manualNavigation = document.querySelector<HTMLAnchorElement>("a[href='/privacy/']");
  assert.ok(manualNavigation);
  await act(async () => {
    manualNavigation.click();
    await wait(0);
  });
  assert.equal(window.location.pathname, "/privacy/", "Unfinished Manual Entry permits same-tab navigation");
  await act(async () => window.history.replaceState(null, "", "/"));
  const beforeUnload = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(beforeUnload);
  assert.equal(beforeUnload.defaultPrevented, true, "A pending Manual Entry warns on browser exit");
  await click("Close");
  assert.equal(manualConfirmations, 1, "Closing the form requests discard confirmation");
  assert.equal(document.querySelector('[role="dialog"]'), dialog, "Canceling discard keeps the dialog open");
  assert.equal((document.getElementById("chapter-title") as HTMLInputElement).value, "Manual Chapter");
  assert.equal((document.getElementById("chapter-content") as HTMLTextAreaElement).value, "Manual plain text 你好世界.");
  await click("Save Chapter");
  await until(() => queue().includes("Manual Chapter"), "The manual chapter is counted and added");
  await until(ready, "The submitted Manual Entry is saved with its chapter");
  const persistedManual = await loadBinderSnapshot();
  assert.ok(persistedManual.ok && persistedManual.snapshot);
  const savedManualChapters = persistedManual.snapshot.chapters.filter((chapter) => chapter.title === "Manual Chapter");
  assert.equal(savedManualChapters.length, 1, "The submitted Manual Entry is saved once");
  assert.match(savedManualChapters[0].content, /Manual plain text/);
  window.confirm = () => true;
  await click("Add Custom Chapter");
  await field("chapter-title", "Discarded Draft");
  await field("chapter-content", "Discard this unfinished text");
  await click("Close");
  assert.equal(document.querySelector('[role="dialog"]'), null, "Confirming discard closes the Manual Entry form");
  await click("Add Custom Chapter");
  assert.equal((document.getElementById("chapter-title") as HTMLInputElement).value, "");
  await click("Close");
  const manualChapter = [...document.querySelectorAll("h3")].find(({ textContent }) => textContent === "Manual Chapter");
  assert.match(manualChapter?.parentElement?.textContent ?? "", /About 5 words/);
  await prepare("EPUB");
  blockNextDownloadRequest = true;
  await click("Download EPUB");
  assert.equal(downloads.length, 0);
  await click("Download EPUB");
  await until(() => downloads.length === 1, "EPUB download requested");
  await click("Reader Mode");
  const readerButton = Array.from(document.querySelectorAll("button"))
    .find((button) => button.textContent?.trim().startsWith("Prepare Reader Mode"));
  assert.ok(readerButton);
  await act(async () => { readerButton.click(); readerButton.click(); });
  await until(() => document.body.textContent!.includes("File ready to download."), "Reader file prepared once");
  assert.equal(downloads.length, 1);
  await click("Download Reader Mode");
  await until(() => downloads.length === 2, "Reader download requested");
  await click("Download Reader Mode");
  await until(() => downloads.length === 3, "Second intentional Reader download requested");
  const epub = await JSZip.loadAsync(await downloads[0].blob.arrayBuffer());
  const xml = async (path: string) => new window.DOMParser().parseFromString(await epub.file(path)!.async("string"), "application/xml");
  const packagePath = (await xml("META-INF/container.xml")).getElementsByTagName("rootfile")[0].getAttribute("full-path")!;
  const opf = await xml(packagePath);
  const resources = new Map(Array.from(opf.getElementsByTagName("item"), (node) => [node.id, node.getAttribute("href")]));
  const spine = Array.from(opf.getElementsByTagName("itemref"), (node) => resources.get(node.getAttribute("idref")!)!);
  const spineTexts = await Promise.all(spine.map(async (path) => {
    const document = await xml(packagePath.replace(/[^/]+$/, path));
    return document.getElementsByTagName("p")[0].textContent;
  }));
  assert.deepEqual(spineTexts, ["Accepted generic text. “Café déjà vu.”", ...prose, "Manual plain text 你好世界."]);
  assert.deepEqual(Array.from(opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", "creator"), (node) => node.textContent),
    ["Example A", "Example B"]);
  const html = new window.DOMParser().parseFromString(await downloads[1].blob.text(), "text/html");
  assert.deepEqual(Array.from(html.querySelectorAll("article h2"), (node) => node.textContent), queue());
  assert.deepEqual(Array.from(html.querySelectorAll("article p"), (node) => node.textContent), spineTexts);
  assert.equal(html.querySelectorAll("article img[src], article img[srcset]").length, 0);
  assert.equal(html.querySelector("article img")?.getAttribute("alt"), "Illustration");
  const expectedNames = [...Array(5).fill("binder_chapter_added"), "binder_epub_download_requested", "binder_reader_html_download_requested", "binder_reader_html_download_requested"];
  assert.deepEqual(events, expectedNames.map((name) => ["event", name, {
    send_to: "G-JSR0ENQPEY", page_location: "https://fanficbinder.com/", page_referrer: "",
  }]));
  await field("book-language", "incorrect language");
  await click("Prepare Reader Mode");
  assert.equal(downloads.length, 3, "Validation blocks the download request");
  assert.equal(events.length, expectedNames.length);
  await field("book-language", "");
  Object.assign(window, { "ga-disable-G-JSR0ENQPEY": true });
  await prepare("Reader Mode");
  await click("Download Reader Mode");
  await until(() => downloads.length === 4, "Opting out of analytics still permits download");
  assert.equal(events.length, expectedNames.length);

  await click("URL Fetcher", '[role="tab"]');
  await field("url-input", "https://example.test/clear");
  await until(ready, "Binder saved before testing a failed clear");
  db.controls.failWrite = true;
  await click("Clear All");
  await until(() => document.body.textContent!.includes("Could not clear the saved binder"), "Failed clear should stay visible");
  assert.equal(queue().length, 5);
  await field("book-title", "Edited During Write Failure");
  assert.equal(await loadBinderSnapshot().then((loaded) => loaded.ok && loaded.snapshot?.bookTitle), "Synthetic Book");
  db.controls.failWrite = false;
  await click("Retry Autosave");
  await until(ready, "Retry should reinitialize against the current saved revision");
  assert.equal(await loadBinderSnapshot().then((loaded) => loaded.ok && loaded.snapshot?.bookTitle), "Edited During Write Failure");
  await click("Fetch Chapter");
  const cleared = await request(9, "https://example.test/clear");
  await click("Clear All");
  assert.equal(cleared.signal.aborted, true);
  await reply(cleared, "<title>Old Chapter</title><article><p>Late clear result.</p></article>");
  await until(() => ready() && queue().length === 0, "Clear should finish with an empty binder");
  assert.equal(await loadBinderSnapshot().then((loaded) => loaded.ok && loaded.snapshot), null);
  await field("url-input", "https://example.test/unmount");
  await click("Fetch Chapter");
  const unmounted = await request(10, "https://example.test/unmount");
  await act(async () => root.unmount());
  mounted = false;
  assert.equal(unmounted.signal.aborted, true);
  await reply(unmounted, "<title>Old Chapter</title><article><p>Late unmount result.</p></article>");
  assert.equal(events.length, expectedNames.length);

  root = createRoot(container);
  mounted = true;
  db.controls.failRead = true;
  await act(async () => root.render(binderWithBanner()));
  await until(() => document.body.textContent!.includes("Test read failed"), "Read failure should pause autosave");
  const writesAfterClear = db.controls.writes;
  await field("book-title", "Metadata Only After Read Failure");
  assert.equal(db.controls.writes, writesAfterClear);
  assert.equal(Array.from(document.querySelectorAll("button")).some((button) => button.textContent === "Clear All"), false);
  db.controls.failRead = false;
  await click("Retry Autosave");
  await until(ready, "A guarded read of the clear marker should re-enable saving");
  const metadataOnly = await loadBinderSnapshot();
  assert.ok(metadataOnly.ok);
  assert.equal(metadataOnly.snapshot?.bookTitle, "Metadata Only After Read Failure");
  assert.deepEqual(metadataOnly.snapshot?.chapters, []);

  let finishWrite!: () => void;
  db.controls.writeGate = new Promise((resolve) => { finishWrite = resolve; });
  await field("book-title", "First Rapid Edit");
  await field("book-title", "Last Rapid Edit");
  assert.equal(ready(), false);
  const historyLength = window.history.length;
  await click("Tools", "a");
  await click("Tools", "a");
  assert.equal(window.location.pathname, "/", "An in-app link must wait for the pending write");
  await act(async () => finishWrite());
  await until(() => window.location.pathname === "/tools/", "The link continues once the draft is saved");
  assert.equal(window.history.length, historyLength + 1, "Repeated clicks during the same save add one history entry");
  await act(async () => root.unmount());
  mounted = false;
  window.history.replaceState(null, "", "/");
  root = createRoot(container);
  mounted = true;
  await act(async () => root.render(binderWithBanner()));
  await until(ready, "Metadata-only draft restored on reload");
  assert.equal((document.getElementById("book-title") as HTMLInputElement).value, "Last Rapid Edit");

  const privacy = document.querySelector<HTMLAnchorElement>("aside[aria-label='Privacy disclosure'] a[href='/privacy/']");
  assert.ok(privacy);
  db.controls.writeGate = new Promise((resolve) => { finishWrite = resolve; });
  await field("author-name", "Pending banner navigation");
  await act(async () => privacy.click());
  assert.equal(window.location.pathname, "/", "The global disclosure link must wait for a pending save");
  await act(async () => finishWrite());
  await until(() => window.location.pathname === "/privacy/", "Banner navigation continues after save");
  await act(async () => window.history.replaceState(null, "", "/"));
  db.controls.failWrite = true;
  await field("book-title", "Retain this unpublished draft");
  await until(() => document.body.textContent!.includes("Autosave paused"), "Failed write pauses autosave");
  let confirmationCount = 0;
  window.confirm = () => ++confirmationCount > 1;
  let modifiedPrevented: boolean | undefined;
  const stopJSDOMNavigation = (event: MouseEvent) => {
    modifiedPrevented = event.defaultPrevented;
    event.preventDefault();
  };
  privacy.addEventListener("click", stopJSDOMNavigation, { once: true });
  await act(async () => privacy.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })));
  assert.equal(modifiedPrevented, false);
  assert.equal(confirmationCount, 0, "Modified clicks must remain normal");
  await act(async () => privacy.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })));
  assert.equal(window.location.pathname, "/", "Canceling the keyboard-generated click stays on the binder");
  assert.equal((document.getElementById("book-title") as HTMLInputElement).value, "Retain this unpublished draft");
  await act(async () => privacy.click());
  await until(() => window.location.pathname === "/privacy/", "Confirming leaves after the failed save");
  assert.equal(confirmationCount, 2);

  await act(async () => root.unmount());
  mounted = false;
  window.history.replaceState(null, "", "/");
  db.controls.failWrite = false;
  const loadedBeforeCheckpoints = await loadBinderSnapshot();
  assert.ok(loadedBeforeCheckpoints.ok && loadedBeforeCheckpoints.snapshot);
  const oldUrl = "https://archiveofourown.org/works/77";
  const chapterRef = (id: string, order: number) => ({ id, url: oldUrl + "/chapters/" + id, title: "Old " + id, order });
  const retryAt = String(now + 300_000);
  const priorWork = {
    runId: "ao3-checkpoint",
    workUrl: oldUrl,
    manifest: {
      metadata: { workId: "77", sourceUrl: oldUrl, author: "Test Author", title: "Old Test Work" },
      chapters: [chapterRef("711", 1), chapterRef("722", 2)],
    },
    status: "in-progress",
    removedChapterIds: ["711"],
    retryAfter: { chapterId: "722", at: retryAt },
  } as const;
  const priorSequence = {
    runId: "generic-checkpoint",
    pendingUrl: "https://sequence.example/part/2",
    visitedUrls: ["https://sequence.example/part/1"],
    chaptersFetched: 1,
    retryAfterAt: retryAt,
  };
  db.setRecord({
    ...loadedBeforeCheckpoints.snapshot, ao3Import: priorWork, sequence: priorSequence,
    chapters: [{ id: "kept", title: "Chapter to Keep", content: "<p>你好世界</p>", language: "zh", wordCount: 1 }],
  });
  root = createRoot(container);
  mounted = true;
  await act(async () => root.render(binderWithBanner()));
  await until(ready, "Both paused runs restore");
  const restoredCjk = [...document.querySelectorAll("h3")].find(({ textContent }) => textContent === "Chapter to Keep");
  assert.match(restoredCjk?.parentElement?.textContent ?? "", /About 2 words/, "Legacy whitespace count is recomputed on restore");
  const interrupted = () => [...document.querySelectorAll("section[aria-label^='Interrupted']")];
  assert.equal(interrupted().length, 2);
  assert.ok(interrupted().every((panel) => panel.textContent?.includes("Resume at or after")));
  assert.ok(interrupted().every((panel) => !panel.textContent?.includes("Invalid Date")));
  const beforeEarlyResume = requests.length;
  await click("Resume AO3 Import");
  await until(() => interrupted().length === 2, "AO3 pauses before its saved deadline");
  await click("Resume Chapter Sequence");
  await until(() => interrupted().length === 2, "Sequence pauses before its saved deadline");
  assert.equal(requests.length, beforeEarlyResume, "Neither resume path requests a chapter early");

  const replacements: string[] = [];
  window.confirm = (message) => { replacements.push(message); return false; };
  await field("url-input", "https://sequence.example/replacement");
  await act(async () => document.getElementById("multi-chapter")!.click());
  const sequenceFetch = [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("Start Chapter Fetch Sequence"));
  assert.ok(sequenceFetch, "Sequence mode exposes its fetch control");
  await act(async () => sequenceFetch.click());
  assert.equal(requests.length, beforeEarlyResume);
  await field("url-input", work + "/chapters/333");
  await click("Detect AO3 Chapters");
  await until(() => !document.body.textContent!.includes("Detecting AO3 chapters"), "A restored host deadline does not leave detection waiting");
  assert.equal(requests.length, beforeEarlyResume);
  const detectionAlert = () => Array.from(document.querySelectorAll("[role=alert]")).find((node) => node.textContent?.includes("Could not detect AO3 chapters."));
  assert.ok(detectionAlert(), "Rate-limit detection failure remains available inline");
  const detectionRetryNotice = () => document.querySelector("[data-testid=ao3-detection-retry-notice]");
  assert.match(detectionRetryNotice()?.textContent ?? "", /Retry detection at or after .+\(local time\)/);
  await click("Use Manual Entry");
  assert.equal(document.activeElement?.textContent, "Manual");
  await click("URL Fetcher", "[role=tab]");
  assert.ok(detectionAlert(), "Returning to URL Fetcher retains the failure for the same URL");
  await field("url-input", work);
  assert.equal(detectionAlert(), undefined, "Changing the URL clears an obsolete detection failure");
  assert.equal(detectionRetryNotice(), null, "Changing the URL clears the stale deadline notice");
  await field("url-input", work + "/chapters/333");
  now = Number(retryAt) + 20_000;
  await click("Detect AO3 Chapters");
  await reply(await request(beforeEarlyResume, work), indexHtml, 200, work + "/chapters/111");
  await until(() => document.body.textContent!.includes("Import All 3 Chapters"), "Preview uses the work-header selector");
  await click("Import All 3 Chapters");
  assert.equal(requests.length, beforeEarlyResume + 1);
  assert.deepEqual(replacements.map((message) => message.split("?")[0]), ["Replace the paused chapter sequence", "Replace the paused AO3 import"]);
  const stillSaved = await loadBinderSnapshot();
  assert.ok(stillSaved.ok);
  assert.deepEqual(stillSaved.snapshot?.ao3Import?.removedChapterIds, [...priorWork.removedChapterIds]);
  assert.deepEqual(stillSaved.snapshot?.ao3Import?.retryAfter, priorWork.retryAfter);
  assert.equal(stillSaved.snapshot?.ao3Import?.workUrl, priorWork.workUrl);
  assert.deepEqual(stillSaved.snapshot?.sequence, priorSequence);
  assert.deepEqual(stillSaved.snapshot?.chapters.map(({ title }) => title), ["Chapter to Keep"]);

  now = Number(retryAt) + 20_000;
  await click("Resume AO3 Import");
  const allowedWork = await request(beforeEarlyResume + 1, oldUrl + "/chapters/722");
  await reply(allowedWork, chapterHtml(1).replace("/works/42/chapters/222", "/works/77/chapters/722").replace(/Chapter Two/g, "Ready after AO3 deadline"));
  await until(() => interrupted().length === 1 && document.body.textContent!.includes("Ready after AO3 deadline"), "An elapsed AO3 deadline permits resume");
  await click("Resume Chapter Sequence");
  await reply(await request(beforeEarlyResume + 2, priorSequence.pendingUrl), "<title>Ready after sequence deadline</title><article><p>Recovered sequence text.</p></article>");
  await until(() => interrupted().length === 0 && document.body.textContent!.includes("Ready after sequence deadline"), "An elapsed generic deadline permits resume");
  await until(ready, "Completed imports and their checkpoint removals are saved before unmount");
  const completedImports = await loadBinderSnapshot();
  assert.ok(completedImports.ok && completedImports.snapshot);
  assert.equal(completedImports.snapshot.ao3Import, null, "The completed AO3 checkpoint is cleared in storage");
  assert.equal(completedImports.snapshot.sequence, null, "The completed sequence checkpoint is cleared in storage");

  await act(async () => root.unmount());
  mounted = false;
  const snapshotBeforeCover = await loadBinderSnapshot();
  assert.ok(snapshotBeforeCover.ok && snapshotBeforeCover.snapshot);
  const { createEpub3InspectorFixture } = await import("./fixtures/epubInspectorFixtures");
  const fixture = await JSZip.loadAsync(await createEpub3InspectorFixture());
  const coverBytes = await fixture.file("OPS/Images/cover.png")!.async("arraybuffer");
  const cover = { data: coverBytes, mimeType: "image/png", metadataStripped: true as const };
  db.setRecord({ ...snapshotBeforeCover.snapshot, cover });
  const decodeUnavailable = { value: true };
  const decoderDescriptor = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
  Object.defineProperty(globalThis, "createImageBitmap", { configurable: true, value: async () => {
    if (decodeUnavailable.value) throw new Error("Temporary decoder failure");
    return { width: 80, height: 120, close() {} };
  } });
  t.after(() => {
    if (decoderDescriptor) Object.defineProperty(globalThis, "createImageBitmap", decoderDescriptor);
    else Reflect.deleteProperty(globalThis, "createImageBitmap");
  });
  root = createRoot(container);
  mounted = true;
  await act(async () => root.render(binderWithBanner()));
  await until(ready, "Draft loads despite failed image decoding");
  assert.match(document.body.textContent ?? "", /saved cover could not be opened/i);
  assert.equal(document.querySelector('img[alt="Book Cover"]'), null);
  await field("book-title", "Edit while cover unavailable");
  await until(ready, "Unrelated title edit saves");
  const withUnreadableCover = await loadBinderSnapshot();
  assert.ok(withUnreadableCover.ok);
  assert.deepEqual(withUnreadableCover.snapshot?.cover, cover);
  assert.equal(withUnreadableCover.snapshot?.bookTitle, "Edit while cover unavailable");
  const beforeCoverlessDownload = downloads.length;
  await prepare("EPUB");
  await click("Download EPUB");
  await until(() => downloads.length === beforeCoverlessDownload + 1, "An unavailable cover can be omitted from EPUB output");
  const withoutPreview = await JSZip.loadAsync(await downloads.at(-1)!.blob.arrayBuffer());
  const withoutPreviewContainer = new DOMParser().parseFromString(await withoutPreview.file("META-INF/container.xml")!.async("string"), "application/xml");
  const withoutPreviewOpf = withoutPreviewContainer.getElementsByTagName("rootfile")[0].getAttribute("full-path")!;
  const withoutPreviewPackage = new DOMParser().parseFromString(await withoutPreview.file(withoutPreviewOpf)!.async("string"), "application/xml");
  assert.equal([...withoutPreviewPackage.getElementsByTagName("item")].some((entry) => entry.getAttribute("properties") === "cover-image"), false);

  await act(async () => root.unmount());
  mounted = false;
  decodeUnavailable.value = false;
  root = createRoot(container);
  mounted = true;
  await act(async () => root.render(binderWithBanner()));
  await until(ready, "Saved cover can recover on reload");
  assert.ok(document.querySelector('img[alt="Book Cover"]'));
  assert.equal((document.getElementById("book-title") as HTMLInputElement).value, "Edit while cover unavailable");
  await click("Remove cover");
  await until(ready, "Explicit removal persists");
  const noCover = await loadBinderSnapshot();
  assert.ok(noCover.ok);
  assert.equal(noCover.snapshot?.cover, null);

  await act(async () => root.unmount());
  mounted = false;
  db.setRecord({ ...noCover.snapshot, sequence: { ...priorSequence, retryAfterAt: "9999999999999999999999" } });
  root = createRoot(container);
  mounted = true;
  await act(async () => root.render(binderWithBanner()));
  await until(ready, "Draft with an out-of-range retry date restores");
  assert.match(document.body.textContent ?? "", /wait that cannot be displayed/);
  assert.doesNotMatch(document.body.textContent ?? "", /Invalid Date/);
  const beforeUnrenderableDeadline = requests.length;
  await click("Resume Chapter Sequence");
  await until(() => interrupted().length === 1, "An out-of-range deadline still pauses resume");
  assert.equal(requests.length, beforeUnrenderableDeadline);

  const evidenceDirectory = process.env.FANFICBINDER_AUDIT_OUTPUT;
  if (evidenceDirectory) {
    await mkdir(evidenceDirectory, { recursive: true });
    for (const [index, basename] of ["binder-retry.epub", "binder-retry.html"].entries()) {
      await writeFile(join(evidenceDirectory, basename), new Uint8Array(await downloads[index].blob.arrayBuffer()), { flag: "wx" });
    }
  }
});

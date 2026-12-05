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
  const requests: { source: string; signal: AbortSignal; reply: (response: Response) => void }[] = [];
  Object.assign(window, {
    gtag: (...args: unknown[]) => events.push(args),
    saveAs: (blob: Blob, name: string) => downloads.push({ blob, name }),
    confirm: () => true,
  });
  const globals = {
    React, window, document, navigator: window.navigator, history: window.history, location: window.location,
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
  const reply = (item: typeof requests[number], html: string, status = 200) => act(async () => {
    item.reply(new Response(html, { status, headers: { "content-type": status === 200 ? "text/html" : "application/json", "x-source-url": item.source } }));
  });
  const ready = () => document.body.textContent!.includes("Binder saved on this device");
  const queue = () => Array.from(document.querySelectorAll("h3"), (element) => element.textContent).filter((title) =>
    ["Chapter One", "Chapter Two", "Chapter Three", "Accepted Fetch", "Manual Chapter"].includes(title ?? ""));

  await act(async () => root.render(createElement(Home)));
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
  const indexHtml = shell(`<ol class="chapter index group">${ids.map((id, i) => `<li><a href="${work}/chapters/${id}">${names[i]}</a></li>`).join("")}</ol>`);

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
  await reply(active, "<title>Accepted Fetch</title><article><p>Accepted generic text.</p></article>");
  await until(() => queue()[0] === "Accepted Fetch", "Generic chapter accepted");
  assert.equal((document.getElementById("url-input") as HTMLInputElement).value, work);

  await click("Detect AO3 Chapters");
  await reply(await request(3, work), indexHtml);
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
  await act(async () => root.render(createElement(Home)));
  await until(() => ready() && document.body.textContent!.includes("Resume AO3 Import"), "Interrupted work is restored");
  assert.equal(events.length, 3, "Restore should not count as adding chapters");
  await click("Resume AO3 Import");
  await reply(await request(7, `${work}/chapters/222`), chapterHtml(1));
  await until(() => queue().includes("Chapter Two"), "Retry succeeded");
  assert.deepEqual(queue(), ["Accepted Fetch", "Chapter One", "Chapter Two", "Chapter Three"]);
  assert.equal(requests.length, 8, "Resume skips verified chapters");

  await click("Manual", '[role="tab"]');
  await click("Add Custom Chapter");
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(document.getElementById(dialog?.getAttribute("aria-describedby") ?? "")?.textContent, "Enter a title and paste or type the chapter text.");
  await field("chapter-title", "Manual Chapter");
  await field("chapter-content", "Manual plain text");
  await click("Save Chapter");
  await click("Download EPUB");
  await until(() => downloads.length === 1, "EPUB download requested");
  await click("Reader Mode");
  const readerButton = Array.from(document.querySelectorAll("button"))
    .find((button) => button.textContent?.trim().startsWith("Download Reader Mode"));
  assert.ok(readerButton);
  await act(async () => { readerButton.click(); readerButton.click(); });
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
  assert.deepEqual(spineTexts, ["Accepted generic text.", ...prose, "Manual plain text"]);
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
  await click("Download Reader Mode");
  assert.equal(downloads.length, 3, "Validation blocks the download request");
  assert.equal(events.length, expectedNames.length);
  await field("book-language", "");
  Object.assign(window, { "ga-disable-G-JSR0ENQPEY": true });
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
  const cleared = await request(8, "https://example.test/clear");
  await click("Clear All");
  assert.equal(cleared.signal.aborted, true);
  await reply(cleared, "<title>Old Chapter</title><article><p>Late clear result.</p></article>");
  await until(() => ready() && queue().length === 0, "Clear should finish with an empty binder");
  assert.equal(await loadBinderSnapshot().then((loaded) => loaded.ok && loaded.snapshot), null);
  await field("url-input", "https://example.test/unmount");
  await click("Fetch Chapter");
  const unmounted = await request(9, "https://example.test/unmount");
  await act(async () => root.unmount());
  mounted = false;
  assert.equal(unmounted.signal.aborted, true);
  await reply(unmounted, "<title>Old Chapter</title><article><p>Late unmount result.</p></article>");
  assert.equal(events.length, expectedNames.length);

  root = createRoot(container);
  mounted = true;
  db.controls.failRead = true;
  await act(async () => root.render(createElement(Home)));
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
  await act(async () => root.render(createElement(Home)));
  await until(ready, "Metadata-only draft restored on reload");
  assert.equal((document.getElementById("book-title") as HTMLInputElement).value, "Last Rapid Edit");

  const evidenceDirectory = process.env.FANFICBINDER_AUDIT_OUTPUT;
  if (evidenceDirectory) {
    await mkdir(evidenceDirectory, { recursive: true });
    for (const [index, basename] of ["binder-retry.epub", "binder-retry.html"].entries()) {
      await writeFile(join(evidenceDirectory, basename), new Uint8Array(await downloads[index].blob.arrayBuffer()), { flag: "wx" });
    }
  }
});

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { Server } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";

const toolkit = process.env.FANFICBINDER_BROWSER_TOOLKIT;
const output = process.env.FANFICBINDER_AUDIT_OUTPUT;
assert.ok(toolkit && output, "Set the approved browser toolkit and an empty audit output directory.");
const requirePlaywright = createRequire(join(toolkit, "diagram-toolkit", "package.json"));
const { chromium } = requirePlaywright("playwright-core");
const { verifyEdgeSandbox } = await import(pathToFileURL(join(toolkit, "verification-fixtures", "verify-edge-sandbox.mjs")));
await mkdir(output, { recursive: true });
assert.deepEqual(await readdir(output), [], "Choose a fresh audit output directory.");
const manifest = JSON.parse(await readFile("dist/public/.vite/manifest.json", "utf8"));
const contactChunk = "/" + manifest["src/pages/contact.tsx"].file;

const originalListen = Server.prototype.listen;
let server;
Server.prototype.listen = function (_options, callback) {
  server = this;
  return originalListen.call(this, { host: "127.0.0.1", port: 0 }, callback);
};
try {
  await import("../dist/index.js");
} finally {
  Server.prototype.listen = originalListen;
}
if (!server.listening) await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
const caseResults = [];
let browser;

async function check(name, run) {
  if (process.env.FANFICBINDER_AUDIT_CASE && !name.startsWith(process.env.FANFICBINDER_AUDIT_CASE)) return;
  try {
    await run();
    caseResults.push({ name, result: "passed" });
    console.log("PASS", name);
  } catch (error) {
    caseResults.push({ name, result: "failed", error: String(error.stack ?? error) });
      console.error("FAIL", name, error.stack ?? error);
  }
}

async function open(options, fixture) {
  const context = await browser.newContext(options);
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin && url.protocol !== "file:") return route.abort();
    if (url.pathname === "/api/proxy") {
      assert.ok(fixture, "Every source request needs an explicit fixture.");
      const source = url.searchParams.get("url");
      return route.fulfill({
        status: 200,
        contentType: "text/plain; charset=utf-8",
        headers: { "x-source-url": source, "x-source-kind": "html" },
        body: await fixture(source),
      });
    }
    await route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  return { context, page };
}

async function saved(page) {
  await page.getByText(/^Binder saved on this device/).waitFor();
}

async function manual(page, title, content) {
  await page.getByRole("tab", { name: "Manual" }).click();
  await page.getByRole("button", { name: "Add Custom Chapter" }).click();
  await page.getByLabel("Chapter Title").fill(title);
  await page.getByLabel("Content", { exact: true }).fill(content);
}

async function download(page, format, prefix) {
  if (format === "Reader Mode") await page.getByRole("button", { name: /Reader Mode Best/ }).click();
  await page.getByRole("button", { name: `Prepare ${format}`, exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: `Download ${format}`, exact: true }).click(),
  ]);
  assert.equal(await file.failure(), null);
  const path = join(output, prefix + "-" + file.suggestedFilename());
  await file.saveAs(path);
  assert.ok((await readFile(path)).length > 150);
  return path;
}

async function openReaderOffline(context, page, file) {
  await context.setOffline(true);
  await page.goto(pathToFileURL(resolve(file)).href);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  assert.ok(await skip.evaluate((link) => link === document.activeElement && link.getBoundingClientRect().width > 10));
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "content");
}

async function hydrated(page) {
  const expected = new URL(page.url()).pathname.replace(/\/+$/, "") || "/";
  await page.waitForFunction((path) => document.documentElement.dataset.fanficbinderRouteReady === path, expected);
}

async function followFragment(page, name) {
  await page.getByRole("link", { name, exact: true }).click();
  const target = await page.evaluate(() => document.getElementById(decodeURIComponent(location.hash.slice(1)))?.textContent);
  assert.ok(target, `Resolved local fragment for ${name}`);
}

try {
  browser = await chromium.launch({
    channel: "msedge",
    headless: true,
    chromiumSandbox: true,
    timeout: 20_000,
    args: ["--enable-automation", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"],
    ignoreDefaultArgs: [
      "--disable-client-side-phishing-detection", "--disable-component-update", "--disable-ipc-flooding-protection",
      "--disable-popup-blocking", "--enable-unsafe-swiftshader", "--password-store=basic", "--use-mock-keychain",
      "--unsafely-disable-devtools-self-xss-warnings",
      "--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,DialMediaRouteProvider,GlobalMediaControls,HttpsUpgrades,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,BlockOriginHeaderModificationOnRedirect,Translate,AutoDeElevate,OptimizationHints,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion",
    ],
  });
  const sandbox = await verifyEdgeSandbox(browser);
  await writeFile(join(output, "edge-audit-sandbox.json"), JSON.stringify({ version: browser.version(), ...sandbox }, null, 2));

  await check("A1/A2/C6 short and narrow viewports, enlarged text, disclosure, small native downloads", async () => {
    const { context, page } = await open({ viewport: { width: 667, height: 320 }, reducedMotion: "reduce" });
    try {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(origin);
      await saved(page);
      await page.addStyleTag({ content: "html { font-size: 150% }" });
      await manual(page, "Small synthetic chapter", "Local text only, saved in a real browser.");
      page.once("dialog", (prompt) => prompt.dismiss());
      await page.keyboard.press("Escape");
      // Dismiss the discard prompt and retain the draft.
      const dialog = page.getByRole("dialog");
      assert.ok(await dialog.isVisible());
      const geometry = await dialog.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom, viewport: innerHeight, overflow: getComputedStyle(node).overflowY };
      });
      assert.ok(geometry.top >= -1 && geometry.bottom <= geometry.viewport + 1 && geometry.overflow === "auto",
        JSON.stringify(geometry));
      await page.screenshot({ path: join(output, "manual-short-landscape.png") });
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement.textContent), "Save Chapter");
      await page.keyboard.press("Enter");
      await saved(page);
      await page.setViewportSize({ width: 360, height: 610 });
      await manual(page, "Discard me", "Synthetic draft");
      await page.setViewportSize({ width: 360, height: 250 });
      page.once("dialog", (prompt) => prompt.accept());
      await dialog.getByRole("button", { name: "Close" }).focus();
      await page.screenshot({ path: join(output, "manual-close-reduced-viewport.png") });
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement?.textContent?.includes("Add Custom Chapter"));
      await page.setViewportSize({ width: 360, height: 610 });
      const footer = page.getByRole("navigation", { name: "Footer navigation" });
      const disclosure = page.getByRole("complementary", { name: "Privacy disclosure" });
      await hydrated(page);
      await disclosure.waitFor();
      for (const link of ["Contact", "Privacy Policy"]) await footer.getByRole("link", { name: link }).click({ trial: true });
      const epub = await download(page, "EPUB", "small");
      await disclosure.getByRole("button", { name: "Got it" }).click();
      await disclosure.waitFor({ state: "hidden" });
      for (const link of ["Contact", "Privacy Policy"]) await footer.getByRole("link", { name: link }).click({ trial: true });
      const reader = await download(page, "Reader Mode", "small");
      const archive = await JSZip.loadAsync(await readFile(epub));
      assert.equal(await archive.file("mimetype").async("string"), "application/epub+zip");
      const chapterPath = join(output, "small-chapter_1.xhtml");
      await writeFile(chapterPath, await archive.file("OEBPS/chapter_1.xhtml").async("nodebuffer"));
      assert.deepEqual(errors, [], "Hydration and interaction complete without page errors");
      await openReaderOffline(context, page, reader);
      await page.getByRole("heading", { name: "Small synthetic chapter" }).waitFor();
      await page.goto(pathToFileURL(resolve(chapterPath)).href);
      await page.getByRole("heading", { name: "Small synthetic chapter" }).waitFor();
    } finally {
      await context.close();
    }
  });

  await check("A3 actual Back and Forward, immediate autosave, two-tab conflict and failed-write recovery", async () => {
    const { context, page } = await open();
    try {
      await page.goto(origin + "/guides/");
      await page.getByRole("link", { name: "Back to Binder", exact: true }).click();
      await saved(page);
      await manual(page, "In memory", "Unsubmitted text survives history traversal");
      await page.goBack();
      assert.match(page.url(), /\/guides\/$/);
      await page.goForward();
      assert.equal(await page.getByLabel("Chapter Title").inputValue(), "In memory");
      assert.equal(await page.getByLabel("Content", { exact: true }).inputValue(), "Unsubmitted text survives history traversal");
      await page.getByRole("button", { name: "Save Chapter" }).click();
      await page.getByRole("heading", { name: "In memory" }).waitFor();
      await page.locator("#book-title").fill("Immediate save");
      await page.goBack();
      await page.goForward();
      await saved(page);
      const peer = await context.newPage();
      await peer.goto(origin);
      await saved(peer);
      assert.equal(await peer.locator("#book-title").inputValue(), "Immediate save");
      await peer.getByRole("heading", { name: "In memory" }).waitFor();
      await peer.locator("#book-title").fill("Second tab wins");
      await saved(peer);
      await page.locator("#book-title").fill("Stale tab edit");
      await page.getByText(/Autosave paused/).waitFor();
      await page.getByRole("button", { name: "Retry Autosave" }).click();
      await page.getByText(/There is a different saved binder/).waitFor();
      await page.goBack();
      await page.goForward();
      assert.equal(await page.locator("#book-title").inputValue(), "Stale tab edit");
      assert.equal(await peer.locator("#book-title").inputValue(), "Second tab wins");
      await peer.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function () {
          IDBObjectStore.prototype.put = put;
          throw new DOMException("Synthetic failed commit", "QuotaExceededError");
        };
      });
      await peer.locator("#book-title").fill("Retry stored this edit");
      await peer.getByText(/Autosave paused/).waitFor();
      await peer.getByRole("button", { name: "Retry Autosave" }).click();
      await saved(peer);
      await peer.reload();
      await saved(peer);
      assert.equal(await peer.locator("#book-title").inputValue(), "Retry stored this edit");
    } finally {
      await context.close();
    }
  });

  await check("A4 cold-start and in-app failed chunks recover from deliberate reload", async () => {
    for (const startup of [true, false]) {
      const { context, page } = await open();
      try {
        let requests = 0;
        let available = false;
        await page.route(origin + contactChunk, (route) => {
          requests++;
          return available ? route.continue() : route.abort("failed");
        });
        if (startup) await page.goto(origin + "/contact/");
        else {
          await page.goto(origin);
          await saved(page);
          await page.getByRole("navigation", { name: "Footer navigation" }).getByRole("link", { name: "Contact" }).click();
        }
        await page.getByRole("heading", { name: "This page couldn’t open" }).waitFor();
        const before = requests;
        assert.ok(before > 0);
        available = true;
        await page.getByRole("button", { name: "Reload page" }).click();
        await page.getByRole("heading", { name: /Contact/ }).waitFor();
        await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
        assert.ok(requests > before, "Reload performed a fresh route chunk request");
      } finally {
        await context.close();
      }
    }
  });

  await check("A5 cover preview, crop and generated output survive cancel; discard clears the editor", async () => {
    const { context, page } = await open();
    try {
      await page.goto(origin);
      await saved(page);
      await manual(page, "Cover audit source", "Synthetic story for local cover editing.");
      await page.getByRole("button", { name: "Save Chapter" }).click();
      const source = await download(page, "EPUB", "cover-source");
      const original = await readFile(source);
      await page.goto(origin + "/tools/epub-cover-changer/");
      await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
      const binder = page.getByRole("link", { name: "Back to Binder", exact: true });
      await binder.click();
      await saved(page);
      await page.goBack();
      const replacement = await page.evaluate(() => {
        const image = document.createElement("canvas");
        image.width = 80;
        image.height = 120;
        const drawing = image.getContext("2d");
        drawing.fillStyle = "#794999";
        drawing.fillRect(0, 0, 80, 120);
        return image.toDataURL("image/png").split(",")[1];
      });
      await page.locator("#cover-epub-file").setInputFiles(source);
      const input = page.locator("#cover-image-file");
      await input.setInputFiles({ name: "cover-fixture.png", mimeType: "image/png", buffer: Buffer.from(replacement, "base64") });
      await page.locator("#cover-fit").selectOption("fill");
      await page.locator("#cover-cropX").fill("73");
      page.once("dialog", (prompt) => prompt.dismiss());
      await binder.click();
      assert.match(page.url(), /epub-cover-changer/);
      assert.equal(await page.locator("#cover-cropX").inputValue(), "73");
      await page.getByRole("button", { name: "Review cover change" }).click();
      await page.getByRole("button", { name: "Generate updated EPUB" }).click();
      const updated = page.getByRole("button", { name: "Download updated EPUB" });
      await updated.waitFor();
      const refreshPrompt = page.waitForEvent("dialog");
      await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
      const confirmation = await refreshPrompt;
      assert.equal(confirmation.type(), "beforeunload");
      await confirmation.dismiss();
      await updated.waitFor();
      page.once("dialog", (prompt) => prompt.dismiss());
      await binder.click();
      await updated.waitFor();
      const [file] = await Promise.all([page.waitForEvent("download"), updated.click()]);
      assert.equal(await file.failure(), null);
      assert.match(file.suggestedFilename(), /-cover-edited\.epub$/);
      await file.saveAs(join(output, file.suggestedFilename()));
      assert.deepEqual(await readFile(source), original);
      await page.locator("#cover-cropX").fill("42");
      page.once("dialog", (prompt) => prompt.accept());
      await binder.click();
      await saved(page);
      await page.goBack();
      await page.getByRole("button", { name: "Choose EPUB file" }).waitFor();
      assert.equal(await page.locator("#cover-fit").count(), 0);
    } finally {
      await context.close();
    }
  });

  await check("B3 duplicate-safe continuation after an interrupted IndexedDB save", async () => {
    const base = "https://overlap.example/chapter/";
    const visited = [];
    let releaseSecond;
    const secondGate = new Promise((resolveSecond) => { releaseSecond = resolveSecond; });
    const { context, page } = await open({}, async (source) => {
      visited.push(source);
      const part = Number(source.slice(base.length));
      if (part === 2 && visited.filter((url) => url === source).length === 1) await secondGate;
      return `<title>Overlap part ${part}</title><article><p>Synthetic chapter ${part} contains readable prose.</p></article>
        ${part < 3 ? `<nav><a rel="next" href="./${part + 1}">Next chapter</a></nav>` : ""}`;
    });
    try {
      await page.goto(origin);
      await saved(page);
      await page.locator("#url-input").fill(base + 1);
      await page.getByRole("button", { name: "Fetch Chapter" }).click();
      await page.getByRole("heading", { name: "Overlap part 1", exact: true }).waitFor();
      await saved(page);
      await page.locator("#url-input").fill(base + 1);
      await page.locator("#multi-chapter").click();
      await page.getByRole("button", { name: "Start Chapter Fetch Sequence" }).click();
      await page.getByText("Fetching chapter 2…", { exact: true }).waitFor();
      await saved(page);
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function () {
          IDBObjectStore.prototype.put = put;
          throw new DOMException("Synthetic failed sequence commit", "QuotaExceededError");
        };
      });
      releaseSecond();
      await page.getByText(/Autosave paused/).waitFor();
      await page.getByRole("heading", { name: "Overlap part 3", exact: true }).waitFor();
      page.once("dialog", (prompt) => prompt.accept());
      await page.reload();
      await saved(page);
      const titles = () => page.getByRole("heading", { name: /^Overlap part \d$/ }).allTextContents();
      assert.deepEqual(await titles(), ["Overlap part 1"], "The failed transaction left the persisted queue intact");
      await page.getByRole("button", { name: "Resume Chapter Sequence" }).click();
      await page.getByRole("heading", { name: "Overlap part 3", exact: true }).waitFor();
      await saved(page);
      assert.deepEqual(await titles(), ["Overlap part 1", "Overlap part 2", "Overlap part 3"]);
      assert.deepEqual(visited, [1, 1, 2, 3, 2, 3].map((part) => base + part));
    } finally {
      releaseSecond();
      await context.close();
    }
  });

  await check("B/C sequence continuation, AO3 direct and whole-work fixtures, larger native and offline output", async () => {
    const sequenceBase = "https://sequence.example/chapter/";
    const ao3 = "https://archiveofourown.org/works/42";
    const fetches = [];
    const ao3Shell = (title, chapters, navigation = "") => `<main><div class="work">${navigation}<div id="work-skin"><div id="workskin">
      <div class="preface"><h2 class="title">${title}</h2><h3 class="byline"><a rel="author">Test Author</a></h3></div>
      <div id="chapters">${chapters}</div></div></div></div></main>`;
    const { context, page } = await open({}, (source) => {
      fetches.push(source);
      if (source === ao3) return ao3Shell("Whole work", '<div class="userstuff" role="article"><p>Whole work preview.</p></div>',
        `<ul class="work navigation actions">
        <li class="chapter"><ul id="chapter_index"><li><form><select id="selected_id">
        <option value="111" selected>1. Chapter One</option><option value="222">2. Chapter Two</option></select></form></li></ul></li></ul>`);
      if (source.startsWith(ao3 + "/chapters/")) {
        const first = source.endsWith("111");
        return ao3Shell("Whole work", `<div class="chapter" id="chapter-${first ? 1 : 2}"><div class="chapter preface"><h3 class="title"><a href="${source.replace("https://archiveofourown.org", "")}">Chapter ${first ? "One" : "Two"}</a></h3></div>
          <div class="userstuff" role="article"><p>Whole work body ${first ? "one" : "two"}.</p></div></div>`);
      }
      if (source === "https://archiveofourown.org/works/73") {
        return ao3Shell("One-shot fixture title", `<div class="userstuff" role="article"><p>One-shot fixture prose.</p></div>`);
      }
      assert.ok(source.startsWith(sequenceBase), source);
      const number = Number(source.slice(sequenceBase.length));
      const notes = number === 1
        ? '<p><a id="back" href="/chapter/2#2é">Next chapter note</a> <a href="/chapter/2">Second chapter</a> <a href="/chapter/99">Unbundled</a> <a href="#1本">Local note</a></p><p id="1本">Local note target.</p>'
        : number === 2 ? '<p id="2é">Chapter two note. This annotation explains the connection to the previous chapter. <a href="/chapter/1#back">Note backlink</a></p>' : "";
      return `<title>Part ${number}</title><main><article><h1>Part ${number}</h1>${notes}
        <p>${"Synthetic reading text for the larger artifact. ".repeat(150)}</p></article></main>
        <nav><a href="/unrelated" hidden>Next</a><a>Next</a><a rel="next" href="./${number === 52 ? 1 : number + 1}">Next</a></nav>`;
    });
    try {
      // Keep the host-pacer logic intact while advancing the synthetic fixture clock.
      await context.addInitScript(() => {
        const realNow = Date.now;
        let offset = 0;
        Date.now = () => realNow() + (offset += 2_200);
      });
      await page.goto(origin);
      await saved(page);
      const url = page.locator("#url-input");
      await url.fill(sequenceBase + "1");
      await page.locator("#multi-chapter").click();
      await page.getByRole("button", { name: "Start Chapter Fetch Sequence" }).click();
      try {
        await page.getByRole("heading", { name: "Part 50", exact: true }).waitFor({ timeout: 20_000 });
      } catch (error) {
        throw new Error(`Sequence made ${fetches.length} requests. ${(await page.locator("body").innerText()).slice(0, 2300)}`, { cause: error });
      }
      await saved(page);
      assert.equal(fetches.length, 50);
      await page.reload();
      await saved(page);
      await page.getByRole("button", { name: /Continue|Resume Chapter Sequence/ }).click();
      await page.getByRole("heading", { name: "Part 52", exact: true }).waitFor();
      await page.getByText(/^Added 2 new chapters\. A next-chapter link returned to a chapter already fetched/).waitFor();
      assert.deepEqual(fetches.slice(48), [49, 50, 51, 52].map((number) => sequenceBase + number));
      await url.fill("https://archiveofourown.org/works/73");
      await page.getByRole("button", { name: "Fetch Chapter" }).click();
      await page.getByRole("heading", { name: "One-shot fixture title", exact: true }).waitFor();
      await url.fill(ao3);
      await page.getByRole("button", { name: "Detect AO3 Chapters" }).click();
      await page.getByRole("button", { name: /Import All 2 Chapters/ }).click();
      await page.getByRole("heading", { name: "Chapter Two", exact: true }).waitFor();
      const epub = await download(page, "EPUB", "large");
      const reader = await download(page, "Reader Mode", "large");
      const archive = await JSZip.loadAsync(await readFile(epub));
      const selected = Object.keys(archive.files).filter((file) => /^OEBPS\/chapter_\d+\.xhtml$/.test(file));
      assert.equal(selected.length, 55);
      const epubDir = join(output, "extracted-chapters");
      await mkdir(epubDir, { recursive: true });
      for (const path of selected) {
        await writeFile(join(epubDir, path.split("/").at(-1)), await archive.file(path).async("nodebuffer"));
      }
      const first = join(epubDir, "chapter_1.xhtml");
      await openReaderOffline(context, page, reader);
      const ao3Titles = ["One-shot fixture title", "Chapter One", "Chapter Two"];
      assert.deepEqual(await page.locator("article h2").allTextContents(),
        [...Array.from({ length: 52 }, (_, index) => `Part ${index + 1}`), ...ao3Titles]);
      assert.equal(await page.getByRole("link", { name: "Unbundled" }).getAttribute("href"), sequenceBase + "99");
      await followFragment(page, "Local note");
      await followFragment(page, "Next chapter note");
      await followFragment(page, "Note backlink");
      await followFragment(page, "Second chapter");
      await page.goto(pathToFileURL(resolve(first)).href);
      await followFragment(page, "Local note");
      await followFragment(page, "Next chapter note");
      assert.match(page.url(), /chapter_2\.xhtml#/);
      await followFragment(page, "Note backlink");
      assert.match(page.url(), /chapter_1\.xhtml#/);
      for (const [index, title] of ao3Titles.entries()) {
        await page.goto(pathToFileURL(resolve(epubDir, `chapter_${index + 53}.xhtml`)).href);
        await page.getByRole("heading", { name: title, exact: true }).waitFor();
      }
    } finally {
      await context.close();
    }
  });

  await check("Smoke production routes, disclosure, and Ko-fi", async () => {
    const { context, page } = await open();
    try {
      const scripts = [];
      const errors = [];
      page.on("request", (request) => {
        if (request.resourceType() === "script") scripts.push(request.url());
      });
      page.on("pageerror", (error) => errors.push(error.message));
      for (const path of ["/", "/guides/", "/guides/web-fiction-to-epub/", "/tools/epub-inspector/",
        "/tools/epub-metadata-editor/", "/tools/epub-cover-changer/", "/tools/reading-calculator/",
        "/tools/word-count-to-pages/", "/tools/cover-studio/", "/tools/fanfiction-wrapped/"]) {
        await page.goto(origin + path);
        await page.locator("h1").waitFor();
        await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
      }
      await page.goto(origin + "/guides/web-fiction-to-epub/");
      await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
      await page.locator("#guide-url-entry").fill("https://example.test/story");
      await page.getByRole("button", { name: "Continue in the Binder" }).click();
      await saved(page);
      assert.equal(await page.locator("#url-input").inputValue(), "https://example.test/story");
      await page.locator("#book-title").fill("月の森");
      await manual(page, "Smoke chapter", "A synthetic chapter for the tools’ production smoke checks.");
      await page.getByRole("button", { name: "Save Chapter" }).click();
      const smokeBook = await download(page, "EPUB", "smoke");
      const smokeOriginal = await readFile(smokeBook);

      await page.goto(origin + "/tools/epub-inspector/");
      await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
      await page.locator("#epub-file").setInputFiles(smokeBook);
      await page.getByRole("heading", { name: "月の森", exact: true }).waitFor();

      await page.goto(origin + "/tools/epub-metadata-editor/");
      await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
      await page.locator("#metadata-file").setInputFiles(smokeBook);
      await page.getByRole("heading", { name: "Current book metadata" }).waitFor();
      await page.locator("#epub-edit-title").fill("雪の城");
      await page.getByRole("button", { name: "Review changes" }).click();
      await page.getByRole("button", { name: "Generate updated EPUB" }).click();
      const [editedFile] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download updated EPUB" }).click(),
      ]);
      assert.equal(await editedFile.failure(), null);
      assert.equal(editedFile.suggestedFilename(), "smoke-月の森-metadata-edited.epub");
      const editedPath = join(output, editedFile.suggestedFilename());
      await editedFile.saveAs(editedPath);
      const edited = await JSZip.loadAsync(await readFile(editedPath));
      assert.match(await edited.file("OEBPS/content.opf").async("string"), /<dc:title(?:\s[^>]+)?>雪の城<\/dc:title>/);
      assert.deepEqual(await readFile(smokeBook), smokeOriginal);

      await page.goto(origin + "/tools/reading-calculator/");
      await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
      await page.locator("#story-words").fill("12000");
      await page.locator("#reading-speed").fill("200");
      await page.getByTestId("reading-duration").filter({ hasText: /1 hour/ }).waitFor();

      await page.goto(origin + "/tools/word-count-to-pages/");
      await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
      await page.getByRole("button", { name: "Load worked example" }).click();
      await page.getByText("Estimated publication pages", { exact: true }).waitFor();
      await page.getByRole("link", { name: /Plan signatures for/ }).first().click();
      await page.getByRole("heading", { name: /signature calculator/i }).waitFor();

      await page.goto(origin + "/tools/cover-studio/");
      await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
      await page.getByRole("button", { name: "Generate cover image" }).click();
      await page.getByRole("button", { name: "Use in an EPUB" }).click();
      await page.locator("#cover-epub-file").setInputFiles(smokeBook);
      await page.getByText("Studio cover ready for review.", { exact: true }).waitFor();

      await page.goto(origin + "/tools/fanfiction-wrapped/");
      await hydrated(page);
      await page.getByRole("complementary", { name: "Privacy disclosure" }).waitFor();
      await page.getByRole("button", { name: "Try example data" }).click();
      await page.getByRole("button", { name: "Generate recap" }).click();
      await page.getByRole("button", { name: "Download PNG" }).click({ trial: true });

      await page.goto(origin);
      await saved(page);
      const kofi = page.getByRole("link", { name: /ko-fi/i });
      assert.match(await kofi.getAttribute("href"), /^https:\/\/ko-fi\.com\//);
      assert.equal(scripts.some((url) => /ko-fi\.com|kofi/i.test(url)), false);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
  await writeFile(join(output, "edge-audit-results.json"), JSON.stringify(caseResults, null, 2));
}

if (caseResults.some(({ result }) => result === "failed")) process.exitCode = 1;

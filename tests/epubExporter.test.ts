import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { JSDOM } from "jsdom";
import { createEpubBlob } from "../client/src/lib/exporters/epub";
import { binderExportFilename } from "../client/src/lib/exporters/filename";
import { createReaderModeHTML } from "../client/src/lib/exporters/readerHtml";
import { openEpubArchive } from "../client/src/lib/epubArchive";
import { inspectEpubContent, inspectSafeRasterHeader } from "../client/src/lib/epubContent";
import { parseEpubPackage } from "../client/src/lib/epubPackage";
import { countChapterWords, countChapterWordsAsync, type BookMetadata, type Chapter } from "../client/src/lib/chapter";
import { createEpub3InspectorFixture } from "./fixtures/epubInspectorFixtures";
import { changeCover, editTitle } from "./fixtures/exportedEpubWorkflows";
import { calculateReading, formatDuration } from "../client/src/lib/readingCalculator";

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const EPUB_NS = "http://www.idpf.org/2007/ops";
const OPF_NS = "http://www.idpf.org/2007/opf";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dom = new JSDOM("", { contentType: "text/html" });
const previousDOMParser = Object.getOwnPropertyDescriptor(globalThis, "DOMParser");
const previousXMLSerializer = Object.getOwnPropertyDescriptor(globalThis, "XMLSerializer");
const previousNode = Object.getOwnPropertyDescriptor(globalThis, "Node");
Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: dom.window.DOMParser });
Object.defineProperty(globalThis, "XMLSerializer", { configurable: true, value: dom.window.XMLSerializer });
Object.defineProperty(globalThis, "Node", { configurable: true, value: dom.window.Node });

after(() => {
  if (previousDOMParser) Object.defineProperty(globalThis, "DOMParser", previousDOMParser);
  else Reflect.deleteProperty(globalThis, "DOMParser");
  if (previousXMLSerializer) Object.defineProperty(globalThis, "XMLSerializer", previousXMLSerializer);
  else Reflect.deleteProperty(globalThis, "XMLSerializer");
  if (previousNode) Object.defineProperty(globalThis, "Node", previousNode);
  else Reflect.deleteProperty(globalThis, "Node");
  dom.window.close();
});

function parseXml(source: string, pathName: string): Document {
  const document = new dom.window.DOMParser().parseFromString(source, "application/xml");
  assert.equal(document.getElementsByTagName("parsererror").length, 0, `${pathName} must be well-formed XML`);
  return document as unknown as Document;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}

async function readPngFixture(): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(await createEpub3InspectorFixture());
  const image = zip.file("OPS/Images/cover.png");
  assert.ok(image, "the shared EPUB fixture should include a PNG image");
  return image.async("uint8array");
}

test("generated EPUB bytes contain matching EPUB 3 navigation, NCX, spine order, and valid metadata", async () => {
  const chapters: Chapter[] = [
    { id: "first", title: "Same title & <café>", content: "<p>First chapter — 日本語 and XML-safe text.</p><img src=\"https://images.example.test/art.jpg?key=one&amp;view=full\" alt=\"Café illustration\" />", wordCount: 7 },
    { id: "second", title: "Same title & <café>", content: "<p>Second chapter with an invalid control \u0001 removed.</p>", wordCount: 7 },
  ];
  const metadata: BookMetadata = { title: "A <Book> & Friends", author: "Zoë & 太郎" };
  const blob = await createEpubBlob(chapters, metadata, { spacing: "1.2; }</style><script>bad" });
  const reader = await openEpubArchive(blob);
  const book = await parseEpubPackage(reader);

  assert.equal(book.version, "3.0");
  assert.deepEqual(book.spine.map((item) => item.path), ["OEBPS/chapter_1.xhtml", "OEBPS/chapter_2.xhtml"]);
  assert.equal(book.warnings.some((warning) => /missing archive resource|missing item/.test(warning)), false);

  const packageDocument = parseXml(new TextDecoder().decode(await reader.read("OEBPS/content.opf")), "content.opf");
  const navItems = Array.from(packageDocument.getElementsByTagNameNS(OPF_NS, "item"))
    .filter((item) => item.getAttribute("properties")?.split(/\s+/).includes("nav"));
  assert.equal(navItems.length, 1);
  assert.equal(navItems[0].getAttribute("href"), "nav.xhtml");
  assert.equal(navItems[0].getAttribute("media-type"), "application/xhtml+xml");

  const navDocument = parseXml(new TextDecoder().decode(await reader.read("OEBPS/nav.xhtml")), "nav.xhtml");
  const toc = navDocument.getElementsByTagNameNS(XHTML_NS, "nav")[0];
  assert.ok(toc);
  assert.equal(toc.getAttributeNS(EPUB_NS, "type"), "toc");
  assert.equal(navDocument.documentElement.getAttribute("lang"), "en");
  assert.equal(navDocument.documentElement.getAttribute("xml:lang"), "en");
  const navLinks = Array.from(toc.getElementsByTagNameNS(XHTML_NS, "a"));
  assert.deepEqual(navLinks.map((link) => link.getAttribute("href")), ["chapter_1.xhtml", "chapter_2.xhtml"]);
  assert.deepEqual(navLinks.map((link) => link.textContent), chapters.map((chapter) => chapter.title));
  const firstChapter = parseXml(new TextDecoder().decode(await reader.read("OEBPS/chapter_1.xhtml")), "chapter_1.xhtml");
  const remoteImageFallback = firstChapter.getElementsByTagNameNS(XHTML_NS, "a")[0];
  assert.equal(remoteImageFallback?.getAttribute("href"), "https://images.example.test/art.jpg?key=one&view=full");
  assert.equal(remoteImageFallback?.textContent, "Café illustration");
  assert.equal(firstChapter.getElementsByTagNameNS(XHTML_NS, "img").length, 0);

  const ncxDocument = parseXml(new TextDecoder().decode(await reader.read("OEBPS/toc.ncx")), "toc.ncx");
  const ncxLinks = Array.from(ncxDocument.getElementsByTagNameNS("http://www.daisy.org/z3986/2005/ncx/", "content"));
  assert.deepEqual(ncxLinks.map((link) => link.getAttribute("src")), navLinks.map((link) => link.getAttribute("href")));

  const modified = packageDocument.getElementsByTagNameNS(OPF_NS, "meta");
  const timestamp = Array.from(modified).find((element) => element.getAttribute("property") === "dcterms:modified")?.textContent;
  assert.match(timestamp ?? "", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.ok(Number.isFinite(Date.parse(timestamp ?? "")));

  for (const chapterPath of ["OEBPS/chapter_1.xhtml", "OEBPS/chapter_2.xhtml"]) {
    const chapterDocument = parseXml(new TextDecoder().decode(await reader.read(chapterPath)), chapterPath);
    assert.equal(chapterDocument.documentElement.namespaceURI, XHTML_NS);
    assert.equal(chapterDocument.documentElement.getElementsByTagNameNS(XHTML_NS, "p").length, 1);
    const style = chapterDocument.getElementsByTagNameNS(XHTML_NS, "style")[0];
    assert.ok(style?.textContent?.includes("line-height: 1.6;"));
    assert.equal(style?.getElementsByTagNameNS(XHTML_NS, "script").length ?? 0, 0);
  }

  const inspection = await inspectEpubContent(reader, book);
  assert.equal(inspection.documents.length, 2);
  assert.ok(inspection.words !== null && inspection.words > 0);

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50, "mimetype should be the first local ZIP entry");
  assert.equal(view.getUint16(8, true), 0, "mimetype should be stored without compression");
  assert.equal(view.getUint16(6, true) & 0x09, 0, "mimetype has no encryption or data descriptor");
  const filenameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  const firstName = new TextDecoder().decode(bytes.subarray(30, 30 + filenameLength));
  assert.equal(firstName, "mimetype");
  assert.equal(extraLength, 0, "no extra fields on the physical mimetype header");
  const mimeStart = 30 + filenameLength + extraLength;
  assert.equal(new TextDecoder().decode(bytes.subarray(mimeStart, mimeStart + 20)), "application/epub+zip");
});

test("cover bytes determine the EPUB resource extension and manifest media type", async () => {
  const [png, jpeg] = await Promise.all([
    readPngFixture(),
    readFile(path.join(repoRoot, "client", "public", "opengraph.jpg")),
  ]);
  const cases = [
    { bytes: new Uint8Array(jpeg), declared: "image/png", file: "cover.jpg", mediaType: "image/jpeg" },
    { bytes: png, declared: "image/jpeg", file: "cover.png", mediaType: "image/png" },
  ] as const;

  for (const cover of cases) {
    const metadata = {
      title: "Cover fixture",
      author: "Test author",
      cover: toArrayBuffer(cover.bytes),
      coverMimeType: cover.declared,
    } as BookMetadata;
    const blob = await createEpubBlob([
      { id: "chapter", title: "Chapter", content: "<p>One simple chapter.</p>", wordCount: 3 },
    ], metadata);
    const reader = await openEpubArchive(blob);
    const book = await parseEpubPackage(reader);
    const coverItem = book.manifest.find((item) => item.properties.includes("cover-image"));
    assert.ok(coverItem);
    assert.equal(coverItem.href, cover.file);
    assert.equal(coverItem.mediaType, cover.mediaType);
    assert.deepEqual(await reader.read(`OEBPS/${cover.file}`), cover.bytes);
  }
});

test("generated publications survive metadata and cover edits in both orders", async () => {
  const png = await readPngFixture();
  const jpeg = new Uint8Array(await readFile(path.join(repoRoot, "client", "public", "opengraph.jpg")));
  const dimensions = inspectSafeRasterHeader(jpeg);
  const base = await createEpubBlob([
    { id: "chapter", title: "The opening", content: "<p>Four words,<br> and more. 日本語。</p>", wordCount: 7 },
  ], { title: "Original", author: "Example Author", cover: toArrayBuffer(png) });
  const original = await openEpubArchive(base);
  const originalBook = await parseEpubPackage(original);
  const metadataFirst = await editTitle(base, "Edited & reopened");
  const coverFirst = await changeCover(base, jpeg, "image/jpeg", dimensions.width, dimensions.height);
  const addToUncovered = await createEpubBlob([
    { id: "chapter", title: "The opening", content: "<p>Another uncovered chapter.</p>", wordCount: 4 },
  ], { title: "No cover", author: "Example Author" });
  const withNewCover = await changeCover(addToUncovered, png, "image/png", 80, 120);
  const coveredReader = await openEpubArchive(withNewCover);
  const coveredBook = await parseEpubPackage(coveredReader);
  assert.equal(coveredBook.cover?.mediaType, "image/png");
  assert.deepEqual(await coveredReader.read(coveredBook.cover!.path!), png);

  const editedBlobs = [
    metadataFirst, coverFirst,
    await changeCover(metadataFirst, jpeg, "image/jpeg", dimensions.width, dimensions.height),
    await editTitle(coverFirst, "Edited & reopened"),
  ];
  for (const [index, output] of editedBlobs.entries()) {
    const reader = await openEpubArchive(output);
    const book = await parseEpubPackage(reader);
    assert.equal(book.metadata.titles[0], index === 1 ? "Original" : "Edited & reopened");
    assert.deepEqual(book.metadata.identifiers, originalBook.metadata.identifiers);
    assert.equal(book.navigation.source, "epub3-nav");
    assert.equal(book.navigation.items.length, 1);
    const content = await inspectEpubContent(reader, book);
    assert.equal(content.partial, false);
    assert.ok(content.words !== null && content.words > 0);
    const cover = book.cover!;
    const coverBytes = await reader.read(cover.path!);
    assert.deepEqual(coverBytes, index === 0 ? png : jpeg);
    assert.equal(cover.mediaType, index === 0 ? "image/png" : "image/jpeg");
    assert.deepEqual(inspectSafeRasterHeader(coverBytes), index === 0
      ? { format: "image/png", width: 80, height: 120 } : dimensions);
    for (const entry of original.paths.filter((item) => item !== originalBook.packagePath)) {
      assert.deepEqual(await reader.read(entry), await original.read(entry), entry + " changed");
    }
  }
});

test("resolves imported links, keeps the outer anchor around images, and preserves chapter formatting", async () => {
  const generated = await createEpubBlob([
    { id: "one", title: "Heading", sourceUrl: "https://example.invalid/work/chapter",
      content: '<p><em>First&nbsp;line</em><br><a href="/work">Index</a>' +
        '<a href="#section"><span><img src="https://example.invalid/image.png" alt="Panel"></span></a></p>',
      wordCount: 4 },
    { id: "two", title: "Second", content: '<p><a href="./unavailable"><strong>Label remains</strong></a>.</p>', wordCount: 2 },
  ], { title: "Example", author: "Author" }, { spacing: "1.8", font: "sans", dropCaps: true });
  const reader = await openEpubArchive(generated);
  const decode = (data: Uint8Array) => new TextDecoder().decode(data);
  const first = parseXml(decode(await reader.read("OEBPS/chapter_1.xhtml")), "first chapter");
  const second = parseXml(decode(await reader.read("OEBPS/chapter_2.xhtml")), "second chapter");
  const links = [...first.getElementsByTagNameNS(XHTML_NS, "a")];
  assert.deepEqual(links.map((link) => link.getAttribute("href")), [
    "https://example.invalid/work", null,
  ]);
  assert.equal(links[1].textContent, "Panel");
  assert.equal(first.getElementsByTagNameNS(XHTML_NS, "img").length, 0);
  assert.equal(first.getElementsByTagNameNS(XHTML_NS, "em")[0].textContent, "First\u00a0line");
  assert.equal(first.getElementsByTagNameNS(XHTML_NS, "br").length, 1);
  assert.equal(second.getElementsByTagNameNS(XHTML_NS, "a").length, 0);
  assert.equal(second.getElementsByTagNameNS(XHTML_NS, "strong")[0].textContent, "Label remains");
  assert.match(first.getElementsByTagNameNS(XHTML_NS, "style")[0].textContent ?? "", /line-height: 1\.8;/);
});

test("EPUB XHTML keeps hidden prose out and preserves scoped footnote fragments", async () => {
  const content = '<p><a id="fnref1" href="#fn1">[1]</a></p>' +
    '<div id="fn1">Footnote text. <a id="back1" href="#fnref1">Back</a></div>' +
    '<p><a href="#missing">Missing target</a> ' +
    '<a href="https://outside.example/reference#fn1">External reference</a> ' +
    '<a href="https://archiveofourown.org/works/77/chapters/1?view_full_work=true#fn1">Same chapter reference</a> ' +
    '<a href="https://archiveofourown.org/works/77/chapters/1?edition=alternate#fn1">Different document reference</a></p>' +
    '<p hidden id="hidden">Hidden footnote text.</p><p><a href="#hidden">Omitted target</a></p>' +
    '<p style="display:none">Hidden display text.</p><p style="opacity:0.5">Visible faint text.</p>' +
    '<style>p { background-image: url(https://evil.example/remote.css) }</style>' +
    '<p><a href="#image-target">Jump to remote image</a></p>' +
    '<img id="image-target" src="https://images.example/remote.jpg" alt="Remote illustration" />' +
    '<a href="https://images.example/details"><img id="linked-image-target" src="https://images.example/linked.jpg" alt="Linked illustration" /></a>' +
    '<p><a href="#linked-image-target">Jump to linked image</a></p>';
  const blob = await createEpubBlob([
    { id: "one", title: "First", content, sourceUrl: "https://archiveofourown.org/works/77/chapters/1?view_full_work=true", wordCount: 0 },
    { id: "two", title: "Second", content, sourceUrl: "https://archiveofourown.org/works/77/chapters/2", wordCount: 0 },
    { id: "three", title: "Third", content: '<p><a href="#local-target">Jump</a> <a id="local-target" href="./missing.html">Unfetchable target</a></p>', wordCount: 0 },
  ], { title: "Footnotes", author: "Writer" });
  const archive = await openEpubArchive(blob);
  const decode = (data: Uint8Array) => new TextDecoder().decode(data);
  const first = parseXml(decode(await archive.read("OEBPS/chapter_1.xhtml")), "first chapter");
  const second = parseXml(decode(await archive.read("OEBPS/chapter_2.xhtml")), "second chapter");
  const third = parseXml(decode(await archive.read("OEBPS/chapter_3.xhtml")), "chapter without source URL");
  const firstIds = Array.from(first.getElementsByTagNameNS(XHTML_NS, "*"))
    .map((element) => element.getAttribute("id"))
    .filter((id): id is string => id !== null);
  const secondIds = Array.from(second.getElementsByTagNameNS(XHTML_NS, "*"))
    .map((element) => element.getAttribute("id"))
    .filter((id): id is string => id !== null);
  assert.ok(firstIds.includes("chapter-1-fnref1"));
  assert.ok(firstIds.includes("chapter-1-fn1"));
  assert.ok(firstIds.includes("chapter-1-back1"));
  assert.ok(firstIds.includes("chapter-1-image-target"));
  assert.ok(firstIds.includes("chapter-1-linked-image-target"));
  assert.ok(secondIds.includes("chapter-2-fnref1"));
  assert.ok(secondIds.includes("chapter-2-fn1"));
  assert.equal(new Set([...firstIds, ...secondIds]).size, firstIds.length + secondIds.length);
  assert.doesNotMatch(first.documentElement.textContent ?? "", /Hidden footnote text|Hidden display text/);
  assert.doesNotMatch(first.documentElement.outerHTML, /evil\.example/);
  assert.match(first.documentElement.textContent ?? "", /Visible faint text/);

  const firstLinks = Array.from(first.getElementsByTagNameNS(XHTML_NS, "a"));
  assert.equal(firstLinks.find((link) => link.textContent === "[1]")?.getAttribute("href"), "#chapter-1-fn1");
  assert.equal(firstLinks.find((link) => link.textContent === "Back")?.getAttribute("href"), "#chapter-1-fnref1");
  assert.equal(firstLinks.find((link) => link.textContent === "External reference")?.getAttribute("href"), "https://outside.example/reference#fn1");
  assert.equal(firstLinks.find((link) => link.textContent === "Same chapter reference")?.getAttribute("href"), "#chapter-1-fn1");
  assert.equal(firstLinks.find((link) => link.textContent === "Different document reference")?.getAttribute("href"), "https://archiveofourown.org/works/77/chapters/1?edition=alternate#fn1");
  assert.equal(firstLinks.find((link) => link.textContent === "Missing target")?.hasAttribute("href"), false);
  assert.equal(firstLinks.find((link) => link.textContent === "Omitted target")?.hasAttribute("href"), false);
  assert.equal(firstLinks.find((link) => link.textContent === "Jump to remote image")?.getAttribute("href"), "#chapter-1-image-target");
  assert.equal(firstLinks.find((link) => link.textContent === "Remote illustration")?.getAttribute("id"), "chapter-1-image-target");
  assert.equal(firstLinks.find((link) => link.textContent === "Jump to linked image")?.getAttribute("href"), "#chapter-1-linked-image-target");
  assert.equal(firstLinks.find((link) => link.textContent === "Linked illustration")?.getAttribute("id"), null);
  assert.equal(first.getElementById("chapter-1-linked-image-target")?.localName, "span");
  assert.equal(third.getElementsByTagNameNS(XHTML_NS, "a")[0]?.getAttribute("href"), "#chapter-3-local-target");
  assert.equal(third.getElementById("chapter-3-local-target")?.localName, "a");
  assert.equal(third.getElementById("chapter-3-local-target")?.hasAttribute("href"), false);
});

test("EPUB and Reader preserve Unicode, leading-digit, named, and converted-wrapper fragment targets", async () => {
  const content = '<p><a href="#%E7%AF%80%20anchor">Section</a> ' +
    '<a href="#1footnote">Footnote</a> <a href="#legacy%3Aanchor">Legacy</a> ' +
    '<a href="#outer%20target">Wrapper</a></p>' +
    '<section id="節 anchor"><p>Section target.</p></section>' +
    '<div id="1footnote">Footnote target.</div>' +
    '<a name="legacy:anchor">Legacy target.</a>' +
    '<custom-wrapper id="outer target"><p>Wrapped paragraph.</p></custom-wrapper>';
  const chapters = [{ id: "one", title: "First", content, wordCount: 0 }];
  const metadata = { title: "Fragments", author: "Writer" };
  const epub = await openEpubArchive(await createEpubBlob(chapters, metadata));
  const xhtml = parseXml(new TextDecoder().decode(await epub.read("OEBPS/chapter_1.xhtml")), "fragment targets");
  const reader = new JSDOM(createReaderModeHTML(chapters, metadata)).window.document;
  const outputs = [xhtml, reader];

  for (const output of outputs) {
    const prose = output.querySelector("article") ?? output.querySelector("body");
    assert.ok(prose);
    const links = Array.from(prose.querySelectorAll("a[href^='#']"));
    assert.equal(links.length, 4);
    for (const link of links) {
      const targetId = decodeURIComponent(link.getAttribute("href")!.slice(1));
      assert.ok(output.getElementById(targetId), `${targetId} should resolve in the exported document`);
    }
    const ids = Array.from(prose.querySelectorAll("[id]"), (element) => element.getAttribute("id")!);
    assert.equal(ids.length, 4);
    assert.ok(ids.every((id) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(id)), `IDs should be safe: ${ids.join(", ")}`);
    assert.equal(prose.querySelector("a[name]"), null);
  }
  assert.equal(xhtml.querySelector("div[id^='chapter-1-target-']")?.textContent, "Section target.");
  assert.equal(xhtml.querySelector("a[id^='chapter-1-target-']")?.textContent, "Legacy target.");
  assert.equal(xhtml.querySelector("span[id^='chapter-1-target-']")?.textContent, "");
  assert.equal(xhtml.querySelector("span[id^='chapter-1-target-'] + p")?.textContent, "Wrapped paragraph.");
});

test("EPUB and Reader link bundled chapters by requested or effective URL and keep query distinctions", async () => {
  const chapters = [
    {
      id: "one", title: "First", wordCount: 2,
      sourceUrl: "https://stories.example/story/chapter-1?edition=paper",
      content: '<p><a id="ref" href="https://stories.example/redirect/chapter-2?edition=paper#note">Footnote</a> ' +
        '<a href="https://stories.example/final/chapter-2?edition=paper">Second chapter</a> ' +
        '<a href="https://stories.example/final/chapter-2?edition=ebook#note">Different edition</a> ' +
        '<a href="https://stories.example/story/chapter-3?edition=paper#note">Chapter not included</a></p>',
    },
    {
      id: "two", title: "Second", wordCount: 2,
      sourceUrl: "https://stories.example/final/chapter-2?edition=paper",
      requestedUrl: "https://stories.example/redirect/chapter-2?edition=paper",
      content: '<p><a id="note" href="https://stories.example/story/chapter-1?edition=paper#ref">Backlink</a> ' +
        '<a href="https://stories.example/redirect/chapter-2?edition=paper#note">Same chapter alias</a></p>',
    },
  ] satisfies Chapter[];
  const metadata = { title: "Bundled links", author: "Writer" };
  const archive = await openEpubArchive(await createEpubBlob(chapters, metadata));
  const first = parseXml(new TextDecoder().decode(await archive.read("OEBPS/chapter_1.xhtml")), "first link chapter");
  const second = parseXml(new TextDecoder().decode(await archive.read("OEBPS/chapter_2.xhtml")), "second link chapter");
  const firstLinks = Array.from(first.getElementsByTagNameNS(XHTML_NS, "a"));
  const secondLinks = Array.from(second.getElementsByTagNameNS(XHTML_NS, "a"));

  assert.equal(firstLinks.find((link) => link.textContent === "Footnote")?.getAttribute("href"), "chapter_2.xhtml#chapter-2-note");
  assert.equal(firstLinks.find((link) => link.textContent === "Second chapter")?.getAttribute("href"), "chapter_2.xhtml");
  assert.equal(firstLinks.find((link) => link.textContent === "Different edition")?.getAttribute("href"), "https://stories.example/final/chapter-2?edition=ebook#note");
  assert.equal(firstLinks.find((link) => link.textContent === "Chapter not included")?.getAttribute("href"), "https://stories.example/story/chapter-3?edition=paper#note");
  assert.equal(secondLinks.find((link) => link.textContent === "Backlink")?.getAttribute("href"), "chapter_1.xhtml#chapter-1-ref");
  assert.equal(secondLinks.find((link) => link.textContent === "Same chapter alias")?.getAttribute("href"), "#chapter-2-note");

  async function readBundledLink(sourcePath: string, href: string, description: string): Promise<Document> {
    const targetUrl = new URL(href, `https://epub.invalid/OEBPS/${sourcePath}`);
    assert.equal(targetUrl.origin, "https://epub.invalid");
    const targetPath = `OEBPS/${targetUrl.pathname.split("/").at(-1)}`;
    const document = parseXml(new TextDecoder().decode(await archive.read(targetPath)), description);
    if (targetUrl.hash) assert.ok(document.getElementById(decodeURIComponent(targetUrl.hash.slice(1))));
    return document;
  }
  const offlineNote = await readBundledLink("chapter_1.xhtml", firstLinks[0].getAttribute("href")!, "offline note target");
  assert.equal(offlineNote.querySelector("h1")?.textContent, "Second");
  const offlineChapter = await readBundledLink("chapter_1.xhtml", firstLinks[1].getAttribute("href")!, "offline chapter target");
  assert.equal(offlineChapter.querySelector("h1")?.textContent, "Second");
  const offlineBacklink = await readBundledLink("chapter_2.xhtml", secondLinks[0].getAttribute("href")!, "offline backlink target");
  assert.equal(offlineBacklink.querySelector("h1")?.textContent, "First");

  const reader = new JSDOM(createReaderModeHTML(chapters, metadata)).window.document;
  assert.equal(reader.querySelector("article a")?.getAttribute("href"), "#chapter-2-note");
  assert.equal(reader.querySelector("article a[href='#chapter-2']")?.textContent, "Second chapter");
  assert.equal(reader.querySelector("article a[href='#chapter-1-ref']")?.textContent, "Backlink");
  assert.equal(reader.querySelector("#chapter-2 a[href='#chapter-2-note']")?.textContent, "Same chapter alias");
  assert.ok(reader.getElementById("chapter-2-note"));
  assert.ok(reader.getElementById("chapter-1-ref"));
  assert.equal(reader.querySelector("article a[href='https://stories.example/final/chapter-2?edition=ebook#note']")?.textContent, "Different edition");

  const ambiguousSource = "https://stories.example/shared/chapter?edition=paper";
  const ambiguousChapters = [
    {
      id: "source", title: "Source", wordCount: 1,
      sourceUrl: "https://stories.example/source?edition=paper",
      content: `<p><a href="${ambiguousSource}">Ambiguous destination</a></p>`,
    },
    { id: "candidate-one", title: "Candidate one", wordCount: 1, sourceUrl: ambiguousSource, content: "<p>One.</p>" },
    { id: "candidate-two", title: "Candidate two", wordCount: 1, sourceUrl: ambiguousSource, content: "<p>Two.</p>" },
  ];
  const ambiguousArchive = await openEpubArchive(await createEpubBlob(ambiguousChapters, metadata));
  const ambiguousXhtml = parseXml(
    new TextDecoder().decode(await ambiguousArchive.read("OEBPS/chapter_1.xhtml")),
    "ambiguous chapter link",
  );
  assert.equal(
    ambiguousXhtml.querySelector("a")?.getAttribute("href"),
    ambiguousSource,
    "ambiguous source identities stay external",
  );
  const ambiguousReader = new JSDOM(createReaderModeHTML(ambiguousChapters, metadata)).window.document;
  assert.equal(ambiguousReader.querySelector("article a")?.getAttribute("href"), ambiguousSource);
});

test("EPUB and Reader retain the same visible prose through the supported inline cascade", async () => {
  const content = [
    '<p>Ordinary prose.</p>',
    '<p style="display: none; display: block">Later display.</p>',
    '<p style="display: none!important; display: block">Suppressed display.</p>',
    '<p style="opacity: 0 !important; opacity: 50% !/**/important">Later priority.</p>',
    '<p style="opacity: 1; opacity: -0%">Suppressed opacity.</p>',
    '<p style="content-visibility: hidden; content-visibility: auto">Later content.</p>',
    '<div style="content-visibility: hidden"><p style="visibility:visible">Suppressed subtree.</p></div>',
    '<p style="display:none; display: invalid">Suppressed invalid.</p>',
    '<p style="--note: &quot;a;display:none&quot;; color:blue">Quoted value.</p>',
    '<div style="visibility:hidden">Suppressed parent.<div>Suppressed nested.',
    '<p style="visibility:visible!important; visibility: hidden">Restored descendant.',
    '<span style="visibility:collapse">Suppressed child.</span></p></div></div>',
    '<div style="visibility:hidden"><section style="visibility:visible">Two</section><section style="visibility:initial">blocks.</section></div>',
    '<div hidden><p style="visibility:visible">Suppressed attribute.</p></div>',
  ].join("");
  const chapters = [{ id: "one", title: "First", content, wordCount: 14 }];
  const metadata = { title: "Visible story", author: "Writer" };
  const archive = await openEpubArchive(await createEpubBlob(chapters, metadata));
  const epub = parseXml(new TextDecoder().decode(await archive.read("OEBPS/chapter_1.xhtml")), "visibility chapter");
  const reader = new DOMParser().parseFromString(createReaderModeHTML(chapters, metadata), "text/html");
  const expected = ["Ordinary prose.", "Later display.", "Later priority.", "Later content.", "Quoted value.", "Restored descendant."];
  for (const prose of [epub.querySelector("body"), reader.querySelector("article")]) {
    assert.ok(prose);
    assert.deepEqual(Array.from(prose.querySelectorAll("p"), (paragraph) => paragraph.textContent), expected);
    assert.deepEqual(Array.from(prose.querySelectorAll("div > div"), (block) => block.textContent).slice(-2), ["Two", "blocks."]);
    assert.doesNotMatch(prose.textContent ?? "", /Suppressed/);
    assert.equal(prose.querySelector("[style]"), null);
  }
  assert.equal(countChapterWords(content), 14);
  assert.equal(await countChapterWordsAsync(content), 14);

  const inputArchive = await JSZip.loadAsync(await (await createEpubBlob(chapters, metadata)).arrayBuffer());
  const inputDocument = await inputArchive.file("OEBPS/chapter_1.xhtml")!.async("string");
  const xhtmlContent = content.replace(/(<[^>]+)\shidden(?=[\s>])/g, '$1 hidden="hidden"');
  inputArchive.file("OEBPS/chapter_1.xhtml", inputDocument.replace(
    /<body>[\s\S]*?<\/body>/,
    `<body><h1>First</h1>${xhtmlContent}<p aria-hidden="true">Inspector aria exclusion.</p>` +
      '<p style="mso-hide: all">Inspector legacy exclusion.</p></body>',
  ));
  const rawXhtml = await inputArchive.file("OEBPS/chapter_1.xhtml")!.async("string");
  const rawDocument = new dom.window.DOMParser().parseFromString(rawXhtml, "application/xml");
  assert.equal(rawDocument.getElementsByTagName("parsererror").length, 0, rawDocument.getElementsByTagName("parsererror")[0]?.textContent ?? "");
  const inspectorArchive = await openEpubArchive(await inputArchive.generateAsync({ type: "blob" }));
  const inspection = await inspectEpubContent(inspectorArchive, await parseEpubPackage(inspectorArchive));
  assert.equal(inspection.words, 15, `the inspector counts visible XHTML prose and the chapter heading: ${JSON.stringify(inspection)}`);
  const estimate = calculateReading({ words: inspection.words!, readingWpm: 200, dailyMinutes: 30 });
  assert.equal(formatDuration(estimate.readingMinutes), "about 5 seconds");
});

test("binder export filenames preserve Unicode and bound portable names for both extensions", () => {
  for (const suffix of [".epub", "_reader.html"] as const) {
    assert.equal(binderExportFilename("夜明け / Café: 이야́기", suffix), "夜明け - Café- 이야́기" + suffix);
    assert.equal(binderExportFilename("", suffix), "Untitled" + suffix);
    assert.equal(binderExportFilename(" .. / .* ", suffix), "Untitled" + suffix);
    assert.equal(binderExportFilename("COM¹.notes", suffix), "_COM¹.notes" + suffix);
    assert.notEqual(binderExportFilename("星", suffix), binderExportFilename("月", suffix));
    const long = binderExportFilename("𠮷".repeat(300), suffix);
    assert.match(long.slice(0, -suffix.length), /^𠮷+$/u);
    assert.ok(new TextEncoder().encode(long).byteLength <= 200);
    assert.ok(long.endsWith(suffix));
  }
});

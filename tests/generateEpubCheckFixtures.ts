import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { JSDOM } from "jsdom";
import { createEpubBlob } from "../client/src/lib/exporters/epub";
import { inspectSafeRasterHeader } from "../client/src/lib/epubContent";
import { plainTextToChapterContent, type BookMetadata, type Chapter } from "../client/src/lib/chapter";
import { openEpubArchive } from "../client/src/lib/epubArchive";
import { parseEpubPackage } from "../client/src/lib/epubPackage";
import { repackageEpubMetadata } from "../client/src/lib/epubMetadataArchive";
import { createEpub3InspectorFixture } from "./fixtures/epubInspectorFixtures";
import { changeCover, editTitle, legacyCoverBook } from "./fixtures/exportedEpubWorkflows";

const outputDirectory = process.argv[2];
if (!outputDirectory) throw new Error("Pass an output directory for the synthetic EPUBs.");
await mkdir(outputDirectory, { recursive: true });
const dom = new JSDOM("");
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, XMLSerializer: dom.window.XMLSerializer, Node: dom.window.Node });

function parseXhtml(bytes: Uint8Array, label: string): Document {
  const document = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "application/xhtml+xml");
  assert.equal(document.getElementsByTagName("parsererror").length, 0, label + " must be well-formed XHTML.");
  return document;
}

function chapterLink(document: Document, label: string): Element {
  const link = Array.from(document.getElementsByTagNameNS("http://www.w3.org/1999/xhtml", "a"))
    .find((candidate) => candidate.textContent?.trim() === label);
  assert.ok(link, "Expected chapter link " + label + ".");
  return link;
}

function assertFragmentResolves(document: Document, href: string, context: string): void {
  const fragment = href.slice(href.indexOf("#") + 1);
  assert.ok(fragment, context + " must include a fragment.");
  assert.ok(document.getElementById(decodeURIComponent(fragment)), context + " must resolve to an exported target.");
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function assertBundledChapterLinks(book: Blob): Promise<void> {
  const archive = await openEpubArchive(book);
  const publication = await parseEpubPackage(archive);
  assert.deepEqual(publication.warnings, [], "The synthetic binder package should have no unresolved navigation entries.");
  assert.deepEqual(publication.spine.map(({ path }) => path), ["OEBPS/chapter_1.xhtml", "OEBPS/chapter_2.xhtml"]);
  assert.deepEqual(publication.navigation.items.map(({ label, path }) => [label, path]), [
    ["Café & friends", "OEBPS/chapter_1.xhtml"],
    ["The final chapter — 東京", "OEBPS/chapter_2.xhtml"],
  ]);

  const first = parseXhtml(await archive.read("OEBPS/chapter_1.xhtml"), "The first release chapter");
  const second = parseXhtml(await archive.read("OEBPS/chapter_2.xhtml"), "The second release chapter");
  assert.equal(first.querySelector("h1")?.textContent, "Café & friends");
  assert.equal(second.querySelector("h1")?.textContent, "The final chapter — 東京");

  const footnote = chapterLink(first, "[1]").getAttribute("href");
  assert.ok(footnote?.startsWith("#chapter-1-target-"), "The Unicode and leading-digit footnote ID should be safely scoped.");
  assertFragmentResolves(first, footnote, "The in-chapter footnote");

  const legacyBacklink = chapterLink(first, "Back to text").getAttribute("href");
  assert.ok(legacyBacklink?.startsWith("#chapter-1-target-"), "The legacy named anchor should become a scoped output ID.");
  assertFragmentResolves(first, legacyBacklink, "The in-chapter backlink");

  const forwardNote = chapterLink(first, "Next chapter note").getAttribute("href");
  assert.ok(forwardNote?.startsWith("chapter_2.xhtml#chapter-2-target-"), "A bundled forward note should target the second chapter.");
  assertFragmentResolves(second, forwardNote.slice("chapter_2.xhtml".length), "The forward cross-chapter note");

  assert.equal(chapterLink(first, "Next chapter").getAttribute("href"), "chapter_2.xhtml");

  const backlink = chapterLink(second, "Return to first footnote").getAttribute("href");
  assert.ok(backlink?.startsWith("chapter_1.xhtml#chapter-1-target-"), "A bundled backlink should target the first chapter.");
  assertFragmentResolves(first, backlink.slice("chapter_1.xhtml".length), "The cross-chapter backlink");
}

async function assertRepeatedEditIntegrity(
  source: Blob,
  intermediate: Blob,
  result: Blob,
  title: string,
  coverBytes: Uint8Array,
): Promise<void> {
  const sourceArchive = await openEpubArchive(source);
  const intermediateArchive = await openEpubArchive(intermediate);
  const resultArchive = await openEpubArchive(result);
  const sourcePublication = await parseEpubPackage(sourceArchive);
  const intermediatePublication = await parseEpubPackage(intermediateArchive);
  const resultPublication = await parseEpubPackage(resultArchive);

  assert.equal(resultPublication.metadata.titles[0], title, "The final metadata edit should be present.");
  assert.deepEqual(resultPublication.spine.map(({ path }) => path), sourcePublication.spine.map(({ path }) => path));
  assert.deepEqual(resultPublication.navigation, sourcePublication.navigation, "Repeated edits should preserve package navigation.");
  const sourceCoverPath = sourcePublication.cover?.path;
  const intermediateCoverPath = intermediatePublication.cover?.path;
  const resultCoverPath = resultPublication.cover?.path;
  assert.ok(sourceCoverPath, "The source release EPUB should have a cover resource.");
  assert.ok(intermediateCoverPath, "The intermediate cover edit should be present.");
  assert.ok(resultCoverPath, "The final repeated-edit EPUB should have a cover resource.");
  assert.equal(resultPublication.cover?.mediaType, "image/jpeg", "The last cover edit should be effective.");
  assert.deepEqual(await resultArchive.read(resultCoverPath), coverBytes, "The final cover bytes should match the last requested image.");

  const mutablePaths = new Set([
    sourcePublication.packagePath,
    intermediatePublication.packagePath,
    resultPublication.packagePath,
    sourceCoverPath,
    intermediateCoverPath,
    resultCoverPath,
  ]);
  const sourceUnrelatedPaths = sourceArchive.paths.filter((path) => !mutablePaths.has(path)).sort();
  const resultUnrelatedPaths = resultArchive.paths.filter((path) => !mutablePaths.has(path)).sort();
  assert.deepEqual(resultUnrelatedPaths, sourceUnrelatedPaths, "Repeated edits should preserve every unrelated archive entry.");
  for (const path of sourceUnrelatedPaths) {
    assert.equal(
      digest(await resultArchive.read(path)),
      digest(await sourceArchive.read(path)),
      "Repeated edits should preserve the original bytes for " + path + ".",
    );
  }
}

try {
  const source = await JSZip.loadAsync(await createEpub3InspectorFixture());
  const png = await source.file("OPS/Images/cover.png")!.async("uint8array");
  const jpeg = new Uint8Array(await readFile(fileURLToPath(new URL("../client/public/opengraph.jpg", import.meta.url))));
  const jpegSize = inspectSafeRasterHeader(jpeg);
  const pixel = Buffer.from(png).toString("base64");
  const meta: BookMetadata = { title: "A <Synthetic> & Unicode Book", author: "Example & 著者" };
  const firstChapterUrl = "https://archiveofourown.org/works/77/chapters/1?view_full_work=true";
  const secondChapterUrl = "https://archiveofourown.org/works/77/chapters/2?view_full_work=true";
  const unicodeFootnoteId = "1.note-日本";
  const unicodeChapterNoteId = "2.note-日本";
  const legacyBacklinkName = "1-return-日本";
  const chapters: Chapter[] = [
    { id: "one", title: "Café & friends", sourceUrl: firstChapterUrl,
      content: '<p>First chapter: <em>日本語</em> and &amp; text &nbsp;.<br>' +
        '<a id="footnote-reference" href="#' + unicodeFootnoteId + '">[1]</a> ' +
        '<a href="' + secondChapterUrl + '#' + unicodeChapterNoteId + '">Next chapter note</a> ' +
        '<a href="' + secondChapterUrl + '">Next chapter</a> <a href="/index">Index</a></p>' +
        '<aside id="' + unicodeFootnoteId + '"><p>Footnote text. <a href="#' + legacyBacklinkName + '">Back to text</a></p></aside>' +
        '<a name="' + legacyBacklinkName + '">Return to footnote reference.</a>' +
        '<div style="visibility:hidden">Suppressed <section style="visibility:visible">Restored prose.</section></div>' +
        '<p><img src="data:image/png;base64,' + pixel + '" alt="Embedded illustration"></p>', wordCount: 8 },
    { id: "two", title: "The final chapter — 東京", sourceUrl: secondChapterUrl,
      content: '<h2 id="' + unicodeChapterNoteId + '">Second chapter note.</h2>' +
        '<p><a href="' + firstChapterUrl + '#' + unicodeFootnoteId + '">Return to first footnote</a></p>' +
        '<p>Second chapter with a <strong>bold ending</strong>.</p>', wordCount: 7 },
  ];
  const without = await createEpubBlob(chapters, meta, { font: "sans", spacing: "1.8", dropCaps: true });
  await assertBundledChapterLinks(without);
  const generatedWithPng = await createEpubBlob(chapters.slice(1), { ...meta, cover: png.slice().buffer as ArrayBuffer });
  const generatedWithJpeg = await createEpubBlob(chapters.slice(1), { ...meta, cover: jpeg.slice().buffer as ArrayBuffer });
  const binderWithJpeg = await changeCover(without, jpeg, "image/jpeg", jpegSize.width, jpegSize.height);
  const covered3 = await changeCover(without, png, "image/png", 80, 120);
  const legacy = await legacyCoverBook(png);
  const edited3 = await editTitle(binderWithJpeg, "Edited EPUB 3");
  const metadataThenCover = await changeCover(edited3, png, "image/png", 80, 120);
  const repeatedMetadata = await editTitle(metadataThenCover, "Repeatedly edited EPUB 3");
  const repeatedCover = await changeCover(repeatedMetadata, jpeg, "image/jpeg", jpegSize.width, jpegSize.height);
  await assertRepeatedEditIntegrity(binderWithJpeg, metadataThenCover, repeatedCover, "Repeatedly edited EPUB 3", jpeg);
  const noCoverArchive = await openEpubArchive(without);
  const packagePath = "OEBPS/content.opf";
  const opf = new TextDecoder().decode(await noCoverArchive.read(packagePath));
  const annotatedOpf = opf.replace(/(<meta property="dcterms:modified">)([^<]+)/, "$1<!--Release fixture-->$2<?fixture preserve?>");
  if (opf === annotatedOpf) throw new Error("Binder package did not include a timestamp to annotate.");
  const annotated = await repackageEpubMetadata(without, packagePath, new TextEncoder().encode(annotatedOpf));
  const fixtures: Record<string, Blob> = {
    "generated-no-cover-multichapter-unicode": without,
    "generated-jpeg-cover": generatedWithJpeg,
    "generated-png-cover": generatedWithPng,
    "generated-plain-text": await createEpubBlob([{
      id: "plain", title: "Plain text", wordCount: 8,
      content: plainTextToChapterContent("First <literal> & line.\r\nContinued line.\r\rSecond [bracketed] paragraph.", { preserveLineBreaks: true }),
    }], meta),
    "epub2-original": legacy,
    "epub2-metadata-edited": await editTitle(legacy, "Edited EPUB 2"),
    "epub2-cover-replaced": await changeCover(legacy, jpeg, "image/jpeg", jpegSize.width, jpegSize.height),
    "epub3-metadata-edited": edited3,
    "epub3-annotated-timestamp-metadata-edited": await editTitle(annotated.blob, "Edited annotated EPUB 3"),
    "epub3-cover-replaced": covered3,
    "epub3-metadata-then-cover": metadataThenCover,
    "epub3-cover-then-metadata": await editTitle(covered3, "Edited EPUB 3"),
    "epub3-repeated-metadata-cover-metadata-cover": repeatedCover,
  };
  for (const [name, book] of Object.entries(fixtures)) {
    await writeFile(path.join(outputDirectory, name + ".epub"), new Uint8Array(await book.arrayBuffer()), { flag: "wx" });
  }
  console.log("Generated " + Object.keys(fixtures).length + " synthetic EPUBCheck fixtures.");
} finally {
  dom.window.close();
}

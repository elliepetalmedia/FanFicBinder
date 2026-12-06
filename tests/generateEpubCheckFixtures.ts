import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { JSDOM } from "jsdom";
import { createEpubBlob } from "../client/src/lib/exporters/epub";
import { inspectSafeRasterHeader } from "../client/src/lib/epubContent";
import { plainTextToChapterContent, type BookMetadata, type Chapter } from "../client/src/lib/chapter";
import { openEpubArchive } from "../client/src/lib/epubArchive";
import { repackageEpubMetadata } from "../client/src/lib/epubMetadataArchive";
import { createEpub3InspectorFixture } from "./fixtures/epubInspectorFixtures";
import { changeCover, editTitle, legacyCoverBook } from "./fixtures/exportedEpubWorkflows";

const outputDirectory = process.argv[2];
if (!outputDirectory) throw new Error("Pass an output directory for the synthetic EPUBs.");
await mkdir(outputDirectory, { recursive: true });
const dom = new JSDOM("");
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, XMLSerializer: dom.window.XMLSerializer, Node: dom.window.Node });

try {
  const source = await JSZip.loadAsync(await createEpub3InspectorFixture());
  const png = await source.file("OPS/Images/cover.png")!.async("uint8array");
  const jpeg = new Uint8Array(await readFile(fileURLToPath(new URL("../client/public/opengraph.jpg", import.meta.url))));
  const jpegSize = inspectSafeRasterHeader(jpeg);
  const pixel = Buffer.from(png).toString("base64");
  const meta: BookMetadata = { title: "A <Synthetic> & Unicode Book", author: "Example & 著者" };
  const chapters: Chapter[] = [
    { id: "one", title: "Café & friends", sourceUrl: "https://example.invalid/fiction/chapter-one",
      content: '<p>First chapter: <em>日本語</em> and &amp; text &nbsp;.<br><a href="/index">Index</a></p>' +
        '<div style="visibility:hidden">Suppressed <section style="visibility:visible">Restored prose.</section></div>' +
        '<p><img src="data:image/png;base64,' + pixel + '" alt="Embedded illustration"></p>', wordCount: 8 },
    { id: "two", title: "Café & friends", content: "<p>Second chapter with a <strong>bold ending</strong>.</p>", wordCount: 7 },
  ];
  const without = await createEpubBlob(chapters, meta, { font: "sans", spacing: "1.8", dropCaps: true });
  const withPng = await createEpubBlob(chapters.slice(1), { ...meta, cover: png.slice().buffer as ArrayBuffer });
  const withJpeg = await createEpubBlob(chapters.slice(1), { ...meta, cover: jpeg.slice().buffer as ArrayBuffer });
  const legacy = await legacyCoverBook(png);
  const edited3 = await editTitle(withJpeg, "Edited EPUB 3");
  const noCoverArchive = await openEpubArchive(without);
  const packagePath = "OEBPS/content.opf";
  const opf = new TextDecoder().decode(await noCoverArchive.read(packagePath));
  const annotatedOpf = opf.replace(/(<meta property="dcterms:modified">)([^<]+)/, "$1<!--Release fixture-->$2<?fixture preserve?>");
  if (opf === annotatedOpf) throw new Error("Binder package did not include a timestamp to annotate.");
  const annotated = await repackageEpubMetadata(without, packagePath, new TextEncoder().encode(annotatedOpf));
  const covered3 = await changeCover(withJpeg, png, "image/png", 80, 120);
  const fixtures: Record<string, Blob> = {
    "generated-no-cover-multichapter-unicode": without,
    "generated-jpeg-cover": withJpeg,
    "generated-png-cover": withPng,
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
    "epub3-metadata-then-cover": await changeCover(edited3, png, "image/png", 80, 120),
    "epub3-cover-then-metadata": await editTitle(covered3, "Edited EPUB 3"),
  };
  for (const [name, book] of Object.entries(fixtures)) {
    await writeFile(path.join(outputDirectory, name + ".epub"), new Uint8Array(await book.arrayBuffer()), { flag: "wx" });
  }
  console.log("Generated " + Object.keys(fixtures).length + " synthetic EPUBCheck fixtures.");
} finally {
  dom.window.close();
}

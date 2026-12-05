import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { JSDOM } from "jsdom";
import { createEpubBlob } from "../client/src/lib/exporters/epub";
import { generateCustomCSS } from "../client/src/lib/exporters/options";

const dom = new JSDOM("", { contentType: "text/html" });
Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: dom.window.DOMParser });
Object.defineProperty(globalThis, "XMLSerializer", { configurable: true, value: dom.window.XMLSerializer });

test("font settings describe the generic families and optional named font that EPUB CSS requests", () => {
  const serif = generateCustomCSS({ font: "serif" });
  const sans = generateCustomCSS({ font: "sans" });
  const openDyslexic = generateCustomCSS({ font: "dyslexic" });
  const fallback = generateCustomCSS({ font: "unknown" });
  assert.match(serif, /font-family:\s*serif;/);
  assert.match(sans, /font-family:\s*sans-serif;/);
  assert.match(openDyslexic, /font-family:\s*OpenDyslexic, sans-serif;/);
  assert.match(fallback, /font-family:\s*serif;/);
  for (const css of [serif, sans, openDyslexic, fallback]) {
    assert.doesNotMatch(css, /!important|@font-face/i);
  }
});

test("EPUB drop caps target only the opening top-level paragraph in each chapter", async () => {
  const blob = await createEpubBlob([
    {
      id: "opening-paragraph",
      title: "Opening paragraph",
      content: "<p>The chapter begins here.</p><blockquote><p>A nested quote.</p></blockquote><p>Another paragraph.</p>",
      wordCount: 9,
    },
    {
      id: "opening-quote",
      title: "Opening quote",
      content: "<blockquote><p>The chapter begins with a quote.</p></blockquote><p>A later paragraph.</p>",
      wordCount: 10,
    },
    {
      id: "no-paragraph",
      title: "No opening paragraph",
      content: "<h2>A chapter heading</h2><blockquote><p>Quoted text.</p></blockquote>",
      wordCount: 5,
    },
  ], { title: "Typography fixture", author: "Test author" }, { font: "dyslexic", dropCaps: true });
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.ok(Object.keys(archive.files).every((name) => !/\.(?:woff2?|ttf|otf)$/i.test(name)));
  const expectedOpeningTargets = [1, 0, 0];

  for (const [index, expectedTargetCount] of expectedOpeningTargets.entries()) {
    const file = archive.file(`OEBPS/chapter_${index + 1}.xhtml`);
    assert.ok(file, `missing chapter ${index + 1}`);
    const xhtml = await file.async("string");
    const document = new JSDOM(xhtml, { contentType: "application/xhtml+xml" }).window.document;
    const style = document.getElementsByTagNameNS("http://www.w3.org/1999/xhtml", "style")[0]?.textContent ?? "";

    assert.match(style, /font-family:\s*OpenDyslexic, sans-serif;/);
    assert.match(style, /body\s*>\s*h1\s*\+\s*p::first-letter/);
    assert.doesNotMatch(style, /p:first-of-type::first-letter/);
    assert.equal(document.querySelectorAll("body > h1 + p").length, expectedTargetCount);
  }

  const noDropCapBlob = await createEpubBlob([
    { id: "plain", title: "Plain", content: "<p>No dropped cap.</p>", wordCount: 3 },
  ], { title: "Typography fixture", author: "Test author" }, { dropCaps: false });
  const noDropCapArchive = await JSZip.loadAsync(await noDropCapBlob.arrayBuffer());
  const noDropCapXhtml = await noDropCapArchive.file("OEBPS/chapter_1.xhtml")!.async("string");
  const noDropCapDocument = new JSDOM(noDropCapXhtml, { contentType: "application/xhtml+xml" }).window.document;
  const noDropCapStyle = noDropCapDocument.getElementsByTagNameNS("http://www.w3.org/1999/xhtml", "style")[0]?.textContent ?? "";
  assert.doesNotMatch(noDropCapStyle, /::first-letter/);
});

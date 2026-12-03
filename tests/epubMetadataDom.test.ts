import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import {
  applyEpubMetadataChanges, assertUneditedEpubMetadataPreserved, EpubMetadataError, readEpubEditableMetadata,
  type EpubMetadataPatch,
} from "../client/src/lib/epubMetadata";
import { parseSafeEpubXml } from "../client/src/lib/epubPackage";

// Use the repository's development DOM provider or the pinned local toolkit copy.
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.FANFICBINDER_TEST_JSDOM || "jsdom");
const { window } = new JSDOM();
Object.assign(globalThis, { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer });
after(() => window.close());

const OPF = "http://www.idpf.org/2007/opf";
const DC = "http://purl.org/dc/elements/1.1/";
const parse = (xml: string) => parseSafeEpubXml(new TextEncoder().encode(xml));
const fixture = (metadata: string, version = "3.0") => parse(`<?xml version="1.0"?>
  <!-- Preserve this package comment -->
  <pkg:package xmlns:pkg="${OPF}" xmlns:custom="urn:example:fixture" version="${version}" unique-identifier="uid">
    <pkg:metadata>
      <dc:identifier xmlns:dc="${DC}" id="uid">urn:uuid:928a2a78-cf4a-410b-9db5-7f09ea5bd911</dc:identifier>
      ${metadata}
      <dc:language xmlns:dc="${DC}">en</dc:language>
      <dc:language xmlns:dc="${DC}">fr</dc:language>
      <dc:rights xmlns:dc="${DC}">Fixture licence</dc:rights>
      <dc:source xmlns:dc="${DC}">urn:example:source</dc:source>
      <custom:metadata custom:flag="yes">Unknown value</custom:metadata>
      ${version === "3.0" ? '<pkg:meta property="dcterms:modified">2024-01-01T01:00:00Z</pkg:meta><pkg:meta property="schema:accessMode">textual</pkg:meta>' : ''}
    </pkg:metadata>
    <pkg:manifest><pkg:item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></pkg:manifest>
    <pkg:spine><pkg:itemref idref="chapter"/></pkg:spine>
  </pkg:package>`);

function mutate(document: Document, patch: EpubMetadataPatch) {
  const version = document.documentElement.getAttribute("version")!;
  const original = readEpubEditableMetadata(document, version);
  const mutation = applyEpubMetadataChanges(document, original, patch);
  assert.ok(mutation.xml);
  const edited = parse(mutation.xml);
  assertUneditedEpubMetadataPreserved(document, edited, version, mutation.changes.map(({ field }) => field));
  return { edited, xml: mutation.xml, original, mutation };
}

test("edits a refined main title and normal authors while preserving protected EPUB 3 metadata", () => {
  const originalDoc = fixture(`
    <dc:title xmlns:dc="${DC}" id="subtitle">Volume One</dc:title>
    <dc:title xmlns:dc="${DC}" id="main">Old Title</dc:title>
    <pkg:meta refines="#subtitle" property="title-type">subtitle</pkg:meta>
    <pkg:meta refines="#main" property="title-type">main</pkg:meta>
    <dc:creator xmlns:dc="${DC}" id="author">Alex Example</dc:creator>
    <pkg:meta refines="#author" property="role" scheme="marc:relators">aut</pkg:meta>
    <dc:creator xmlns:dc="${DC}" id="editor">Editor Name</dc:creator>
    <pkg:meta refines="#editor" property="role" scheme="marc:relators">edt</pkg:meta>
    <dc:creator xmlns:dc="${DC}">Second Author</dc:creator>
    <dc:description xmlns:dc="${DC}"><b xmlns="http://www.w3.org/1999/xhtml">Rich description</b></dc:description>
    <dc:date xmlns:dc="${DC}">1998</dc:date>`);
  const { edited, xml, original } = mutate(originalDoc, {
    title: "新しい & title", authors: ["Zoë Example", "Second Author"], publisher: "New Publisher", language: "zh-Hant",
  });
  assert.deepEqual(original.authors, ["Alex Example", "Second Author"]);
  assert.equal(original.descriptionHasMarkup, true);
  assert.equal(edited.querySelector('[id="main"]')?.textContent, "新しい & title");
  assert.equal(edited.querySelector('[id="subtitle"]')?.textContent, "Volume One");
  assert.equal(edited.querySelector('[id="editor"]')?.textContent, "Editor Name");
  assert.equal(edited.querySelector('[id="author"]')?.textContent, "Zoë Example");
  assert.deepEqual(Array.from(edited.getElementsByTagNameNS(DC, "language"), (node) => node.textContent), ["zh-Hant", "fr"]);
  assert.match(xml, /New Publisher/);
  assert.match(xml, /Rich description<\/b>/);
  assert.match(xml, /Preserve this package comment/);
  assert.match(xml, /property="dcterms:modified">\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z</);
  assert.doesNotMatch(xml, /2024-01-01T01:00:00Z/);
  assert.equal(edited.getElementsByTagNameNS(DC, "date")[0]?.textContent, "1998");
  assert.throws(() => {
    edited.getElementsByTagNameNS("urn:example:fixture", "metadata")[0].textContent = "Corrupted";
    assertUneditedEpubMetadataPreserved(originalDoc, edited, "3.0", ["title", "authors", "language", "publisher"]);
  }, EpubMetadataError);
});

test("omits no-op exports, escapes literal markup, and clears simple optional values", () => {
  const doc = fixture(`
    <dc:title xmlns:dc="${DC}">Book</dc:title>
    <dc:publisher xmlns:dc="${DC}">Old Publisher</dc:publisher>`);
  const original = readEpubEditableMetadata(doc, "3.0");
  assert.equal(applyEpubMetadataChanges(doc, original, { title: " Book " }).xml, undefined);
  assert.throws(() => applyEpubMetadataChanges(doc, original, { title: "" }), /title is required/);
  assert.throws(() => applyEpubMetadataChanges(doc, original, { language: "" }), /language is required/);
  const { xml, edited, mutation } = mutate(doc, { publisher: "", description: '<img src="https://example.invalid/hidden.png"> & text' });
  assert.match(xml, /&lt;img/);
  assert.match(xml, /&amp; text/);
  assert.equal(edited.getElementsByTagName("img").length, 0);
  assert.equal(edited.getElementsByTagNameNS(DC, "publisher").length, 0);
  assert.equal(mutation.changes.find((entry) => entry.field === "publisher")?.cleared, true);
});

test("leaves titles and creators with dependent sort values read-only", () => {
  const doc = fixture(`
    <dc:title xmlns:dc="${DC}" id="t">Old Title</dc:title>
    <pkg:meta refines="#t" property="file-as">Title, Old</pkg:meta>
    <dc:creator xmlns:dc="${DC}">Old Author</dc:creator>
    <pkg:meta name="calibre:author_sort" content="Author, Old"/>`);
  const original = readEpubEditableMetadata(doc, "3.0");
  assert.equal(original.editable.title, false);
  assert.equal(original.editable.authors, false);
  assert.throws(() => applyEpubMetadataChanges(doc, original, { title: "Changed title" }), EpubMetadataError);
  assert.throws(() => applyEpubMetadataChanges(doc, original, { authors: ["Changed author"] }), EpubMetadataError);
});

test("refuses to remove optional metadata with existing identifiers", () => {
  const doc = fixture(`
    <dc:title xmlns:dc="${DC}">Book</dc:title>
    <dc:publisher xmlns:dc="${DC}" id="publisher">Publisher</dc:publisher>
    <pkg:meta refines="#publisher" property="alternate-script" xml:lang="ja">出版社</pkg:meta>`);
  const original = readEpubEditableMetadata(doc, "3.0");
  assert.throws(() => applyEpubMetadataChanges(doc, original, { publisher: "" }), EpubMetadataError);
});

test("keeps standard and Calibre series aligned and preserves unrelated collections", () => {
  const doc = fixture(`
    <dc:title xmlns:dc="${DC}">Book</dc:title>
    <pkg:meta id="series" property="belongs-to-collection">A Series</pkg:meta>
    <pkg:meta refines="#series" property="collection-type">series</pkg:meta>
    <pkg:meta refines="#series" property="group-position">2.5</pkg:meta>
    <pkg:meta id="collection" property="belongs-to-collection">Elsewhere</pkg:meta>
    <pkg:meta refines="#collection" property="collection-type">set</pkg:meta>
    <pkg:meta name="calibre:series" content="A Series"/>
    <pkg:meta name="calibre:series_index" content="2.5"/>`);
  const { edited, xml } = mutate(doc, { seriesName: "Another Series", seriesPosition: "3.5" });
  assert.equal(edited.querySelector('[id="series"]')?.textContent, "Another Series");
  assert.equal(edited.querySelector('[id="collection"]')?.textContent, "Elsewhere");
  assert.match(xml, /name="calibre:series_index" content="3.5"/);
  assert.match(xml, /property="group-position">3\.5</);
  const { mutation, xml: cleared } = mutate(doc, { seriesName: "" });
  assert.deepEqual(mutation.changes.map(({ field, cleared }) => [field, cleared]), [["seriesName", true], ["seriesPosition", true]]);
  assert.doesNotMatch(cleared, /calibre:series|refines="#series"/);
  const orphan = fixture(`<dc:title xmlns:dc="${DC}">Book</dc:title><pkg:meta name="calibre:series_index" content="2.5"/>`);
  assert.equal(readEpubEditableMetadata(orphan, "3.0").editable.seriesName, false);
});

test("preserves EPUB 2 role, date, and namespace semantics", () => {
  const doc = fixture(`
    <dc:title xmlns:dc="${DC}">Book</dc:title>
    <dc:creator xmlns:dc="${DC}" pkg:role="aut">First Writer</dc:creator>
    <dc:creator xmlns:dc="${DC}" pkg:role="trl">Translator</dc:creator>
    <dc:date xmlns:dc="${DC}" pkg:event="publication">2019-02</dc:date>
    <dc:subject xmlns:dc="${DC}">Original</dc:subject>`, "2.0");
  const { xml, edited } = mutate(doc, { authors: ["Another Writer"], publicationDate: "2024-02-29", seriesName: "A Series", seriesPosition: "2.5" });
  assert.deepEqual(Array.from(edited.getElementsByTagNameNS(DC, "creator"), (node) => node.getAttributeNS(OPF, "role")), ["aut", "trl"]);
  assert.match(xml, /pkg:event="publication">2024-02-29/);
  assert.match(xml, /name="calibre:series_index" content="2.5"/);
  assert.match(xml, /Original/);
  assert.doesNotMatch(xml, /dcterms:modified|belongs-to-collection/);
});

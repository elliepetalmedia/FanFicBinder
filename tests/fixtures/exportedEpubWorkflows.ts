import assert from "node:assert/strict";
import JSZip from "jszip";
import { openEpubArchive } from "../../client/src/lib/epubArchive";
import { discoverEpubCover, planEpubCoverMutation, verifyEpubCoverMutation } from "../../client/src/lib/epubCover";
import { parseEditableEpubXml } from "../../client/src/lib/epubEditablePackage";
import { applyEpubMetadataChanges, assertUneditedEpubMetadataPreserved, readEpubEditableMetadata } from "../../client/src/lib/epubMetadata";
import { repackageEpubMetadata, repackageEpubWithResources } from "../../client/src/lib/epubMetadataArchive";
import { parseEpubPackage } from "../../client/src/lib/epubPackage";

export async function editTitle(source: Blob, title: string): Promise<Blob> {
  const reader = await openEpubArchive(source);
  const book = await parseEpubPackage(reader);
  const doc = parseEditableEpubXml(await reader.read(book.packagePath));
  const { xml, changes } = applyEpubMetadataChanges(doc, readEpubEditableMetadata(doc, book.version), { title });
  assert.ok(xml);
  const result = await repackageEpubMetadata(source, book.packagePath, new TextEncoder().encode(xml));
  assertUneditedEpubMetadataPreserved(doc, parseEditableEpubXml(result.packageBytes), book.version, changes.map(({ field }) => field));
  return result.blob;
}

export async function changeCover(source: Blob, bytes: Uint8Array, mediaType: "image/jpeg" | "image/png", width: number, height: number): Promise<Blob> {
  const reader = await openEpubArchive(source);
  const book = await parseEpubPackage(reader);
  const doc = parseEditableEpubXml(await reader.read(book.packagePath));
  const discovery = await discoverEpubCover(reader, book, doc);
  const plan = await planEpubCoverMutation(reader, book, doc, discovery, { bytes, mediaType, width, height }, { interior: "library-only" });
  const replacements = [{ path: book.packagePath, bytes: plan.packageBytes }];
  const additions: typeof replacements = [];
  for (const { path, bytes: resource } of plan.writes) {
    (reader.paths.includes(path) ? replacements : additions).push({ path, bytes: resource });
  }
  const result = await repackageEpubWithResources(source, book.packagePath, replacements, additions);
  assert.deepEqual(verifyEpubCoverMutation(book, doc, parseEditableEpubXml(result.packageBytes), plan), { valid: true, reasons: [] });
  return result.blob;
}

export async function legacyCoverBook(png: Uint8Array): Promise<Blob> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file("META-INF/container.xml", '<?xml version="1.0"?>' +
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>' +
    '<rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file("OPS/content.opf", '<?xml version="1.0"?>' +
    '<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">' +
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:17091cf3-a0ad-4a48-860f-69243db27b41</dc:identifier>' +
    '<dc:title>Synthetic EPUB 2 book</dc:title><dc:creator>Example Author</dc:creator><dc:language>en</dc:language><dc:date>2000-02-29</dc:date>' +
    '<meta name="cover" content="cover"/></metadata><manifest>' +
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="cover" href="cover.png" media-type="image/png"/>' +
    '<item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="chapter"/></spine></package>');
  zip.file("OPS/toc.ncx", '<?xml version="1.0"?>' +
    '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head>' +
    '<meta name="dtb:uid" content="urn:uuid:17091cf3-a0ad-4a48-860f-69243db27b41"/><meta name="dtb:depth" content="1"/>' +
    '<meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>' +
    '<docTitle><text>Synthetic EPUB 2 book</text></docTitle><navMap><navPoint id="start" playOrder="1">' +
    '<navLabel><text>One</text></navLabel><content src="chapter.xhtml"/></navPoint></navMap></ncx>');
  zip.file("OPS/chapter.xhtml", '<?xml version="1.0"?>' +
    '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en"><head><title>One</title></head>' +
    '<body><h1>One</h1><p>Original chapter text.</p></body></html>');
  zip.file("OPS/cover.png", png);
  return zip.generateAsync({ type: "blob", mimeType: "application/epub+zip", compression: "DEFLATE" });
}

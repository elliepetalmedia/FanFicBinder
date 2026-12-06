import { parseSafeEpubXml, type EpubPackage, type EpubReader } from "./epubPackage";
import type { InspectionCover, InspectionDocument } from "./epubInspectionResult";
import { preflightPngColorProfile } from "./pngColorProfile";
import { getContentVisibilityState } from "./content/visibility";

export const EPUB_CONTENT_LIMITS = {
  maxDocumentBytes: 2 * 1024 * 1024,
  maxTotalDocumentBytes: 32 * 1024 * 1024,
  maxMarkupNodes: 30_000,
  maxCoverBytes: 8 * 1024 * 1024,
  maxCoverDimension: 4_096,
  maxCoverPixels: 8_000_000,
  maxPngColorProfileBytes: 1024 * 1024,
  thumbnailDimension: 768,
  coverDecodeMs: 5_000,
} as const;

export interface EpubContentOptions {
  signal?: AbortSignal;
  check?: () => void;
}

export interface EpubContentInspection {
  documents: InspectionDocument[];
  words: number | null;
  partial: boolean;
  warnings: string[];
}

export interface SafeRasterHeader {
  format: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
}

type WordSegmenter = {
  segment(value: string): Iterable<{ isWordLike?: boolean }>;
};

type WordSegmenterConstructor = new (
  locales?: string | string[],
  options?: { granularity: "word" },
) => WordSegmenter;

const XHTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const UNSUPPORTED_CONTENT_TAGS = new Set([
  "audio", "canvas", "embed", "head", "iframe", "math", "noscript", "object", "script", "style",
  "svg", "template", "video", "nav", "title", "rt", "rp", "rtc", "form", "input", "select", "textarea", "button",
]);
const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "body", "br", "dd", "details", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr",
  "li", "main", "ol", "p", "pre", "section", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
]);
const XML_ENTITY_NAMES = new Set(["amp", "lt", "gt", "apos", "quot"]);
const LEGACY_XHTML_DOCTYPES = [
  /<!DOCTYPE\s+html\s+PUBLIC\s+"-\/\/W3C\/\/DTD XHTML 1\.0 Strict\/\/EN"\s+"http:\/\/www\.w3\.org\/TR\/xhtml1\/DTD\/xhtml1-strict\.dtd"\s*>/i,
  /<!DOCTYPE\s+html\s+PUBLIC\s+"-\/\/W3C\/\/DTD XHTML 1\.0 Transitional\/\/EN"\s+"http:\/\/www\.w3\.org\/TR\/xhtml1\/DTD\/xhtml1-transitional\.dtd"\s*>/i,
  /<!DOCTYPE\s+html\s+PUBLIC\s+"-\/\/W3C\/\/DTD XHTML 1\.0 Frameset\/\/EN"\s+"http:\/\/www\.w3\.org\/TR\/xhtml1\/DTD\/xhtml1-frameset\.dtd"\s*>/i,
  /<!DOCTYPE\s+html\s+PUBLIC\s+"-\/\/W3C\/\/DTD XHTML 1\.1\/\/EN"\s+"http:\/\/www\.w3\.org\/TR\/xhtml11\/DTD\/xhtml11\.dtd"\s*>/i,
];
const SAFE_HTML_ENTITIES: Record<string, number> = {
  nbsp: 0x00a0, iexcl: 0x00a1, cent: 0x00a2, pound: 0x00a3, yen: 0x00a5, sect: 0x00a7,
  para: 0x00b6, middot: 0x00b7, copy: 0x00a9, reg: 0x00ae, deg: 0x00b0, plusmn: 0x00b1,
  times: 0x00d7, divide: 0x00f7, ndash: 0x2013, mdash: 0x2014, lsquo: 0x2018, rsquo: 0x2019,
  sbquo: 0x201a, ldquo: 0x201c, rdquo: 0x201d, bdquo: 0x201e, dagger: 0x2020, Dagger: 0x2021,
  bull: 0x2022, hellip: 0x2026, permil: 0x2030, prime: 0x2032, Prime: 0x2033, euro: 0x20ac,
  trade: 0x2122, laquo: 0x00ab, raquo: 0x00bb, acute: 0x00b4, cedil: 0x00b8,
};
const FALLBACK_WORD_PATTERN = new RegExp("[\\p{L}\\p{N}](?:[\\p{L}\\p{M}\\p{N}]|['’\\-‐‑‒–—][\\p{L}\\p{M}\\p{N}]|[.,][\\p{N}]+)*", "gu");
const CJK_FALLBACK_TOKEN = new RegExp("^[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{M}]+$", "u");
const SEGMENT_BOUNDARY = new RegExp("[\\s\\p{P}\\p{S}]", "u");
const WORD_CHARACTER = new RegExp("[\\p{L}\\p{M}\\p{N}]", "u");
const JOINING_PUNCTUATION = new Set(["'", "’", "-", "‐", "‑", "‒", "–", "—", ".", ","]);
const MAX_WORD_SEGMENT_CHARS = 32_768;
const MAX_UNSEPARATED_RUN_CHARS = 8_192;

function makeAbortError(): Error {
  if (typeof DOMException === "function") return new DOMException("EPUB inspection was cancelled.", "AbortError");
  const error = new Error("EPUB inspection was cancelled.");
  error.name = "AbortError";
  return error;
}

function checkInspection(options: EpubContentOptions): void {
  options.check?.();
  if (options.signal?.aborted) throw options.signal.reason instanceof Error ? options.signal.reason : makeAbortError();
}

function hasWordSegmenter(): boolean {
  return typeof (Intl as typeof Intl & { Segmenter?: WordSegmenterConstructor }).Segmenter === "function";
}

/** Counts word-like segments with Intl.Segmenter, falling back to Unicode letter/number runs.
 * The fallback keeps contractions and hyphenated forms together and tokenizes Han/kana by
 * code point; Thai, Lao, Khmer, and similar unspaced scripts are less accurate without Segmenter.
 * This accepts one bounded segment; full documents are split and yielded by inspectEpubContent.
 */
export function countEpubWords(text: string, language?: string): number {
  if (typeof text !== "string" || text.length === 0) return 0;
  if (text.length > MAX_WORD_SEGMENT_CHARS) throw new RangeError("Text must be split into bounded segments before counting.");
  return countWordSegment(text, language, createWordSegmenter(language));
}

/** Count a complete text while keeping ICU work bounded and yielding between slices. */
export async function countBoundedUnicodeWords(
  text: string,
  language?: string,
  check: () => void = () => {},
): Promise<number | null> {
  const segmenter = createWordSegmenter(language);
  let count = 0;
  for (let offset = 0; offset < text.length;) {
    check();
    const end = nextWordSegmentEnd(text, offset);
    if (end === null) return null;
    count += countWordSegment(text.slice(offset, end), language, segmenter);
    offset = end;
    await yieldToBrowser();
    check();
  }
  return count;
}

function createWordSegmenter(language?: string): WordSegmenter | undefined {
  const Segmenter = (Intl as typeof Intl & { Segmenter?: WordSegmenterConstructor }).Segmenter;
  if (!Segmenter) return undefined;
  if (language) {
    try {
      return new Segmenter(language, { granularity: "word" });
    } catch {
      // Invalid publication language tags use the browser's default segmentation locale.
    }
  }
  return new Segmenter(undefined, { granularity: "word" });
}

function countWordSegment(text: string, language: string | undefined, segmenter = createWordSegmenter(language)): number {
  if (segmenter) {
    let count = 0;
    const iterator = segmenter.segment(text)[Symbol.iterator]();
    for (let entry = iterator.next(); !entry.done; entry = iterator.next()) {
      if (entry.value.isWordLike) count += 1;
    }
    return count;
  }

  let count = 0;
  FALLBACK_WORD_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FALLBACK_WORD_PATTERN.exec(text)) !== null) {
    const token = match[0];
    if (CJK_FALLBACK_TOKEN.test(token)) count += Array.from(token).length;
    else count += 1;
  }
  return count;
}

function isWordCharacterAt(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) return false;
  const codePoint = text.codePointAt(index);
  return codePoint !== undefined && WORD_CHARACTER.test(String.fromCodePoint(codePoint));
}

function isSegmentationBoundaryAt(text: string, index: number): boolean {
  const codePoint = text.codePointAt(index);
  if (codePoint === undefined) return true;
  const character = String.fromCodePoint(codePoint);
  if (!SEGMENT_BOUNDARY.test(character)) return false;
  if (!JOINING_PUNCTUATION.has(character)) return true;
  const nextIndex = index + character.length;
  return !(isWordCharacterAt(text, index - 1) && isWordCharacterAt(text, nextIndex));
}

function nextWordSegmentEnd(text: string, offset: number): number | null {
  const limit = Math.min(text.length, offset + MAX_WORD_SEGMENT_CHARS);
  let lastBoundary = -1;
  let unseparated = 0;
  for (let index = offset; index < limit;) {
    const codePoint = text.codePointAt(index);
    if (codePoint === undefined) break;
    const character = String.fromCodePoint(codePoint);
    if (isSegmentationBoundaryAt(text, index)) {
      unseparated = 0;
      lastBoundary = index + character.length;
    } else {
      unseparated += character.length;
      if (unseparated > MAX_UNSEPARATED_RUN_CHARS) return null;
    }
    index += character.length;
  }
  if (limit === text.length) return text.length;
  return lastBoundary > offset ? lastBoundary : null;
}

async function countEpubDocumentWords(
  text: string,
  language: string | undefined,
  options: EpubContentOptions,
): Promise<number | null> {
  return countBoundedUnicodeWords(text, language, () => checkInspection(options));
}

function decodeXmlForPreflight(bytes: Uint8Array): string {
  try {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
    }
    if (bytes.length >= 4 && bytes[0] === 0x3c && bytes[1] === 0 && bytes[2] === 0x3f && bytes[3] === 0) {
      return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    }
    if (bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0x3c && bytes[2] === 0 && bytes[3] === 0x3f) {
      return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("unsupported encoding");
  }
}

function replaceLegacyXhtmlDoctype(xml: string): string {
  const declarations = xml.match(/<!DOCTYPE\b[\s\S]*?>/gi) ?? [];
  let withoutDoctype = xml;
  if (declarations.length > 0) {
    const declaration = declarations[0];
    if (!declaration) return xml;
    const simpleHtmlDoctype = /^<!DOCTYPE\s+html\s*>$/i.test(declaration);
    if (
      declarations.length !== 1 ||
      (!simpleHtmlDoctype && !LEGACY_XHTML_DOCTYPES.some((pattern) => pattern.test(declaration)))
    ) return xml;
    withoutDoctype = xml.replace(declaration, "");
  }
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(withoutDoctype)) return xml;

  return withoutDoctype.replace(/&([A-Za-z][A-Za-z0-9]+);/g, (reference, name: string) => {
    if (XML_ENTITY_NAMES.has(name)) return reference;
    const codePoint = SAFE_HTML_ENTITIES[name];
    return codePoint === undefined ? reference : "&#" + codePoint + ";";
  });
}

function parseContentXml(bytes: Uint8Array): Document {
  const xml = decodeXmlForPreflight(bytes);
  let markupCount = 0;
  for (let index = 0; index < xml.length; index += 1) {
    if (xml.charCodeAt(index) === 60) {
      markupCount += 1;
      if (markupCount > EPUB_CONTENT_LIMITS.maxMarkupNodes) throw new Error("too many markup nodes");
    }
  }

  const prepared = replaceLegacyXhtmlDoctype(xml);
  if (prepared !== xml) {
    const normalized = prepared.replace(/(<\?xml\b[^?]*?\bencoding\s*=\s*)(["'])[^"']+\2/i, "$1\"UTF-8\"");
    const normalizedBytes = new TextEncoder().encode(normalized);
    return parseSafeEpubXml(normalizedBytes, EPUB_CONTENT_LIMITS.maxDocumentBytes);
  }
  return parseSafeEpubXml(bytes, EPUB_CONTENT_LIMITS.maxDocumentBytes);
}

function localName(node: Node): string {
  return node.nodeType === Node.ELEMENT_NODE ? ((node as Element).localName || (node as Element).tagName).toLowerCase() : "";
}

function isInspectorExcluded(element: Element): boolean {
  if (element.getAttribute("aria-hidden")?.trim().toLowerCase() === "true") return true;
  const style = element.getAttribute("style") ?? "";
  return /(?:^|;)\s*mso-hide\s*:\s*all\b/i.test(style);
}

function appendReadableText(node: Node, output: string[], root?: Element): void {
  const pending: Array<{ node: Node; closing: boolean; inheritedTextHidden: boolean }> = [
    { node, closing: false, inheritedTextHidden: false },
  ];
  while (pending.length) {
    const entry = pending.pop();
    if (!entry) continue;
    const current = entry.node;
    if (entry.closing) {
      output.push(" ");
      continue;
    }
    if (current.nodeType === Node.TEXT_NODE || current.nodeType === Node.CDATA_SECTION_NODE) {
      if (!entry.inheritedTextHidden) output.push(current.nodeValue ?? "");
      continue;
    }
    if (current.nodeType !== Node.ELEMENT_NODE) continue;

    const element = current as Element;
    const tag = localName(element);
    if ((element !== root && UNSUPPORTED_CONTENT_TAGS.has(tag)) || isInspectorExcluded(element)) continue;
    const visibility = getContentVisibilityState(element, entry.inheritedTextHidden);
    if (visibility.omit) continue;
    const block = BLOCK_TAGS.has(tag);
    if (block) output.push(" ");
    if (block) pending.push({ node: element, closing: true, inheritedTextHidden: false });
    for (let index = element.childNodes.length - 1; index >= 0; index -= 1) {
      const child = element.childNodes.item(index);
      if (child) pending.push({ node: child, closing: false, inheritedTextHidden: visibility.hideText });
    }
  }
}

function elementText(element: Element): string {
  const parts: string[] = [];
  appendReadableText(element, parts, element);
  return parts.join("").replace(/\s+/g, " ").trim();
}

function firstDescendant(element: Element | null, wanted: string): Element | null {
  if (!element) return null;
  const stack: Node[] = Array.from(element.childNodes).reverse();
  while (stack.length) {
    const node = stack.pop();
    if (!node || node.nodeType !== Node.ELEMENT_NODE) continue;
    const child = node as Element;
    if (localName(child) === wanted) return child;
    for (let index = child.childNodes.length - 1; index >= 0; index -= 1) {
      const nested = child.childNodes.item(index);
      if (nested) stack.push(nested);
    }
  }
  return null;
}

function documentTitle(document: Document, path: string, position: number, navigationTitles: Map<string, string>): string {
  const navigationTitle = navigationTitles.get(path)?.replace(/\s+/g, " ").trim();
  if (navigationTitle) return navigationTitle.slice(0, 240);

  const root = document.documentElement;
  const head = firstDescendant(root, "head");
  const titleElement = firstDescendant(head, "title");
  const title = titleElement ? elementText(titleElement) : "";
  if (title) return title.slice(0, 240);
  const heading = firstDescendant(root, "h1") ?? firstDescendant(root, "h2");
  const headingText = heading ? elementText(heading) : "";
  return headingText ? headingText.slice(0, 240) : "Document " + position;
}

function hasImageContent(document: Document): boolean {
  const body = firstDescendant(document.documentElement, "body") ?? document.documentElement;
  const stack: Array<{ element: Element; inheritedTextHidden: boolean }> = [{ element: body, inheritedTextHidden: false }];
  while (stack.length) {
    const current = stack.pop();
    if (!current) continue;
    const { element, inheritedTextHidden } = current;
    const tag = localName(element);
    if (isInspectorExcluded(element)) continue;
    const visibility = getContentVisibilityState(element, inheritedTextHidden);
    if (visibility.omit) continue;
    if (!visibility.hideText && (tag === "img" || tag === "image" || tag === "svg" || tag === "picture")) return true;
    if (UNSUPPORTED_CONTENT_TAGS.has(tag)) continue;
    for (const child of Array.from(element.children)) {
      stack.push({ element: child, inheritedTextHidden: visibility.hideText });
    }
  }
  return false;
}

function safeArchivePath(path: string | undefined): path is string {
  if (!path || path.startsWith("/") || path.includes("\\") || /^[a-z]:/i.test(path)) return false;
  const parts = path.split("/");
  return parts.every((part) => part !== "" && part !== "." && part !== "..");
}

function collectNavigationTitles(book: EpubPackage): Map<string, string> {
  const result = new Map<string, string>();
  const stack = [...book.navigation.items].reverse();
  while (stack.length) {
    const item = stack.pop();
    if (!item) continue;
    const path = item.path;
    const label = item.label.replace(/\s+/g, " ").trim();
    if (safeArchivePath(path) && label && !result.has(path)) result.set(path, label);
    for (let index = item.children.length - 1; index >= 0; index -= 1) stack.push(item.children[index]);
  }
  return result;
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    const requestIdle = (globalThis as typeof globalThis & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    }).requestIdleCallback;
    if (typeof requestIdle === "function") requestIdle.call(globalThis, resolve, { timeout: 100 });
    else setTimeout(resolve, 0);
  });
}

/** Reads spine documents one at a time, parses only detached XML, and keeps text in memory only while counting. */
export async function inspectEpubContent(
  reader: EpubReader,
  book: EpubPackage,
  options: EpubContentOptions = {},
): Promise<EpubContentInspection> {
  const documents: InspectionDocument[] = [];
  const warnings: string[] = [];
  const consideredPaths = new Set<string>();
  const navigationPaths = new Set<string>([
    ...(book.navigation.path ? [book.navigation.path] : []),
    ...book.navigation.paths,
    ...book.manifest.filter((item) => item.properties.includes("nav")).flatMap((item) => item.path ? [item.path] : []),
    ...book.manifest.filter((item) => item.mediaType === "application/x-dtbncx+xml").flatMap((item) => item.path ? [item.path] : []),
  ]);
  const coverPagePaths = new Set([
    ...book.coverPagePaths,
    ...(book.cover?.path ? [book.cover.path] : []),
  ]);
  const protectedPaths = new Set(book.protectedPaths);
  const navigationTitles = collectNavigationTitles(book);
  const language = book.metadata.language ?? book.metadata.languages[0];
  const totalDocumentBytes = EPUB_CONTENT_LIMITS.maxTotalDocumentBytes;
  let bytesRead = 0;
  let totalWords = 0;
  let includedDocuments = 0;
  let partial = false;

  if (book.layout === "fixed") {
    warnings.push("This fixed-layout EPUB may include text embedded in images; image text is not counted.");
  }
  if (!hasWordSegmenter()) {
    warnings.push("Intl.Segmenter is unavailable; word counts use a Unicode fallback that is less accurate for some unspaced languages.");
  }

  const unavailable = (position: number, exclusion: InspectionDocument["exclusion"], note: string, words: number | null = null) => {
    documents.push({ position, title: "Document " + position, words, included: false, exclusion, note });
  };

  for (let index = 0; index < book.spine.length; index += 1) {
    checkInspection(options);
    const item = book.spine[index];
    const position = index + 1;
    const path = item.path;

    if (!item.linear) {
      unavailable(position, "non-linear", "Non-linear spine item excluded from the main reading total.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }
    if (!safeArchivePath(path)) {
      partial = true;
      unavailable(position, "unreadable", "This spine item has no safe, readable archive path.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }
    if (navigationPaths.has(path)) {
      unavailable(position, "navigation", "Navigation document excluded from the reading total.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }
    if (coverPagePaths.has(path)) {
      unavailable(position, "cover", "Cover page excluded from the reading total.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }
    if (protectedPaths.has(path)) {
      partial = true;
      unavailable(position, "unreadable", "Protected content cannot be read by this inspector.");
      warnings.push("One or more protected spine documents were excluded from the word count.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }
    if (consideredPaths.has(path)) {
      unavailable(position, "duplicate", "This document is referenced more than once and was counted only once.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }
    consideredPaths.add(path);

    if (item.mediaType !== "application/xhtml+xml" && item.mediaType !== "text/html") {
      partial = true;
      unavailable(position, "unreadable", "This spine item is not a supported readable HTML or XHTML document.");
      warnings.push("One or more spine documents use unsupported media types.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }

    const declaredSize = reader.size(path);
    const remainingBytes = totalDocumentBytes - bytesRead;
    if (remainingBytes <= 0 || (declaredSize !== undefined && declaredSize > Math.min(EPUB_CONTENT_LIMITS.maxDocumentBytes, remainingBytes))) {
      partial = true;
      unavailable(position, "unreadable", "This document exceeds the safe text inspection size limit.");
      warnings.push("Some readable content exceeded the text inspection size limit.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }

    let bytes: Uint8Array;
    try {
      bytes = await reader.read(path, Math.min(EPUB_CONTENT_LIMITS.maxDocumentBytes, remainingBytes));
    } catch {
      checkInspection(options);
      partial = true;
      unavailable(position, "unreadable", "This document could not be read within the safe inspection limits.");
      warnings.push("Some readable content documents could not be read.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }
    checkInspection(options);
    if (bytes.byteLength > EPUB_CONTENT_LIMITS.maxDocumentBytes || bytes.byteLength > remainingBytes) {
      partial = true;
      unavailable(position, "unreadable", "This document exceeds the safe text inspection size limit.");
      warnings.push("Some readable content exceeded the text inspection size limit.");
      await yieldToBrowser();
      checkInspection(options);
      continue;
    }
    bytesRead += bytes.byteLength;

    try {
      const document = parseContentXml(bytes);
      checkInspection(options);
      const root = document.documentElement;
      if (localName(root) !== "html" || (root.namespaceURI && root.namespaceURI !== XHTML_NAMESPACE)) {
        throw new Error("unsupported content document root");
      }
      const title = documentTitle(document, path, position, navigationTitles);
      const body = firstDescendant(root, "body") ?? root;
      const parts: string[] = [];
      appendReadableText(body, parts, body);
      const readableText = parts.join("").replace(/\s+/g, " ").trim();
      const words = await countEpubDocumentWords(readableText, language, options);
      if (words === null) {
        partial = true;
        documents.push({
          position, title, words: null, included: false, exclusion: "unreadable",
          note: "This document contains an unbroken text sequence that exceeds safe word-count limits.",
        });
        warnings.push("One or more documents could not be counted within safe text-segmentation limits.");
      await yieldToBrowser();
      checkInspection(options);
        continue;
      }
      if (words === 0) {
        partial = true;
        if (hasImageContent(document)) {
          documents.push({
            position, title, words: null, included: false, exclusion: "unreadable",
            note: "This document contains images but no countable text; image text and OCR are not supported.",
          });
          warnings.push("One or more image-only documents could not be counted; OCR is not supported.");
        } else {
          documents.push({
            position, title, words: 0, included: false, exclusion: "unreadable",
            note: "No readable text was found in this document.",
          });
        }
      } else {
        totalWords += words;
        includedDocuments += 1;
        documents.push({ position, title, words, included: true });
      }
    } catch {
      checkInspection(options);
      partial = true;
      unavailable(position, "unreadable", "This content document could not be safely parsed or counted.");
      warnings.push("Some spine documents could not be safely parsed or counted.");
    }

    await yieldToBrowser();
    checkInspection(options);
  }

  if (includedDocuments === 0) {
    warnings.push("No readable text was available for a word count.");
  }
  return {
    documents,
    words: includedDocuments > 0 ? totalWords : null,
    partial,
    warnings: Array.from(new Set(warnings)),
  };
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, false);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let value = "";
  for (let index = offset; index < offset + length; index += 1) value += String.fromCharCode(bytes[index]);
  return value;
}

function validateRasterDimensions(format: SafeRasterHeader["format"], width: number, height: number): SafeRasterHeader {
  if (
    !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
    width > EPUB_CONTENT_LIMITS.maxCoverDimension || height > EPUB_CONTENT_LIMITS.maxCoverDimension ||
    width * height > EPUB_CONTENT_LIMITS.maxCoverPixels
  ) {
    throw new RangeError("Cover dimensions exceed safe preview limits.");
  }
  return { format, width, height };
}

function pngHeader(bytes: Uint8Array): SafeRasterHeader {
  if (bytes.byteLength < 45) throw new Error("Cover image data is incomplete.");
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  const bitDepth = bytes[24];
  const colorType = bytes[25];
  const validDepths: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  if (
    readUint32BE(bytes, 8) !== 13 || readAscii(bytes, 12, 4) !== "IHDR" ||
    !validDepths[colorType]?.includes(bitDepth) || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] > 1
  ) {
    throw new Error("Cover image data is malformed or incomplete.");
  }

  let offset = 8;
  let chunkCount = 0;
  let sawImageData = false;
  let sawEnd = false;
  while (offset + 12 <= bytes.byteLength && chunkCount < 1_024) {
    const length = readUint32BE(bytes, offset);
    const type = readAscii(bytes, offset + 4, 4);
    const end = offset + 12 + length;
    if (end > bytes.byteLength) throw new Error("Cover image data is malformed or incomplete.");
    if (type === "IHDR" && offset !== 8) throw new Error("Cover image data has conflicting dimensions.");
    if (type === "acTL" || type === "fcTL" || type === "fdAT") {
      throw new Error("Animated PNG covers are not supported for preview.");
    }
    if (type === "IDAT") sawImageData = true;
    if (type === "IEND") {
      if (length !== 0 || !sawImageData) throw new Error("Cover image data is malformed or incomplete.");
      sawEnd = true;
      offset = end;
      break;
    }
    offset = end;
    chunkCount += 1;
  }
  if (!sawEnd || offset !== bytes.byteLength) throw new Error("Cover image data is malformed or incomplete.");
  return validateRasterDimensions("image/png", width, height);
}

function jpegHeader(bytes: Uint8Array): SafeRasterHeader {
  if (bytes.byteLength < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("Cover image data is malformed or incomplete.");
  const startOfFrame = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let width = 0;
  let height = 0;
  let offset = 2;
  let markerCount = 0;
  while (offset < bytes.byteLength && markerCount < 1_024) {
    if (bytes[offset] !== 0xff) throw new Error("Cover image data is malformed or incomplete.");
    while (bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.byteLength) break;
    const marker = bytes[offset++];
    if (marker === 0xd9) break;
    if (marker === 0xda) {
      if (!width || !height) throw new Error("Cover image data is malformed or incomplete.");
      return validateRasterDimensions("image/jpeg", width, height);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.byteLength) throw new Error("Cover image data is malformed or incomplete.");
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.byteLength) throw new Error("Cover image data is malformed or incomplete.");
    if (startOfFrame.has(marker)) {
      if (width || height) throw new Error("Cover image data has conflicting dimensions.");
      if (length < 8 || length < 8 + 3 * bytes[offset + 7]) throw new Error("Cover image data is malformed or incomplete.");
      height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      if (bytes[offset + 7] < 1 || bytes[offset + 7] > 4) throw new Error("Cover image data is malformed or incomplete.");
      validateRasterDimensions("image/jpeg", width, height);
    }
    offset += length;
    markerCount += 1;
  }
  throw new Error("Cover image data is malformed or incomplete.");
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function webpHeader(bytes: Uint8Array): SafeRasterHeader {
  if (bytes.byteLength < 26 || readUint32LE(bytes, 4) + 8 !== bytes.byteLength || readAscii(bytes, 8, 4) !== "WEBP") {
    throw new Error("Cover image data is malformed or incomplete.");
  }
  let offset = 12;
  let chunkCount = 0;
  let width = 0;
  let height = 0;
  let foundImage = false;
  function recordFrame(frameWidth: number, frameHeight: number) {
    validateRasterDimensions("image/webp", frameWidth, frameHeight);
    if (foundImage || (width && height && (width !== frameWidth || height !== frameHeight))) {
      throw new Error("Cover image data has conflicting dimensions.");
    }
    width = frameWidth;
    height = frameHeight;
    foundImage = true;
  }
  while (offset + 8 <= bytes.byteLength && chunkCount < 1_024) {
    const type = readAscii(bytes, offset, 4);
    const length = readUint32LE(bytes, offset + 4);
    const dataStart = offset + 8;
    const end = dataStart + length + (length & 1);
    if (end > bytes.byteLength) throw new Error("Cover image data is malformed or incomplete.");
    if (type === "ANIM" || type === "ANMF") throw new Error("Animated WebP covers are not supported for preview.");

    if (type === "VP8X") {
      if (offset !== 12 || length < 10 || (bytes[dataStart] & 0x02) !== 0 || (bytes[dataStart] & 0xc1) !== 0) {
        throw new Error("Animated or malformed WebP covers are not supported for preview.");
      }
      width = readUint24LE(bytes, dataStart + 4) + 1;
      height = readUint24LE(bytes, dataStart + 7) + 1;
    } else if (type === "VP8 ") {
      if (length < 10 || bytes[dataStart + 3] !== 0x9d || bytes[dataStart + 4] !== 0x01 || bytes[dataStart + 5] !== 0x2a) {
        throw new Error("Cover image data is malformed or incomplete.");
      }
      recordFrame(((bytes[dataStart + 7] & 0x3f) << 8) | bytes[dataStart + 6],
        ((bytes[dataStart + 9] & 0x3f) << 8) | bytes[dataStart + 8]);
    } else if (type === "VP8L") {
      if (length < 5 || bytes[dataStart] !== 0x2f || (bytes[dataStart + 4] & 0xf0) !== 0) {
        throw new Error("Cover image data is malformed or incomplete.");
      }
      recordFrame(1 + bytes[dataStart + 1] + ((bytes[dataStart + 2] & 0x3f) << 8),
        1 + (bytes[dataStart + 2] >> 6) + (bytes[dataStart + 3] << 2) + ((bytes[dataStart + 4] & 0x0f) << 10));
    }
    offset = end;
    chunkCount += 1;
  }
  if (offset !== bytes.byteLength || !foundImage || !width || !height) throw new Error("Cover image data is malformed or incomplete.");
  return validateRasterDimensions("image/webp", width, height);
}

/** Validates image signatures and dimensions before any browser image decoder is called. */
export function inspectSafeRasterHeader(bytes: Uint8Array): SafeRasterHeader {
  if (bytes.byteLength > EPUB_CONTENT_LIMITS.maxCoverBytes) throw new RangeError("Cover image exceeds the safe preview size limit.");
  if (
    bytes.byteLength >= 8 && bytes[0] === 0x89 && readAscii(bytes, 1, 3) === "PNG" &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return pngHeader(bytes);
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return jpegHeader(bytes);
  if (bytes.byteLength >= 12 && readAscii(bytes, 0, 4) === "RIFF") return webpHeader(bytes);
  throw new Error("Cover format is unsupported for safe preview.");
}

function coverNote(error: unknown): string {
  if (error instanceof RangeError && /dimensions/.test(error.message)) return "Cover dimensions exceed safe preview limits.";
  if (error instanceof RangeError && /size limit/.test(error.message)) return "Cover image exceeds the 8 MiB safe preview limit.";
  if (error instanceof Error && /Animated/.test(error.message)) return "Animated cover images are not supported for preview.";
  if (error instanceof Error && /unsupported for safe preview/.test(error.message)) return "Cover format is unsupported for safe preview.";
  return "Cover preview is unavailable because the image data is malformed or incomplete.";
}

function decodeCoverBitmap(blob: Blob, options: EpubContentOptions): Promise<ImageBitmap> {
  const decode = (globalThis as typeof globalThis & { createImageBitmap?: (image: ImageBitmapSource) => Promise<ImageBitmap> }).createImageBitmap;
  if (typeof decode !== "function") return Promise.reject(new Error("Image decoding is unavailable in this browser."));

  return new Promise((resolve, reject) => {
    let state: "pending" | "resolved" | "rejected" = "pending";
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timeoutId) clearTimeout(timeoutId);
      options.signal?.removeEventListener("abort", abort);
    };
    const fail = (error: Error) => {
      if (state !== "pending") return;
      state = "rejected";
      cleanup();
      reject(error);
    };
    const abort = () => {
      fail(makeAbortError());
    };
    const timeout = () => {
      fail(new Error("Cover decoding exceeded its safe time limit."));
    };
    if (options.signal?.aborted) {
      reject(options.signal.reason instanceof Error ? options.signal.reason : makeAbortError());
      return;
    }
    options.signal?.addEventListener("abort", abort, { once: true });
    timeoutId = setTimeout(timeout, EPUB_CONTENT_LIMITS.coverDecodeMs);
    let decoding: Promise<ImageBitmap>;
    try {
      decoding = decode(blob);
    } catch (error) {
      fail(error instanceof Error ? error : new Error("Cover decoding failed."));
      return;
    }
    decoding.then((bitmap) => {
      if (state !== "pending" || options.signal?.aborted) {
        bitmap.close();
        if (state === "pending") fail(makeAbortError());
        return;
      }
      state = "resolved";
      cleanup();
      resolve(bitmap);
    }, (error: unknown) => {
      if (state !== "pending") return;
      state = "rejected";
      cleanup();
      reject(error);
    });
  });
}

async function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Cover thumbnail encoding failed."));
    }, "image/png");
  });
}

/** Creates a small, metadata-stripped PNG thumbnail only after format and pixel checks pass. */
export async function createSafeCoverThumbnail(
  bytes: Uint8Array,
  declaredMediaType?: string,
  options: EpubContentOptions = {},
): Promise<InspectionCover> {
  checkInspection(options);
  let header: SafeRasterHeader;
  try {
    header = inspectSafeRasterHeader(bytes);
  } catch (error) {
    return { bytes: bytes.byteLength, note: coverNote(error) };
  }
  checkInspection(options);

  const imageBlob = new Blob([bytes], { type: header.format });
  let bitmap: ImageBitmap | undefined;
  let canvas: HTMLCanvasElement | undefined;
  try {
    if (header.format === "image/png") {
      await preflightPngColorProfile(bytes, EPUB_CONTENT_LIMITS.maxPngColorProfileBytes, options.signal);
      checkInspection(options);
    }
    bitmap = await decodeCoverBitmap(imageBlob, options);
    checkInspection(options);
    if (
      bitmap.width < 1 || bitmap.height < 1 || bitmap.width > EPUB_CONTENT_LIMITS.maxCoverDimension ||
      bitmap.height > EPUB_CONTENT_LIMITS.maxCoverDimension || bitmap.width * bitmap.height > EPUB_CONTENT_LIMITS.maxCoverPixels
    ) {
      return { bytes: bytes.byteLength, format: header.format, width: header.width, height: header.height, note: "Decoded cover dimensions exceed safe preview limits." };
    }
    if (typeof document === "undefined") {
      return { bytes: bytes.byteLength, format: header.format, width: header.width, height: header.height, note: "Cover preview is unavailable in this browser." };
    }
    const scale = Math.min(1, EPUB_CONTENT_LIMITS.thumbnailDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("Cover thumbnail canvas is unavailable.");
    context.drawImage(bitmap, 0, 0, width, height);
    const thumbnail = await canvasToPng(canvas);
    checkInspection(options);
    const mismatch = declaredMediaType && declaredMediaType !== header.format
      ? " (declared " + declaredMediaType + ")"
      : "";
    return {
      blob: thumbnail,
      bytes: bytes.byteLength,
      format: header.format + mismatch,
      width: bitmap.width,
      height: bitmap.height,
    };
  } catch (error) {
    checkInspection(options);
    if (options.signal?.aborted) throw makeAbortError();
    const timeout = error instanceof Error && /time limit/.test(error.message);
    return {
      bytes: bytes.byteLength,
      format: header.format,
      width: header.width,
      height: header.height,
      note: timeout ? "Cover decoding exceeded the safe preview time limit." : "Cover preview could not be decoded safely in this browser.",
    };
  } finally {
    bitmap?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

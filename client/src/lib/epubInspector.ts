import { inspectEpubContent, createSafeCoverThumbnail, EPUB_CONTENT_LIMITS } from "./epubContent";
import type { EpubReader, EpubPackage } from "./epubPackage";
import { openInspectionSession, EpubInspectionError } from "./epubInspectionSession";
import { parseEpubPackage, EpubPackageError } from "./epubPackage";
import type { InspectionFact, EpubInspection, InspectionCover } from "./epubInspectionResult";

export { EpubInspectionError };

export async function inspectEpub(file: Blob, signal: AbortSignal): Promise<EpubInspection> {
  const session = openInspectionSession(signal);
  try {
    const reader = await session.open(file);
    const book = await parseEpubPackage(reader);
    session.check();
    const content = await inspectEpubContent(reader, book, { signal, check: session.check });
    session.check();
    return await makeInspection(file, reader, book, content, { signal, check: session.check });
  } catch (error) {
    if (error instanceof EpubPackageError) throw new EpubInspectionError(error.message);
    throw error;
  } finally {
    session.close();
  }
}

function fact(label: string, value: string | number | boolean | readonly string[] | null | undefined): InspectionFact {
  const values = typeof value === "string" ? value ? [value] : []
    : typeof value === "number" ? [value.toLocaleString("en-US")]
    : typeof value === "boolean" ? [value ? "Yes" : "No"] : value ?? [];
  return { label, values };
}

async function makeInspection(
  file: Blob,
  reader: EpubReader,
  book: EpubPackage,
  content: Awaited<ReturnType<typeof inspectEpubContent>>,
  options: { signal: AbortSignal; check: () => void },
): Promise<EpubInspection> {
  const { metadata, manifest, spine, navigation } = book;
  const warnings = Array.from(new Set([...book.warnings, ...content.warnings]));
  let cover: InspectionCover | undefined;
  if (book.cover) {
    const bytes = book.cover.path ? reader.size(book.cover.path) : undefined;
    cover = { bytes, format: book.cover.mediaType };
    try {
      if (!book.cover.path || bytes === undefined) {
        cover.note = "A cover is declared, but its image could not be located in the EPUB.";
      } else if (!["image/jpeg", "image/png", "image/webp"].includes(book.cover.mediaType)) {
        cover.note = "A cover is declared, but its image format is unavailable for preview.";
      } else {
        const image = await reader.read(book.cover.path, EPUB_CONTENT_LIMITS.maxCoverBytes);
        cover = { ...cover, ...await createSafeCoverThumbnail(image, book.cover.mediaType, options) };
      }
    } catch {
      options.check();
      cover = { ...cover, bytes, note: "A cover is declared, but it could not be decoded within safe preview limits." };
    }
  } else if (book.coverDeclared) {
    cover = { note: "A cover is declared, but no supported cover image could be identified." };
  }
  options.check();
  if (cover?.note) warnings.push(cover.note);
  if (book.obfuscatedFontPaths.length) warnings.push("The EPUB declares obfuscated fonts. The inspector leaves those fonts untouched.");
  let navigationCount = 0;
  const items = [...navigation.items];
  while (items.length) {
    const item = items.pop()!;
    navigationCount++;
    for (const child of item.children) items.push(child);
  }
  const structure = [
    fact("Original file size (bytes)", file.size),
    fact("Archive entries", reader.entryCount), fact("Package document", book.packagePath),
    fact("Manifest resources", manifest.length), fact("Spine entries", spine.length),
    fact("Counted content documents", content.documents.filter((document) => document.included).length),
    fact("Excluded or uncounted spine entries", content.documents.filter((document) => !document.included).length),
    ...(["non-linear", "navigation", "cover", "duplicate"] as const).map((reason) =>
      fact(`Excluded ${reason} entries`, content.documents.filter((document) => document.exclusion === reason).length)),
    fact("Manifest image resources", manifest.filter((item) => item.mediaType.startsWith("image/")).length),
    fact("Manifest stylesheet resources", manifest.filter((item) => item.mediaType === "text/css").length),
    fact("Manifest font resources", manifest.filter((item) => /^(font\/|application\/(?:font-|x-font-|vnd.ms-opentype))/.test(item.mediaType)).length),
    fact("EPUB version", book.version), fact("Declared layout", book.layout),
    fact("Navigation format", navigation.source === "epub3-nav" ? "EPUB 3 navigation document" : navigation.source === "epub2-ncx" ? "NCX" : "Not found"),
    fact("Table-of-contents entries", navigation.source ? navigationCount : null),
    fact("Explicit page-list entries", navigation.pageListCount ?? "No page list found"),
    fact("Encryption declaration", book.hasEncryption), fact("Obfuscated fonts declared", book.obfuscatedFontPaths.length),
    fact("Signature declaration", book.hasSignatures),
    fact("Cover declaration", book.coverDeclared),
  ];
  return {
    version: book.version,
    fileBytes: file.size,
    words: content.words,
    partial: content.partial,
    titles: metadata.titles,
    creators: metadata.creators.map(({ name }) => name),
    metadata: [
      fact("Languages", metadata.languages), fact("Descriptions", metadata.descriptions),
      fact("Publishers", metadata.publishers), fact("Publication dates", metadata.dates), fact("Rights", metadata.rights),
      fact("Identifiers", metadata.identifiers.map(({ value, scheme }) => scheme ? `${value} (${scheme})` : value)), fact("Subjects and tags", metadata.subjects),
      fact("Sources", metadata.sources), fact("Contributors", metadata.contributors),
      fact("Collections", metadata.collections), fact("Last modified", metadata.modified),
      fact("Series", metadata.series), fact("Series position", metadata.seriesIndexes),
    ],
    extensions: [
      fact("Calibre series", metadata.calibreSeries), fact("Calibre series position", metadata.calibreSeriesIndexes),
      fact("Calibre rating", metadata.calibreRatings),
      ...metadata.recognizedExtensions.filter(({ name }) => !["calibre:series", "calibre:series_index", "calibre:rating"].includes(name))
        .map(({ name, value }) => fact(name, value)),
    ].filter(({ values }) => values.length > 0),
    unknownMetadata: metadata.unsupportedMetadata.length,
    structure, documents: content.documents, warnings, cover,
  };
}

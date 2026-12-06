import { EpubInspectionError } from "./epubInspectionSession";
import { resolveEpubPackagePath, EpubPackageError } from "./epubPackage";
import {
  EDITABLE_EPUB_XML_LIMIT as XML_LIMIT, parseEditableEpubXml as parseEditorXml,
  readEditablePackageStructure as readPackageStructure, withEditableEpub,
} from "./epubEditablePackage";
import {
  applyEpubMetadataChanges, assertUneditedEpubMetadataPreserved, readEpubEditableMetadata,
  type EpubMetadataField, type EpubMetadataPatch,
} from "./epubMetadata";
import type { EpubMetadataExport } from "./epubMetadataArchive";

const OPF = "http://www.idpf.org/2007/opf";
const EXPORT_TIMEOUT = 90_000;

export async function openMetadataBook(file: File, signal: AbortSignal) {
  return withEditableEpub(file, signal, ({ doc, paths, packagePath, packageBytes, structure }) => {
    const { metadata: _metadata, ...information } = structure;
    const original = readEpubEditableMetadata(doc, structure.version);
    return { file, paths, packagePath, packageBytes, original, structure: information };
  });
}

export type MetadataBook = Awaited<ReturnType<typeof openMetadataBook>>;

export function previewMetadataBook(book: MetadataBook, patch: EpubMetadataPatch) {
  const { changes } = applyEpubMetadataChanges(parseEditorXml(book.packageBytes), book.original, patch);
  return { changes };
}

export type MetadataPreview = ReturnType<typeof previewMetadataBook>;

export type MetadataExportRequest = { file: File; packagePath: string; packageBytes: Uint8Array };
export type MetadataExportReply = { ok: true; result: EpubMetadataExport } | { ok: false; message: string };

function runExport(request: MetadataExportRequest, signal: AbortSignal): Promise<EpubMetadataExport> {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./epubMetadata.worker.ts", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => fail(new EpubInspectionError("Generating the edited EPUB exceeded the time limit. Try a smaller file.")), EXPORT_TIMEOUT);
    const abort = () => fail(new DOMException("Export cancelled.", "AbortError"));
    function cleanup() {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      worker.terminate();
    }
    function fail(reason: Error) {
      cleanup();
      reject(reason);
    }
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = worker.onmessageerror = () => fail(new EpubInspectionError("This browser could not run the local EPUB export."));
    worker.onmessage = ({ data }: MessageEvent<MetadataExportReply>) => {
      cleanup();
      if (data.ok) resolve(data.result);
      else reject(new EpubInspectionError(data.message));
    };
    try {
      worker.postMessage(request, [request.packageBytes.buffer as ArrayBuffer]);
    } catch {
      fail(new EpubInspectionError("This browser could not transfer the local EPUB data."));
    }
  });
}

export async function exportMetadataBook(book: MetadataBook, patch: EpubMetadataPatch, preview: MetadataPreview, signal: AbortSignal): Promise<Blob> {
  const mutation = applyEpubMetadataChanges(parseEditorXml(book.packageBytes), book.original, patch);
  if (!mutation.xml || !mutation.changes.length || JSON.stringify(mutation.changes) !== JSON.stringify(preview.changes)) {
    throw new EpubPackageError("Review the current metadata changes before exporting.");
  }
  const packageBytes = new TextEncoder().encode(mutation.xml);
  if (packageBytes.byteLength > XML_LIMIT) throw new EpubPackageError("The edited package would exceed the 2 MiB XML limit. Shorten the changes and try again.");
  const result = await runExport({ file: book.file, packagePath: book.packagePath, packageBytes }, signal);
  signal.throwIfAborted();
  const packagePath = resolveEpubPackagePath(parseEditorXml(result.containerBytes), book.paths);
  const edited = parseEditorXml(result.packageBytes);
  const next = readPackageStructure(edited, packagePath, book.paths);
  const source = parseEditorXml(book.packageBytes);
  const previous = readPackageStructure(source, book.packagePath, book.paths);
  const actual = readEpubEditableMetadata(edited, next.version);
  const fields = Object.keys(mutation.expected) as EpubMetadataField[];
  const represented = fields.every((field) => JSON.stringify(actual[field]) === JSON.stringify(mutation.expected[field]));
  const modified = Array.from(next.metadata.children).filter((node) => node.namespaceURI === OPF && node.localName === "meta").filter((node) => node.getAttribute("property")?.trim() === "dcterms:modified" && !node.hasAttribute("refines"));
  const validModified = next.version.startsWith("2.") || (modified.length === 1 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(modified[0].textContent?.trim() ?? ""));
  const newUnresolved = Array.from(next.unresolved).some((ref) => !previous.unresolved.has(ref));
  assertUneditedEpubMetadataPreserved(source, edited, previous.version, mutation.changes.map(({ field }) => field));
  previous.metadata.replaceChildren();
  next.metadata.replaceChildren();
  if (!represented || !validModified || newUnresolved || packagePath !== book.packagePath || next.version !== previous.version ||
      next.identifierRef !== previous.identifierRef || next.identifier !== previous.identifier ||
      !next.metadata.ownerDocument.isEqualNode(previous.metadata.ownerDocument)) {
    throw new EpubPackageError("The edited EPUB failed its package preservation check. No download was generated.");
  }
  return result.blob;
}

export function metadataDownloadName(filename: string) {
  const base = filename.replace(/\.epub$/i, "").replace(/[^a-zA-Z0-9_.-]+/g, "-").slice(0, 100).replace(/^[.\-_]+|[.\-_]+$/g, "");
  return `${base || "book"}-metadata-edited.epub`;
}

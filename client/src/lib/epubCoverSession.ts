import { createSafeCoverThumbnail, EPUB_CONTENT_LIMITS, inspectSafeRasterHeader } from "./epubContent";
import { EDITABLE_EPUB_XML_LIMIT, parseEditableEpubXml, readEditablePackageStructure, withEditableEpub } from "./epubEditablePackage";
import { EpubInspectionError } from "./epubInspectionSession";
import { EpubPackageError, parseEpubPackage, parseSafeEpubXml, resolveEpubPackagePath } from "./epubPackage";
import {
  discoverEpubCover, planEpubCoverMutation, verifyEpubCoverMutation,
} from "./epubCover";
import { validateCoverPreviewPng, type PreparedCoverImage } from "./coverImage";
import type { CoverExportRequest, CoverExportReply } from "./epubCoverWorkerProtocol";

const EXPORT_TIME_MS = 90_000;

export async function openCoverBook(file: File, signal: AbortSignal) {
  return withEditableEpub(file, signal, async ({ doc, packagePath, packageBytes, paths }, reader) => {
    const book = await parseEpubPackage({
      ...reader,
      read(path, maxBytes) {
        return path === packagePath && packageBytes.length <= (maxBytes ?? Infinity)
          ? Promise.resolve(packageBytes) : reader.read(path, maxBytes);
      },
    });
    const discovery = await discoverEpubCover(reader, book, doc);
    const library = discovery.library;
    let original: Awaited<ReturnType<typeof createSafeCoverThumbnail>> | undefined;
    if (library.path && library.status === "declared") {
      const size = reader.size(library.path);
      if (size !== undefined && size <= EPUB_CONTENT_LIMITS.maxCoverBytes) {
        const bytes = await reader.read(library.path, EPUB_CONTENT_LIMITS.maxCoverBytes);
        try {
          await validateCoverPreviewPng(bytes, signal);
          original = await createSafeCoverThumbnail(bytes, library.mediaType, { signal });
        } catch {
          signal.throwIfAborted();
          original = { bytes: size, format: library.mediaType, note: "The declared cover could not be previewed safely." };
        }
      } else {
        original = { bytes: size, format: library.mediaType, note: "The embedded cover exceeds the safe preview limit." };
      }
    } else if (library.status === "ambiguous") {
      original = { note: "Conflicting cover declarations prevent a reliable preview." };
    }
    const interior = discovery.interior;
    const requiresLibraryOnly = interior.status === "complex" || interior.status === "ambiguous";
    const interiorDescription = interior.status === "simple"
      ? "This EPUB has a recognized interior cover page linked to the cover image. The review includes any planned page update."
      : requiresLibraryOnly
        ? interior.reason ?? "This EPUB has an interior cover reference that cannot be updated safely."
        : "No dedicated interior cover page was identified from the EPUB’s cover references.";
    return {
      file, doc, packagePath, paths, book, discovery, requiresLibraryOnly, interiorDescription,
      original: original && { ...original, aspect: original.width && original.height ? original.width / original.height : undefined },
    };
  });
}

export type CoverBook = Awaited<ReturnType<typeof openCoverBook>>;

export async function reviewCoverBook(source: CoverBook, cover: PreparedCoverImage, libraryOnly: boolean, signal: AbortSignal) {
  if (!source.discovery.supported) throw new EpubPackageError(source.discovery.reasons[0] ?? "This EPUB does not have a supported cover structure.");
  if (source.requiresLibraryOnly && !libraryOnly) throw new EpubPackageError("Confirm the embedded-cover-only option to keep the existing interior cover.");
  const bytes = new Uint8Array(await cover.blob.arrayBuffer());
  signal.throwIfAborted();
  const { plan, beforeInterior } = await withEditableEpub(source.file, signal, async ({ doc, packagePath }, reader) => {
    if (packagePath !== source.packagePath || !doc.isEqualNode(source.doc)) {
      throw new EpubPackageError("The EPUB package changed since inspection. Open the file again to continue.");
    }
    const plan = await planEpubCoverMutation(reader, source.book, doc, source.discovery, {
      bytes, mediaType: cover.format, width: cover.width, height: cover.height,
    }, { interior: libraryOnly ? "library-only" : "update-simple" });
    const beforeInterior = plan.expected.interior
      ? parseSafeEpubXml(await reader.read(plan.expected.interior.path, EDITABLE_EPUB_XML_LIMIT))
      : undefined;
    return { plan, beforeInterior };
  });
  const summary = [
    { label: "Embedded cover", detail: plan.summary.library === "added" ? "Add cover artwork for compatible ebook libraries." : "Replace cover artwork for compatible ebook libraries." },
    { label: "Interior cover", detail: plan.summary.interior === "updated" ? "The existing cover page will display the replacement image."
      : plan.summary.interior === "unchanged" ? "Keep the existing interior cover page and its artwork."
        : "The reading order keeps its existing pages." },
    { label: "Cover resource", detail: plan.summary.createdResource
      ? (plan.summary.retainedOldResource ? "Add a new image resource and retain the original cover image." : "Add a new image resource.")
      : "Put the replacement image at the current cover resource path." },
    { label: "Replacement image", detail: `${cover.width} × ${cover.height} px · ${cover.format === "image/jpeg" ? "JPEG" : "PNG"}` },
  ];
  return { plan, beforeInterior, cover: { width: cover.width, height: cover.height, format: cover.format }, summary };
}

export type CoverBookReview = Awaited<ReturnType<typeof reviewCoverBook>>;

function runExport(request: CoverExportRequest, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./epubCover.worker.ts", import.meta.url), { type: "module" });
  return new Promise<Extract<CoverExportReply, { ok: true }>["result"]>((resolve, reject) => {
    const expiry = setTimeout(() => fail(new EpubInspectionError("The export exceeded the time limit. Try a smaller EPUB.")), EXPORT_TIME_MS);
    const abort = () => fail(new DOMException("Export cancelled.", "AbortError"));
    function clean() {
      clearTimeout(expiry);
      signal.removeEventListener("abort", abort);
      worker.terminate();
    }
    function fail(error: Error) {
      clean();
      reject(error);
    }
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = worker.onmessageerror = () => fail(new EpubInspectionError("This browser could not run the local EPUB export."));
    worker.onmessage = ({ data }: MessageEvent<CoverExportReply>) => {
      clean();
      if (data.ok) resolve(data.result);
      else reject(new EpubInspectionError(data.message));
    };
    try {
      worker.postMessage(request, [...request.replacements, ...request.additions].map(({ bytes }) => bytes.buffer as ArrayBuffer));
    } catch {
      fail(new EpubInspectionError("This browser could not transfer the local cover data."));
    }
  });
}

export async function exportCoverBook(source: CoverBook, review: CoverBookReview, signal: AbortSignal): Promise<Blob> {
  const { plan, cover, beforeInterior } = review;
  const replacements: Array<{ path: string; bytes: Uint8Array }> = [];
  const additions: typeof replacements = [];
  if (!parseEditableEpubXml(plan.packageBytes).isEqualNode(source.doc)) {
    replacements.push({ path: plan.packagePath, bytes: plan.packageBytes.slice() });
  }
  for (const { path, bytes } of plan.writes) {
    const destination = source.paths.has(path) ? replacements : additions;
    destination.push({ path, bytes: bytes.slice() });
  }
  const result = await runExport({ file: source.file, packagePath: plan.packagePath, replacements, additions }, signal);
  signal.throwIfAborted();
  const paths = new Set([...Array.from(source.paths), ...additions.map(({ path }) => path)]);
  const path = resolveEpubPackagePath(parseEditableEpubXml(result.containerBytes), paths);
  const document = parseEditableEpubXml(result.packageBytes);
  const structure = readEditablePackageStructure(document, path, paths);
  const interiorWrite = plan.writes.find((entry) => entry.kind === "interior-cover-page");
  const interior = interiorWrite && result.resources.find((entry) => entry.path === interiorWrite.path);
  if (interiorWrite && !interior) throw new EpubPackageError("The updated interior cover page is missing.");
  const afterInterior = interior ? parseSafeEpubXml(interior.bytes) : beforeInterior;
  const verified = verifyEpubCoverMutation(source.book, source.doc, document, plan, { beforeInterior, afterInterior });
  const resource = result.resources.find(({ path }) => path === plan.expected.coverPath);
  if (!verified.valid || path !== source.packagePath || structure.version !== source.book.version || !resource) {
    throw new EpubPackageError("The modified EPUB failed its cover and package preservation checks.");
  }
  let image: ReturnType<typeof inspectSafeRasterHeader>;
  try {
    image = inspectSafeRasterHeader(resource.bytes);
  } catch {
    throw new EpubPackageError("The embedded replacement cover could not be verified.");
  }
  const extension = image.format === "image/jpeg" ? /\.jpe?g$/i : /\.png$/i;
  if (image.format !== cover.format || image.format !== plan.expected.mediaType || image.width !== cover.width || image.height !== cover.height || !extension.test(resource.path)) {
    throw new EpubPackageError("The embedded cover does not match the approved format or dimensions.");
  }
  return result.blob;
}

export function coverDownloadName(filename: string) {
  const base = filename.replace(/\.epub$/i, "").replace(/[^a-zA-Z0-9_.-]+/g, "-").slice(0, 100).replace(/^[.\-_]+|[.\-_]+$/g, "");
  return `${base || "book"}-cover-edited.epub`;
}

import JSZip from "jszip";
import {
  EpubArchiveError,
  EPUB_ARCHIVE_LIMITS,
  isSafeEpubArchiveFilePath,
  openEpubArchive,
} from "./epubArchive";

const EPUB_MIMETYPE = "application/epub+zip";
const CONTAINER_PATH = "META-INF/container.xml";
const SIGNATURE_PATH = "META-INF/signatures.xml";
const ENCRYPTION_PATH = "META-INF/encryption.xml";
const RIGHTS_PATH = "META-INF/rights.xml";
const MAX_PACKAGE_DOCUMENT_BYTES = 2 * 1024 * 1024;

export type EpubMetadataArchiveErrorCode =
  | "signed-publication"
  | "encryption-declaration"
  | "rights-management"
  | "invalid-package-path"
  | "invalid-mutation"
  | "archive-limit"
  | "invalid-archive"
  | "invalid-output-zip"
  | "entry-set-mismatch"
  | "resource-mismatch"
  | "control-document-mismatch"
  | "unsupported-browser";

const ERROR_MESSAGES: Record<EpubMetadataArchiveErrorCode, string> = {
  "signed-publication": "This EPUB has a digital signature. Editing it would invalidate the signature, so export is unavailable.",
  "encryption-declaration": "This EPUB declares encrypted resources. Editing files with encryption declarations, including font obfuscation, is unsupported.",
  "rights-management": "This EPUB contains a rights-management declaration. Editing is unsupported for this file.",
  "invalid-package-path": "The selected EPUB package document is missing or exceeds the editing limit.",
  "invalid-mutation": "The requested EPUB changes include an unsafe, conflicting, or unsupported archive path.",
  "archive-limit": "The EPUB or its exported copy exceeds a processing limit.",
  "invalid-archive": "The EPUB archive could not be verified.",
  "invalid-output-zip": "The exported EPUB archive could not be opened, so no download was generated.",
  "entry-set-mismatch": "The exported EPUB did not preserve its archive entries, so no download was generated.",
  "resource-mismatch": "An unchanged EPUB resource failed its preservation check, so no download was generated.",
  "control-document-mismatch": "The exported EPUB package or container failed its preservation check, so no download was generated.",
  "unsupported-browser": "This browser cannot verify that the exported EPUB preserved its contents.",
};

export class EpubMetadataArchiveError extends Error {
  readonly code: EpubMetadataArchiveErrorCode;

  constructor(code: EpubMetadataArchiveErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "EpubMetadataArchiveError";
    this.code = code;
  }
}

export interface EpubMetadataArchiveExport {
  blob: Blob;
  containerBytes: Uint8Array;
  packageBytes: Uint8Array;
  resources: Array<{ path: string; bytes: Uint8Array }>;
  entryCount: number;
}

export type EpubMetadataExport = EpubMetadataArchiveExport;

export interface EpubArchiveEntryMutation {
  path: string;
  bytes: Uint8Array;
}

async function digest(bytes: Uint8Array): Promise<Uint8Array> {
  if (!globalThis.crypto?.subtle) throw new EpubMetadataArchiveError("unsupported-browser");
  const result = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(result);
}

function bytesMatch(first: Uint8Array, second: Uint8Array): boolean {
  if (first.byteLength !== second.byteLength) return false;
  for (let index = 0; index < first.byteLength; index += 1) {
    if (first[index] !== second[index]) return false;
  }
  return true;
}

function assertEditableArchive(paths: readonly string[]): void {
  const normalizedPaths = new Set(paths.map((path) => path.toLowerCase()));
  if (normalizedPaths.has(SIGNATURE_PATH.toLowerCase())) {
    throw new EpubMetadataArchiveError("signed-publication");
  }
  if (normalizedPaths.has(ENCRYPTION_PATH.toLowerCase())) {
    throw new EpubMetadataArchiveError("encryption-declaration");
  }
  if (normalizedPaths.has(RIGHTS_PATH.toLowerCase())) {
    throw new EpubMetadataArchiveError("rights-management");
  }
}

export function safeEpubMetadataArchiveErrorDetails(error: unknown): {
  code: EpubMetadataArchiveErrorCode;
  message: string;
} {
  if (error instanceof EpubMetadataArchiveError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof EpubArchiveError) {
    const code = error.code === "archive-limit" ? "archive-limit" : "invalid-archive";
    return { code, message: ERROR_MESSAGES[code] };
  }
  const code = "invalid-output-zip";
  return { code, message: ERROR_MESSAGES[code] };
}

export function safeEpubMetadataArchiveErrorMessage(error: unknown): string {
  return safeEpubMetadataArchiveErrorDetails(error).message;
}

async function generateEpubBlob(
  source: Awaited<ReturnType<typeof openEpubArchive>>,
  replacements: ReadonlyMap<string, Uint8Array>,
  additions: readonly EpubArchiveEntryMutation[],
  sourcePaths: readonly string[],
  sourceDirectories: readonly string[],
): Promise<{ blob: Blob; expectedDigests: Map<string, Uint8Array>; resourcePaths: Set<string> }> {
  const expectedDigests = new Map<string, Uint8Array>();
  const zip = new JSZip();
  const directoryArchivePaths = new Set(sourceDirectories.map((path) => `${path}/`));
  const additionArchivePaths = new Set(additions.map(({ path }) => path));
  const resourcePaths = new Set<string>();
  const orderedPaths = [
    "mimetype",
    ...sourcePaths.filter((path) => path !== "mimetype"),
    ...additions.map(({ path }) => path),
    ...sourceDirectories.map((path) => `${path}/`),
  ];

  for (const path of orderedPaths) {
    if (directoryArchivePaths.has(path)) {
      zip.file(path, null, { dir: true, compression: "STORE", createFolders: false });
      continue;
    }
    if (additionArchivePaths.has(path)) continue;
    const replacementBytes = replacements.get(path);
    const outputBytes = replacementBytes ?? await source.read(path);
    expectedDigests.set(path, await digest(outputBytes));
    if (replacements.has(path)) resourcePaths.add(path);
    zip.file(path, outputBytes, {
      binary: true,
      compression: path === "mimetype" ? "STORE" : "DEFLATE",
      createFolders: false,
    });
  }
  for (const { path, bytes } of additions) {
    expectedDigests.set(path, await digest(bytes));
    resourcePaths.add(path);
    zip.file(path, bytes, { binary: true, compression: "DEFLATE", createFolders: false });
  }

  // JSZip's default forEach follows object property order, which moves integer-like
  // root paths ahead of string keys. Provide the validated archive order explicitly.
  zip.forEach = (callback) => {
    for (const path of orderedPaths) {
      const entry = zip.files[path];
      if (entry) callback(path, entry);
    }
  };

  const blob = await zip.generateAsync({
    type: "blob",
    mimeType: EPUB_MIMETYPE,
    compression: "DEFLATE",
  });
  if (blob.size > EPUB_ARCHIVE_LIMITS.maxFileBytes) {
    throw new EpubMetadataArchiveError("archive-limit");
  }
  return { blob, expectedDigests, resourcePaths };
}

function assertNoAddedPathConflicts(
  sourcePaths: readonly string[],
  sourceDirectories: readonly string[],
  additions: readonly EpubArchiveEntryMutation[],
): void {
  const existingPaths = new Set([...sourcePaths, ...sourceDirectories].map((path) => path.normalize("NFC")));
  const additionPaths = new Set<string>();
  for (const { path } of additions) {
    const normalizedPath = path.normalize("NFC");
    if (existingPaths.has(normalizedPath) || additionPaths.has(normalizedPath)) {
      throw new EpubMetadataArchiveError("invalid-mutation");
    }
    additionPaths.add(normalizedPath);
  }

  const allPaths = Array.from(existingPaths).concat(Array.from(additionPaths));
  const existingFiles = new Set(sourcePaths.map((path) => path.normalize("NFC")));
  for (const path of Array.from(additionPaths)) {
    const segments = path.split("/");
    let parent = "";
    for (const segment of segments.slice(0, -1)) {
      parent = parent ? `${parent}/${segment}` : segment;
      if (existingFiles.has(parent) || additionPaths.has(parent)) {
        throw new EpubMetadataArchiveError("invalid-mutation");
      }
    }
    if (allPaths.some((candidate) => candidate !== path && candidate.startsWith(`${path}/`))) {
      throw new EpubMetadataArchiveError("invalid-mutation");
    }
  }
}

/** Repackages explicitly selected existing replacements and new resources. */
export async function repackageEpubWithResources(
  file: Blob,
  packagePath: string,
  replacements: readonly EpubArchiveEntryMutation[],
  additions: readonly EpubArchiveEntryMutation[] = [],
): Promise<EpubMetadataArchiveExport> {
  let source: Awaited<ReturnType<typeof openEpubArchive>> | undefined = await openEpubArchive(file);
  assertEditableArchive(source.paths);

  const replacementsByPath = new Map<string, Uint8Array>();
  const replacementNames = new Set<string>();
  if (
    !source.paths.includes(packagePath) ||
    packagePath === "mimetype" ||
    packagePath.toLowerCase() === CONTAINER_PATH.toLowerCase() ||
    (source.size(packagePath) ?? MAX_PACKAGE_DOCUMENT_BYTES + 1) > MAX_PACKAGE_DOCUMENT_BYTES
  ) {
    throw new EpubMetadataArchiveError("invalid-package-path");
  }
  for (const replacement of replacements) {
    const normalized = replacement.path.normalize("NFC");
    if (
      replacement.path === packagePath &&
      (replacement.bytes.byteLength === 0 || replacement.bytes.byteLength > MAX_PACKAGE_DOCUMENT_BYTES)
    ) {
      throw new EpubMetadataArchiveError("invalid-package-path");
    }
    if (
      !source.paths.includes(replacement.path) ||
      replacement.path === "mimetype" ||
      replacement.path.toLowerCase() === CONTAINER_PATH.toLowerCase() ||
      replacement.bytes.byteLength > EPUB_ARCHIVE_LIMITS.maxEntryBytes ||
      replacementNames.has(normalized)
    ) {
      throw new EpubMetadataArchiveError("invalid-mutation");
    }
    replacementNames.add(normalized);
    replacementsByPath.set(replacement.path, replacement.bytes);
  }

  const packageReplacement = replacementsByPath.get(packagePath);
  if (packageReplacement && (packageReplacement.byteLength === 0 || packageReplacement.byteLength > MAX_PACKAGE_DOCUMENT_BYTES)) {
    throw new EpubMetadataArchiveError("invalid-package-path");
  }

  const additionNames = new Set<string>();
  for (const addition of additions) {
    const normalized = addition.path.normalize("NFC");
    if (
      !isSafeEpubArchiveFilePath(addition.path) ||
      addition.path.toLowerCase() === "mimetype" ||
      addition.path.toLowerCase() === CONTAINER_PATH.toLowerCase() ||
      addition.path.toLowerCase() === SIGNATURE_PATH.toLowerCase() ||
      addition.path.toLowerCase() === ENCRYPTION_PATH.toLowerCase() ||
      addition.path.toLowerCase() === RIGHTS_PATH.toLowerCase() ||
      addition.bytes.byteLength > EPUB_ARCHIVE_LIMITS.maxEntryBytes ||
      additionNames.has(normalized) ||
      replacementNames.has(normalized)
    ) {
      throw new EpubMetadataArchiveError("invalid-mutation");
    }
    additionNames.add(normalized);
  }

  if (source.entryCount + additions.length > EPUB_ARCHIVE_LIMITS.maxEntries) {
    throw new EpubMetadataArchiveError("archive-limit");
  }

  let outputDecompressedBytes = additions.reduce((total, addition) => total + addition.bytes.byteLength, 0);
  for (const path of source.paths) {
    const declaredSize = source.size(path);
    if (declaredSize === undefined) throw new EpubMetadataArchiveError("invalid-archive");
    outputDecompressedBytes += replacementsByPath.get(path)?.byteLength ?? declaredSize;
  }
  if (outputDecompressedBytes > EPUB_ARCHIVE_LIMITS.maxTotalDecompressedBytes) {
    throw new EpubMetadataArchiveError("archive-limit");
  }

  const sourcePathList = [...source.paths];
  const sourceDirectoryList = [...source.directoryPaths];
  const sourceEntryCount = source.entryCount;
  const additionPathList = additions.map(({ path }) => path);
  assertNoAddedPathConflicts(sourcePathList, sourceDirectoryList, additions);
  const { blob: outputBlob, expectedDigests, resourcePaths } = await generateEpubBlob(
    source,
    replacementsByPath,
    additions,
    sourcePathList,
    sourceDirectoryList,
  );
  source = undefined;
  replacementsByPath.clear();
  replacements = [];
  additions = [];

  let verified;
  try {
    verified = await openEpubArchive(outputBlob);
  } catch (error) {
    if (error instanceof EpubArchiveError && error.code === "archive-limit") {
      throw new EpubMetadataArchiveError("archive-limit");
    }
    throw new EpubMetadataArchiveError("invalid-output-zip");
  }

  assertEditableArchive(verified.paths);
  const sourcePaths = new Set(sourcePathList);
  const sourceDirectories = new Set(sourceDirectoryList);
  const newPaths = new Set(additionPathList);
  if (
    verified.paths.length !== sourcePathList.length + additionPathList.length ||
    verified.paths.some((path) => !sourcePaths.has(path) && !newPaths.has(path)) ||
    verified.directoryPaths.length !== sourceDirectoryList.length ||
    verified.directoryPaths.some((path) => !sourceDirectories.has(path)) ||
    verified.entryCount !== sourceEntryCount + additionPathList.length ||
    !verified.paths.includes(packagePath) ||
    !verified.paths.includes(CONTAINER_PATH)
  ) {
    throw new EpubMetadataArchiveError("entry-set-mismatch");
  }

  let containerBytes: Uint8Array | undefined;
  let packageBytes: Uint8Array | undefined;
  const resources: Array<{ path: string; bytes: Uint8Array }> = [];
  for (const path of verified.paths) {
    let outputBytes: Uint8Array;
    try {
      outputBytes = await verified.read(path);
    } catch (error) {
      if (error instanceof EpubArchiveError && error.code === "archive-limit") {
        throw new EpubMetadataArchiveError("archive-limit");
      }
      throw new EpubMetadataArchiveError(
        path === CONTAINER_PATH || path === packagePath ? "control-document-mismatch" : "resource-mismatch",
      );
    }
    const expectedDigest = expectedDigests.get(path);
    if (!expectedDigest || !bytesMatch(await digest(outputBytes), expectedDigest)) {
      throw new EpubMetadataArchiveError(
        path === CONTAINER_PATH || path === packagePath ? "control-document-mismatch" : "resource-mismatch",
      );
    }
    if (path === CONTAINER_PATH) containerBytes = outputBytes;
    if (path === packagePath) packageBytes = outputBytes;
    if (resourcePaths.has(path) && path !== packagePath) resources.push({ path, bytes: outputBytes });
  }

  const expectedResourceCount = Array.from(resourcePaths).filter((path) => path !== packagePath).length;
  if (resources.length !== expectedResourceCount) {
    throw new EpubMetadataArchiveError("entry-set-mismatch");
  }
  if (
    !containerBytes ||
    !packageBytes ||
    containerBytes.byteLength > MAX_PACKAGE_DOCUMENT_BYTES ||
    packageBytes.byteLength > MAX_PACKAGE_DOCUMENT_BYTES
  ) {
    throw new EpubMetadataArchiveError("control-document-mismatch");
  }

  return {
    blob: outputBlob,
    containerBytes,
    packageBytes,
    resources,
    entryCount: verified.entryCount,
  };
}

/** Backward-compatible package-only wrapper used by Project 5. */
export async function repackageEpubMetadata(
  file: Blob,
  packagePath: string,
  updatedPackageBytes: Uint8Array,
): Promise<EpubMetadataArchiveExport> {
  return repackageEpubWithResources(file, packagePath, [{ path: packagePath, bytes: updatedPackageBytes }]);
}

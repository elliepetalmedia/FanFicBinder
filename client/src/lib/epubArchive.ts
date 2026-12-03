export const EPUB_ARCHIVE_LIMITS = Object.freeze({
  maxFileBytes: 64 * 1024 * 1024,
  maxEntries: 5_000,
  maxEntryBytes: 16 * 1024 * 1024,
  maxTotalDecompressedBytes: 64 * 1024 * 1024,
  maxPathBytes: 1_024,
  maxPathDepth: 64,
  maxEntryProcessingMs: 10_000,
  maxTotalProcessingMs: 30_000,
  inputChunkBytes: 4 * 1024,
});

export type EpubArchiveErrorCode = "invalid-archive" | "archive-limit" | "unsupported-format";

const ERROR_MESSAGES: Record<EpubArchiveErrorCode, string> = {
  "invalid-archive": "The EPUB archive could not be read.",
  "archive-limit": "The EPUB exceeds a processing limit.",
  "unsupported-format": "This EPUB uses an unsupported archive feature.",
};

export class EpubArchiveError extends Error {
  readonly code: EpubArchiveErrorCode;

  constructor(code: EpubArchiveErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "EpubArchiveError";
    this.code = code;
  }
}

export interface EpubArchiveReader {
  readonly entryCount: number;
  /** Canonical archive-relative paths for regular files. Directory records are omitted. */
  readonly paths: readonly string[];
  /** Canonical archive-relative paths for explicit directory records, without trailing slashes. */
  readonly directoryPaths: readonly string[];
  /** Returns the validated central-directory size, or undefined for an unknown path. */
  size(path: string): number | undefined;
  /** Extracts one file with streaming output limits. Every emitted byte uses the aggregate budget. */
  read(path: string, maxBytes?: number): Promise<Uint8Array>;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const DESCRIPTOR_SIGNATURE = 0x08074b50;
const EOCD_FIXED_BYTES = 22;
const CENTRAL_FIXED_BYTES = 46;
const LOCAL_FIXED_BYTES = 30;
const MAX_ZIP_COMMENT_BYTES = 0xffff;

interface ArchiveEntry {
  path: string;
  directory: boolean;
  method: number;
  flags: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
  rawName: Uint8Array;
  localExtraLength: number;
  dataOffset: number;
  recordEnd: number;
}

interface LocalRange {
  start: number;
  end: number;
}

function fail(code: EpubArchiveErrorCode): never {
  throw new EpubArchiveError(code);
}

function requireRange(bytes: Uint8Array, offset: number, length: number): void {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) {
    fail("invalid-archive");
  }
}

function readUint16(view: DataView, bytes: Uint8Array, offset: number): number {
  requireRange(bytes, offset, 2);
  return view.getUint16(offset, true);
}

function readUint32(view: DataView, bytes: Uint8Array, offset: number): number {
  requireRange(bytes, offset, 4);
  return view.getUint32(offset, true);
}

function equalBytes(first: Uint8Array, second: Uint8Array): boolean {
  if (first.byteLength !== second.byteLength) return false;
  for (let i = 0; i < first.byteLength; i += 1) {
    if (first[i] !== second[i]) return false;
  }
  return true;
}

function decodeName(bytes: Uint8Array, flags: number): string {
  try {
    if (flags & 0x0800) return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    for (let index = 0; index < bytes.byteLength; index += 1) {
      const byte = bytes[index];
      if (byte > 0x7f) fail("unsupported-format");
    }
    return new TextDecoder("ascii", { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof EpubArchiveError) throw error;
    fail("invalid-archive");
  }
}

function normalizeName(name: string): { path: string; directory: boolean } {
  if (
    !name ||
    name.startsWith("/") ||
    name.includes("\\") ||
    /[\u0000-\u001f\u007f-\u009f\ufeff]/.test(name) ||
    /^[a-z]:/i.test(name)
  ) {
    fail("invalid-archive");
  }

  const directory = name.endsWith("/");
  const path = directory ? name.slice(0, -1) : name;
  const segments = path.split("/");
  if (
    !path ||
    path.length > EPUB_ARCHIVE_LIMITS.maxPathBytes ||
    segments.length > EPUB_ARCHIVE_LIMITS.maxPathDepth ||
    segments.some((segment) => !segment || segment === "." || segment === "..")
  ) {
    fail("invalid-archive");
  }
  return { path, directory };
}

/** Returns whether a new regular file can use this canonical archive path. */
export function isSafeEpubArchiveFilePath(path: string): boolean {
  try {
    const normalized = normalizeName(path);
    return !normalized.directory && normalized.path === path;
  } catch {
    return false;
  }
}

function validateExtraFields(bytes: Uint8Array, offset: number, length: number, flags: number): void {
  const end = offset + length;
  requireRange(bytes, offset, length);
  while (offset < end) {
    if (offset + 4 > end) fail("invalid-archive");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const id = readUint16(view, bytes, offset);
    const fieldLength = readUint16(view, bytes, offset + 2);
    offset += 4;
    if (offset + fieldLength > end) fail("invalid-archive");
    if (id === 0x0001) fail("unsupported-format"); // ZIP64 is outside the configured limits.
    if (id === 0x7075 && !(flags & 0x0800)) fail("unsupported-format"); // Avoid ambiguous legacy-name overrides.
    offset += fieldLength;
  }
}

function findEndOfCentralDirectory(bytes: Uint8Array, view: DataView): number {
  const earliest = Math.max(0, bytes.length - EOCD_FIXED_BYTES - MAX_ZIP_COMMENT_BYTES);
  for (let offset = bytes.length - EOCD_FIXED_BYTES; offset >= earliest; offset -= 1) {
    if (readUint32(view, bytes, offset) !== EOCD_SIGNATURE) continue;
    const commentLength = readUint16(view, bytes, offset + 20);
    if (offset + EOCD_FIXED_BYTES + commentLength === bytes.length) return offset;
  }
  fail("invalid-archive");
}

function parseCentralDirectory(bytes: Uint8Array, view: DataView, eocdOffset: number): ArchiveEntry[] {
  const diskNumber = readUint16(view, bytes, eocdOffset + 4);
  const centralDisk = readUint16(view, bytes, eocdOffset + 6);
  const entriesOnDisk = readUint16(view, bytes, eocdOffset + 8);
  const entryCount = readUint16(view, bytes, eocdOffset + 10);
  const centralSize = readUint32(view, bytes, eocdOffset + 12);
  const centralOffset = readUint32(view, bytes, eocdOffset + 16);

  if (
    diskNumber !== 0 ||
    centralDisk !== 0 ||
    entriesOnDisk !== entryCount ||
    entryCount === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    fail("unsupported-format");
  }
  if (entryCount > EPUB_ARCHIVE_LIMITS.maxEntries) fail("archive-limit");
  if (centralOffset + centralSize !== eocdOffset) fail("invalid-archive");
  requireRange(bytes, centralOffset, centralSize);

  const entries: ArchiveEntry[] = [];
  const names = new Map<string, boolean>();
  const normalizedNames = new Set<string>();
  let offset = centralOffset;
  const centralEnd = centralOffset + centralSize;

  for (let index = 0; index < entryCount; index += 1) {
    if (readUint32(view, bytes, offset) !== CENTRAL_SIGNATURE) fail("invalid-archive");
    requireRange(bytes, offset, CENTRAL_FIXED_BYTES);

    const versionNeeded = readUint16(view, bytes, offset + 6);
    const flags = readUint16(view, bytes, offset + 8);
    const method = readUint16(view, bytes, offset + 10);
    const crc32 = readUint32(view, bytes, offset + 16);
    const compressedSize = readUint32(view, bytes, offset + 20);
    const uncompressedSize = readUint32(view, bytes, offset + 24);
    const nameLength = readUint16(view, bytes, offset + 28);
    const extraLength = readUint16(view, bytes, offset + 30);
    const commentLength = readUint16(view, bytes, offset + 32);
    const diskStart = readUint16(view, bytes, offset + 34);
    const localOffset = readUint32(view, bytes, offset + 42);
    const recordLength = CENTRAL_FIXED_BYTES + nameLength + extraLength + commentLength;
    requireRange(bytes, offset, recordLength);
    if (offset + recordLength > centralEnd) fail("invalid-archive");

    if (versionNeeded > 45 || versionNeeded >= 45 || diskStart !== 0 || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      fail("unsupported-format");
    }
    if (method !== 0 && method !== 8) fail("unsupported-format");
    const allowedFlags = method === 8 ? 0x080e : 0x0808;
    if (flags & ~allowedFlags) fail("unsupported-format");
    if (compressedSize > EPUB_ARCHIVE_LIMITS.maxFileBytes) fail("archive-limit");
    if (uncompressedSize > EPUB_ARCHIVE_LIMITS.maxEntryBytes) fail("archive-limit");

    const nameStart = offset + CENTRAL_FIXED_BYTES;
    if (nameLength > EPUB_ARCHIVE_LIMITS.maxPathBytes) fail("archive-limit");
    const rawName = bytes.subarray(nameStart, nameStart + nameLength);
    validateExtraFields(bytes, nameStart + nameLength, extraLength, flags);
    const decoded = decodeName(rawName, flags);
    const normalized = normalizeName(decoded);
    const previousKind = names.get(normalized.path);
    if (previousKind !== undefined) fail("invalid-archive");
    const unicodeKey = normalized.path.normalize("NFC");
    if (normalizedNames.has(unicodeKey)) fail("invalid-archive");
    names.set(normalized.path, normalized.directory);
    normalizedNames.add(unicodeKey);

    entries.push({
      ...normalized,
      method,
      flags,
      crc32,
      compressedSize,
      uncompressedSize,
      localOffset,
      rawName,
      localExtraLength: 0,
      dataOffset: 0,
      recordEnd: 0,
    });
    offset += recordLength;
  }

  if (offset !== centralEnd) fail("invalid-archive");
  rejectFileParentConflicts(entries);
  return entries;
}

function rejectFileParentConflicts(entries: ArchiveEntry[]): void {
  const files = new Set(entries.filter((entry) => !entry.directory).map((entry) => entry.path));
  for (const entry of entries) {
    let separator = entry.path.indexOf("/");
    while (separator >= 0) {
      if (files.has(entry.path.slice(0, separator))) fail("invalid-archive");
      separator = entry.path.indexOf("/", separator + 1);
    }
  }
}

function descriptorEnd(bytes: Uint8Array, view: DataView, offset: number, entry: ArchiveEntry): number {
  const hasSignature = readUint32(view, bytes, offset) === DESCRIPTOR_SIGNATURE;
  const candidates = hasSignature ? [offset + 4, offset] : [offset];
  for (const start of candidates) {
    if (start + 12 > bytes.length) continue;
    if (
      readUint32(view, bytes, start) === entry.crc32 &&
      readUint32(view, bytes, start + 4) === entry.compressedSize &&
      readUint32(view, bytes, start + 8) === entry.uncompressedSize
    ) {
      return start + 12;
    }
  }
  fail("invalid-archive");
}

function validateLocalRecords(bytes: Uint8Array, view: DataView, entries: ArchiveEntry[], centralOffset: number): void {
  const ranges: LocalRange[] = [];
  for (const entry of entries) {
    const offset = entry.localOffset;
    requireRange(bytes, offset, LOCAL_FIXED_BYTES);
    if (readUint32(view, bytes, offset) !== LOCAL_SIGNATURE) fail("invalid-archive");

    const flags = readUint16(view, bytes, offset + 6);
    const method = readUint16(view, bytes, offset + 8);
    const crc32 = readUint32(view, bytes, offset + 14);
    const compressedSize = readUint32(view, bytes, offset + 18);
    const uncompressedSize = readUint32(view, bytes, offset + 22);
    const nameLength = readUint16(view, bytes, offset + 26);
    const extraLength = readUint16(view, bytes, offset + 28);
    const nameStart = offset + LOCAL_FIXED_BYTES;
    const dataOffset = nameStart + nameLength + extraLength;
    requireRange(bytes, nameStart, nameLength + extraLength);
    const localName = bytes.subarray(nameStart, nameStart + nameLength);
    validateExtraFields(bytes, nameStart + nameLength, extraLength, flags);
    if (!equalBytes(localName, entry.rawName) || flags !== entry.flags || method !== entry.method) fail("invalid-archive");

    const hasDescriptor = Boolean(flags & 0x0008);
    if (hasDescriptor) {
      if ((crc32 !== 0 && crc32 !== entry.crc32) || (compressedSize !== 0 && compressedSize !== entry.compressedSize) || (uncompressedSize !== 0 && uncompressedSize !== entry.uncompressedSize)) {
        fail("invalid-archive");
      }
    } else if (crc32 !== entry.crc32 || compressedSize !== entry.compressedSize || uncompressedSize !== entry.uncompressedSize) {
      fail("invalid-archive");
    }

    const dataEnd = dataOffset + entry.compressedSize;
    if (dataEnd > centralOffset) fail("invalid-archive");
    const recordEnd = hasDescriptor ? descriptorEnd(bytes, view, dataEnd, entry) : dataEnd;
    if (recordEnd > centralOffset) fail("invalid-archive");
    entry.dataOffset = dataOffset;
    entry.localExtraLength = extraLength;
    entry.recordEnd = recordEnd;
    ranges.push({ start: offset, end: recordEnd });
  }

  ranges.sort((first, second) => first.start - second.start);
  for (let index = 1; index < ranges.length; index += 1) {
    if (ranges[index].start < ranges[index - 1].end) fail("invalid-archive");
  }
}

function currentTime(): number {
  return typeof performance === "undefined" ? Date.now() : performance.now();
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let value = 0; value < table.length; value += 1) {
    let crc = value;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[value] = crc >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function throwIfExpired(deadline: number): void {
  if (currentTime() >= deadline) fail("archive-limit");
}

function concatenateInto(target: Uint8Array, source: Uint8Array, offset: number): void {
  target.set(source, offset);
}

async function yieldToEventLoop(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function createSlicedInput(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + EPUB_ARCHIVE_LIMITS.inputChunkBytes, bytes.byteLength);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
  });
}

async function extractDeflate(
  compressed: Uint8Array,
  output: Uint8Array,
  outputLimit: number,
  deadline: number,
  charge: (bytes: number) => void,
): Promise<number> {
  if (typeof DecompressionStream === "undefined") fail("unsupported-format");

  let stream: ReadableStream<Uint8Array>;
  try {
    stream = createSlicedInput(compressed).pipeThrough(new DecompressionStream("deflate-raw" as CompressionFormat));
  } catch {
    fail("unsupported-format");
  }

  const reader = stream.getReader();
  let written = 0;
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => undefined);
  }, Math.max(0, deadline - currentTime()));

  try {
    while (true) {
      const result = await reader.read();
      if (timedOut || currentTime() >= deadline) fail("archive-limit");
      if (result.done) break;
      const chunk = result.value;
      charge(chunk.byteLength);
      if (written + chunk.byteLength > outputLimit) fail("archive-limit");
      concatenateInto(output, chunk, written);
      written += chunk.byteLength;
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    if (error instanceof EpubArchiveError) throw error;
    fail("invalid-archive");
  } finally {
    clearTimeout(timeout);
  }
  return written;
}

async function extractStored(
  compressed: Uint8Array,
  output: Uint8Array,
  outputLimit: number,
  deadline: number,
  charge: (bytes: number) => void,
): Promise<number> {
  let written = 0;
  for (let offset = 0; offset < compressed.byteLength; offset += 64 * 1024) {
    throwIfExpired(deadline);
    const chunk = compressed.subarray(offset, Math.min(offset + 64 * 1024, compressed.byteLength));
    charge(chunk.byteLength);
    if (written + chunk.byteLength > outputLimit) fail("archive-limit");
    concatenateInto(output, chunk, written);
    written += chunk.byteLength;
    if (written % (1024 * 1024) < chunk.byteLength) await yieldToEventLoop();
  }
  return written;
}

export async function openEpubArchive(file: Blob): Promise<EpubArchiveReader> {
  const startedAt = currentTime();
  if (file.size > EPUB_ARCHIVE_LIMITS.maxFileBytes) fail("archive-limit");
  if (file.size < EOCD_FIXED_BYTES) fail("invalid-archive");

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    fail("invalid-archive");
  }
  throwIfExpired(startedAt + EPUB_ARCHIVE_LIMITS.maxTotalProcessingMs);

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEndOfCentralDirectory(bytes, view);
  const entries = parseCentralDirectory(bytes, view, eocdOffset);
  const centralOffset = readUint32(view, bytes, eocdOffset + 16);
  validateLocalRecords(bytes, view, entries, centralOffset);
  const fileEntries = entries.filter((entry) => !entry.directory);
  const directoryPaths = Object.freeze(entries.filter((entry) => entry.directory).map((entry) => entry.path));
  const byPath = new Map(fileEntries.map((entry) => [entry.path, entry]));
  const paths = Object.freeze(fileEntries.map((entry) => entry.path));
  let totalDecompressedBytes = 0;
  let readTail: Promise<void> = Promise.resolve();

  const archiveDeadline = startedAt + EPUB_ARCHIVE_LIMITS.maxTotalProcessingMs;
  const performRead = async (path: string, maxBytes?: number): Promise<Uint8Array> => {
    const entry = byPath.get(path);
    if (!entry) fail("invalid-archive");
    if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) {
      fail("archive-limit");
    }
    const readLimit = Math.min(maxBytes ?? EPUB_ARCHIVE_LIMITS.maxEntryBytes, EPUB_ARCHIVE_LIMITS.maxEntryBytes);
    const remainingTotal = EPUB_ARCHIVE_LIMITS.maxTotalDecompressedBytes - totalDecompressedBytes;
    const outputLimit = Math.min(readLimit, entry.uncompressedSize, remainingTotal);
    if (entry.uncompressedSize > outputLimit) fail("archive-limit");

    const deadline = Math.min(archiveDeadline, currentTime() + EPUB_ARCHIVE_LIMITS.maxEntryProcessingMs);
    throwIfExpired(deadline);
    const output = new Uint8Array(entry.uncompressedSize);
    const compressed = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
    const charge = (count: number) => {
      totalDecompressedBytes += count;
    };

    let written: number;
    if (entry.method === 0) {
      if (entry.compressedSize !== entry.uncompressedSize) fail("invalid-archive");
      written = await extractStored(compressed, output, outputLimit, deadline, charge);
    } else {
      written = await extractDeflate(compressed, output, outputLimit, deadline, charge);
    }
    if (written !== entry.uncompressedSize || crc32(output) !== entry.crc32) fail("invalid-archive");
    throwIfExpired(deadline);
    return output;
  };
  const reader: EpubArchiveReader = {
    entryCount: entries.length,
    paths,
    directoryPaths,
    size(path) {
      return byPath.get(path)?.uncompressedSize;
    },
    read(path, maxBytes) {
      const pending = readTail.then(() => performRead(path, maxBytes));
      readTail = pending.then(() => undefined, () => undefined);
      return pending;
    },
  };

  const firstEntry = [...entries].sort((first, second) => first.localOffset - second.localOffset)[0];
  if (
    !firstEntry ||
    firstEntry.path !== "mimetype" ||
    firstEntry.directory ||
    firstEntry.localOffset !== 0 ||
    firstEntry.localExtraLength !== 0 ||
    firstEntry.method !== 0 ||
    firstEntry.compressedSize !== 20 ||
    firstEntry.uncompressedSize !== 20
  ) {
    fail("invalid-archive");
  }
  const mimetype = await reader.read("mimetype", 20);
  if (new TextDecoder("ascii", { fatal: true }).decode(mimetype) !== "application/epub+zip") {
    fail("invalid-archive");
  }
  return reader;
}

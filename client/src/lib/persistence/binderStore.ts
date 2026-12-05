import type { ChapterRef, WorkManifest } from "@/lib/sources/types";
import { normalizeLanguageTag, type Chapter } from "@/lib/chapter";
import { isAo3Host, parseAo3WorkId } from "@/lib/sources/ao3";

/**
 * Browser-local binder persistence (IndexedDB, no backend).
 *
 * Everything here stays on the user's device. The module is split into
 * pure, Node-testable logic (serialize / deserialize + migrate / resume
 * diffing) and a thin native-IndexedDB wrapper that never throws: I/O
 * failures are reported as `{ ok: false }` so the app keeps working.
 */

export const PERSISTED_BINDER_VERSION = 1;

export const BINDER_DEFAULTS = {
  bookTitle: "My FanFic Binder",
  authorName: "Various Authors",
  font: "serif",
  spacing: "1.6",
  dropCaps: false,
  outputFormat: "epub",
} as const;

export type BinderOutputFormat = "epub" | "reader";

export type PersistedChapter = Chapter;

export interface PersistedCover {
  data: ArrayBuffer;
  mimeType: string;
  metadataStripped?: true;
}

export interface PersistedWorkImport {
  /** Optional only in drafts made before operation identities were stored. */
  runId?: string;
  workUrl: string;
  manifest: WorkManifest;
  status: "in-progress";
  removedChapterIds?: string[];
  retryAfter?: { chapterId: string; at: string; local?: true };
}

export interface PersistedSequence {
  runId?: string;
  pendingUrl: string;
  visitedUrls: string[];
  chaptersFetched: number;
  retryAfterAt?: string;
  retryAfterLocal?: true;
}

export interface PersistedBinder {
  version: typeof PERSISTED_BINDER_VERSION;
  id: "current";
  updatedAt: number;
  bookTitle: string;
  authorName: string;
  authors?: string[];
  language?: string;
  font: string;
  spacing: string;
  dropCaps: boolean;
  outputFormat: BinderOutputFormat;
  cover: PersistedCover | null;
  chapters: PersistedChapter[];
  ao3Import: PersistedWorkImport | null;
  sequence?: PersistedSequence | null;
}

export interface BinderDraft {
  bookTitle: string;
  authorName: string;
  authors?: string[];
  language?: string;
  font: string;
  spacing: string;
  dropCaps: boolean;
  outputFormat: BinderOutputFormat;
  coverImage: ArrayBuffer | null;
  coverMimeType: string;
  coverMetadataStripped?: boolean;
  chapters: PersistedChapter[];
  ao3Import: PersistedWorkImport | null;
  sequence?: PersistedSequence | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function savedLanguageInput(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 64) return;
  return normalizeLanguageTag(value) ?? asOptionalString(value);
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return;
  const entries = Array.from(new Set(value.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim()))));
  return entries.length > 0 ? entries : undefined;
}

function normalizeSequence(raw: unknown): PersistedSequence | null {
  if (!isRecord(raw) || !isHttpUrl(raw.pendingUrl) || typeof raw.chaptersFetched !== "number"
    || !Number.isInteger(raw.chaptersFetched) || raw.chaptersFetched < 0 || raw.chaptersFetched > 50
    || !Array.isArray(raw.visitedUrls) || raw.visitedUrls.length > 100 || !raw.visitedUrls.every(isHttpUrl)) return null;
  return {
    pendingUrl: raw.pendingUrl, chaptersFetched: raw.chaptersFetched, visitedUrls: raw.visitedUrls,
    runId: asOptionalString(raw.runId),
    retryAfterAt: retryDeadline(raw.retryAfterAt),
    ...(raw.retryAfterLocal === true ? { retryAfterLocal: true } : {}),
  };
}

function retryDeadline(value: unknown): string | undefined {
  return typeof value === "string" && /^\d{1,256}$/.test(value) ? value : undefined;
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function normalizeChapter(raw: unknown): PersistedChapter | null {
  if (!isRecord(raw)) return null;
  const title = asOptionalString(raw.title);
  const content = typeof raw.content === "string" ? raw.content : null;
  if (!title || content === null) return null;
  const wordCount = typeof raw.wordCount === "number" && Number.isFinite(raw.wordCount) && raw.wordCount >= 0
    ? Math.floor(raw.wordCount)
    : 0;
  const chapter: PersistedChapter = {
    id: asString(raw.id, `restored-${Math.floor(Math.random() * 1e9)}`),
    title,
    content,
    wordCount,
  };
  const sourceUrl = asOptionalString(raw.sourceUrl);
  if (sourceUrl) chapter.sourceUrl = sourceUrl;
  const language = normalizeLanguageTag(raw.language);
  if (language) chapter.language = language;
  if (isRecord(raw.ao3Source)) {
    const workId = asOptionalString(raw.ao3Source.workId);
    const chapterId = asOptionalString(raw.ao3Source.chapterId);
    if (workId && chapterId) chapter.ao3Source = { workId, chapterId };
  }
  return chapter;
}

function normalizeCover(raw: unknown): PersistedCover | null {
  if (!isRecord(raw)) return null;
  if (!(raw.data instanceof ArrayBuffer)) return null;
  const cover: PersistedCover = {
    data: raw.data,
    mimeType: asString(raw.mimeType, "image/jpeg"),
  };
  if (raw.metadataStripped === true) cover.metadataStripped = true;
  return cover;
}

function normalizeChapterRef(raw: unknown, index: number): ChapterRef | null {
  if (!isRecord(raw)) return null;
  const id = asOptionalString(raw.id);
  const url = isHttpUrl(raw.url) ? raw.url : null;
  const title = asOptionalString(raw.title);
  if (!id || !url || !title) return null;
  const order = typeof raw.order === "number" && Number.isFinite(raw.order) ? raw.order : index + 1;
  return { id, url, title, order };
}

function normalizeManifest(raw: unknown): WorkManifest | null {
  if (!isRecord(raw) || !isRecord(raw.metadata)) return null;
  const title = asOptionalString(raw.metadata.title);
  if (!title) return null;
  const chapters = Array.isArray(raw.chapters)
    ? raw.chapters
        .map((entry, index) => normalizeChapterRef(entry, index))
        .filter((entry): entry is ChapterRef => entry !== null)
    : [];
  if (chapters.length === 0) return null;
  return {
    metadata: {
      title,
      author: asString(raw.metadata.author, "Unknown Author"),
      sourceUrl: isHttpUrl(raw.metadata.sourceUrl) ? raw.metadata.sourceUrl : "",
      workId: asOptionalString(raw.metadata.workId),
      authors: stringList(raw.metadata.authors),
      language: normalizeLanguageTag(raw.metadata.language),
    },
    chapters,
  };
}

function normalizeWorkImport(raw: unknown): PersistedWorkImport | null {
  if (!isRecord(raw)) return null;
  if (!isHttpUrl(raw.workUrl)) return null;
  const manifest = normalizeManifest(raw.manifest);
  if (!manifest) return null;
  const workId = manifest.metadata.workId ?? (isAo3Host(raw.workUrl) ? parseAo3WorkId(raw.workUrl) : null);
  if (workId) manifest.metadata.workId = workId;
  const retry = isRecord(raw.retryAfter) ? raw.retryAfter : null;
  const retryAt = retryDeadline(retry?.at);
  return {
    workUrl: raw.workUrl, manifest, status: "in-progress",
    runId: asOptionalString(raw.runId), removedChapterIds: stringList(raw.removedChapterIds),
    retryAfter: retryAt && typeof retry?.chapterId === "string"
      ? { chapterId: retry.chapterId, at: retryAt, ...(retry.local === true ? { local: true } : {}) }
      : undefined,
  };
}

/** Build a versioned snapshot from live binder state. Pure. */
export function serializeBinder(draft: BinderDraft): PersistedBinder {
  return {
    version: PERSISTED_BINDER_VERSION,
    id: "current",
    updatedAt: Date.now(),
    bookTitle: draft.bookTitle,
    authorName: draft.authorName,
    authors: stringList(draft.authors),
    language: savedLanguageInput(draft.language),
    font: draft.font || BINDER_DEFAULTS.font,
    spacing: draft.spacing || BINDER_DEFAULTS.spacing,
    dropCaps: draft.dropCaps,
    outputFormat: draft.outputFormat === "reader" ? "reader" : "epub",
    cover: draft.coverImage ? {
      data: draft.coverImage,
      mimeType: draft.coverMimeType || "image/jpeg",
      ...(draft.coverMetadataStripped ? { metadataStripped: true as const } : {}),
    } : null,
    chapters: draft.chapters
      .map(normalizeChapter)
      .filter((chapter): chapter is PersistedChapter => chapter !== null),
    ao3Import: draft.ao3Import ? normalizeWorkImport(draft.ao3Import) : null,
    sequence: normalizeSequence(draft.sequence),
  };
}

export interface DeserializeResult {
  snapshot: PersistedBinder | null;
  /** True when stored data targets a newer schema this client must not overwrite. */
  newerVersion: boolean;
}

/**
 * Validate + migrate stored state. Never throws: garbage and unknown shapes
 * yield `{ snapshot: null }`, newer schema versions set `newerVersion`.
 */
export function deserializeBinder(raw: unknown): DeserializeResult {
  if (!isRecord(raw)) return { snapshot: null, newerVersion: false };
  if (typeof raw.version === "number" && raw.version > PERSISTED_BINDER_VERSION) {
    return { snapshot: null, newerVersion: true };
  }

  const chapters = Array.isArray(raw.chapters)
    ? raw.chapters
        .map(normalizeChapter)
        .filter((chapter): chapter is PersistedChapter => chapter !== null)
    : [];
  const outputFormat = raw.outputFormat === "reader" ? "reader" : "epub";
  const updatedAt = typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now();

  return {
    snapshot: {
      version: PERSISTED_BINDER_VERSION,
      id: "current",
      updatedAt,
      bookTitle: typeof raw.bookTitle === "string" ? raw.bookTitle : BINDER_DEFAULTS.bookTitle,
      authorName: typeof raw.authorName === "string" ? raw.authorName : BINDER_DEFAULTS.authorName,
      authors: stringList(raw.authors),
      language: savedLanguageInput(raw.language),
      font: asString(raw.font, BINDER_DEFAULTS.font),
      spacing: asString(raw.spacing, BINDER_DEFAULTS.spacing),
      dropCaps: raw.dropCaps === true,
      outputFormat,
      cover: normalizeCover(raw.cover),
      chapters,
      ao3Import: normalizeWorkImport(raw.ao3Import),
      sequence: normalizeSequence(raw.sequence),
    },
    newerVersion: false,
  };
}

/**
 * Append an imported chapter unless its stable source URL is already present.
 * Chapters without a source URL always append (preserves manual entries).
 */
export function appendUniqueChapter(
  chapters: PersistedChapter[],
  item: { title: string; content: string; wordCount: number; sourceUrl?: string },
): { chapters: PersistedChapter[]; added: boolean } {
  if (item.sourceUrl) {
    const duplicate = chapters.some((chapter) => chapter.sourceUrl === item.sourceUrl);
    if (duplicate) return { chapters, added: false };
  }
  const next: PersistedChapter = {
    id: `${Date.now().toString()}-${Math.floor(Math.random() * 1e6)}`,
    title: item.title,
    content: item.content,
    wordCount: item.wordCount,
  };
  if (item.sourceUrl) next.sourceUrl = item.sourceUrl;
  return { chapters: [...chapters, next], added: true };
}

/** Manifest entries whose URLs are not yet in the binder, in manifest order. Pure. */
export function getRemainingChapters(manifest: WorkManifest, existingUrls: Iterable<string>): ChapterRef[] {
  const known = new Set(existingUrls);
  return manifest.chapters.filter((chapter) => !known.has(chapter.url));
}

export function collectSourceUrls(chapters: Array<{ sourceUrl?: string }>): Set<string> {
  const urls = new Set<string>();
  for (const chapter of chapters) {
    if (chapter.sourceUrl) urls.add(chapter.sourceUrl);
  }
  return urls;
}

// --- Thin native-IndexedDB wrapper (browser only; never throws) ---

const DB_NAME = "fanficbinder";
const DB_STORE = "binder";
const DB_KEY = "current";
const DATABASE_VERSION = 2;
const RECORD_VERSION = 2;

interface DraftRecord {
  storageVersion: typeof RECORD_VERSION;
  revision: string;
  snapshot: PersistedBinder | null;
}

// null identifies the pre-revision slot (including a legacy v1 draft).
type Revision = string | null;

function readCurrent(raw: unknown): { revision: Revision; snapshot: PersistedBinder | null; newerVersion: boolean } {
  const unreadable = { revision: null, snapshot: null, newerVersion: true } as const;
  if (raw == null) return { revision: null, snapshot: null, newerVersion: false };
  if (!isRecord(raw)) return unreadable;
  if ("storageVersion" in raw) {
    if (raw.storageVersion !== RECORD_VERSION || typeof raw.revision !== "string"
      || (raw.snapshot !== null && (!isRecord(raw.snapshot) || raw.snapshot.version !== PERSISTED_BINDER_VERSION))) {
      return unreadable;
    }
    return { revision: raw.revision, ...deserializeBinder(raw.snapshot) };
  }
  const legacy = raw.version === undefined && (Array.isArray(raw.chapters) || typeof raw.bookTitle === "string");
  if (raw.version !== PERSISTED_BINDER_VERSION && !legacy) return unreadable;
  return { revision: null, ...deserializeBinder(raw) };
}

export type PersistResult = { ok: true; revision: string } | { ok: false; reason: string };

export type LoadResult =
  | { ok: true; snapshot: PersistedBinder | null; newerVersion: boolean; revision: Revision }
  | { ok: false; reason: string };

export function isPersistenceAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Local storage request failed."));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE);
      }
    };
    let blocked = false;
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open local binder storage."));
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Local binder storage is blocked by another tab."));
    };
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(DB_STORE, mode);
    const complete = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error("Local binder storage transaction was aborted."));
    });
    const [result] = await Promise.all([fn(transaction.objectStore(DB_STORE)), complete]);
    return result;
  } finally {
    db.close();
  }
}
function toReason(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Local binder storage is unavailable in this browser.";
}

async function replaceBinderSnapshot(snapshot: PersistedBinder | null, expected: Revision | undefined): Promise<PersistResult> {
  if (!isPersistenceAvailable()) return { ok: false, reason: "Local binder storage is unavailable in this browser." };
  if (expected === undefined) return { ok: false, reason: "Read the saved binder before changing it." };
  try {
    return await withStore("readwrite", (store) => new Promise<PersistResult>((resolve, reject) => {
      const read = store.get(DB_KEY);
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        const current = readCurrent(read.result);
        if (current.newerVersion) {
          resolve({ ok: false, reason: "This browser has a saved binder in an unsupported format." });
          return;
        }
        if (current.revision !== expected) {
          resolve({ ok: false, reason: "Another tab changed the saved binder. Your edits are still open in this tab." });
          return;
        }
        try {
          const revision = crypto.randomUUID();
          const record: DraftRecord = { storageVersion: RECORD_VERSION, revision, snapshot };
          void requestToPromise(store.put(record, DB_KEY)).then(() => resolve({ ok: true, revision }), reject);
        } catch (error) {
          reject(error);
        }
      };
    }));
  } catch (error) {
    return { ok: false, reason: toReason(error) };
  }
}

export function saveBinderSnapshot(snapshot: PersistedBinder, expected?: Revision): Promise<PersistResult> {
  return replaceBinderSnapshot(snapshot, expected);
}

export async function loadBinderSnapshot(): Promise<LoadResult> {
  if (!isPersistenceAvailable()) return { ok: false, reason: "Local binder storage is unavailable in this browser." };
  try {
    const raw = await withStore("readonly", (store) => requestToPromise(store.get(DB_KEY)));
    return { ok: true, ...readCurrent(raw) };
  } catch (error) {
    return { ok: false, reason: toReason(error) };
  }
}

export function clearBinderSnapshot(expected?: Revision): Promise<PersistResult> {
  return replaceBinderSnapshot(null, expected);
}

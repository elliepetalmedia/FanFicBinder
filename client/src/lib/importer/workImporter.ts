import {
  detectAo3AccessGate,
  discoverAo3Manifest,
  extractAo3ChapterSections,
  isAo3Host,
  normalizeAo3WorkUrl,
  parseAo3Chapter,
  parseAo3ChapterId,
  parseAo3Metadata,
  parseAo3WorkId,
} from "@/lib/sources/ao3";
import { ProxyFetchError } from "@/lib/fetch/proxyContract";
import type { WorkManifest } from "@/lib/sources/types";

export interface WorkImportProgress {
  completed: number;
  total: number;
  currentTitle: string;
  currentUrl: string;
}

export interface ImportedWorkChapter {
  chapterId: string;
  title: string;
  content: string;
  sourceUrl: string;
  language?: string;
}

export interface FailedChapter {
  url: string;
  title: string;
  error: string;
}

export interface WorkImportOutcome {
  imported: ImportedWorkChapter[];
  failed: FailedChapter[];
  cancelled: boolean;
  paused: boolean;
  retryAfter?: { chapterId: string; at: string; local?: true };
}

export interface HtmlFetchResponse {
  content: string;
  effectiveUrl: string;
}

export type HtmlFetchResult = string | HtmlFetchResponse;
export type HtmlFetcher = (url: string) => Promise<HtmlFetchResult>;

export interface WorkImportOptions {
  signal?: AbortSignal;
  onProgress?: (progress: WorkImportProgress) => void;
  /**
   * Called immediately after each chapter imports successfully, so callers
   * can append it to visible state (and persistence) before the run ends.
   */
  onChapter?: (chapter: ImportedWorkChapter) => void | Promise<void>;
  /** Canonical chapter URLs already in the binder; these are skipped. */
  existingUrls?: Set<string> | string[];
  /** Stable source chapter IDs already present or explicitly removed for this run. */
  skippedChapterIds?: ReadonlySet<string>;
  retryAfter?: { chapterId: string; at: string; local?: true };
  onRetryDeadline?: (chapterId: string, at: string, local?: true) => void;
  /** Optional pause between chapter requests. The shared fetch layer handles default pacing. */
  delayMs?: number;
  maxRetries?: number;
}

const DEFAULT_DELAY_MS = 0;
const DEFAULT_MAX_RETRIES = 3;
const MAX_AUTOMATIC_RETRY_WAIT_MS = 10_000;

function validateEffectiveAo3Url(effectiveUrl: string, workId: string): void {
  try {
    const parsed = new URL(effectiveUrl);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password ||
      !isAo3Host(effectiveUrl) ||
      parseAo3WorkId(effectiveUrl) !== workId
    ) {
      throw new Error();
    }
  } catch {
    throw new Error("The AO3 URL does not match the requested work.");
  }
}

function retryWaitMs(at: string): number | null {
  if (!/^\d{1,256}$/.test(at)) return null;
  const remaining = BigInt(at) - BigInt(Math.floor(Date.now()));
  if (remaining <= BigInt(0)) return 0;
  if (remaining > BigInt(Number.MAX_SAFE_INTEGER)) return Number.POSITIVE_INFINITY;
  return Number(remaining);
}

class ImportWaitBudgetError extends Error {
  constructor(message: string, readonly retryAfter?: { chapterId: string; at: string; local?: true }) {
    super(message);
  }
}

interface RetryWaitBudget {
  waitedMs: number;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Import cancelled.", "AbortError");
  }
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException ? error.name === "AbortError" : error instanceof Error && error.message === "Import cancelled."
  );
}

export function isRetryableImportError(error: unknown): boolean {
  return error instanceof ProxyFetchError && error.kind !== "permanent";
}

function backoffMs(attempt: number): number {
  return Math.min(10000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 500);
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    throwIfAborted(signal);
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Import cancelled.", "AbortError"));
    };
    if (signal?.aborted) {
      clearTimeout(timer);
      reject(new DOMException("Import cancelled.", "AbortError"));
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchWithRetry(
  url: string,
  fetchHtml: HtmlFetcher,
  options: WorkImportOptions,
  chapterId: string,
  waitBudget: RetryWaitBudget,
): Promise<HtmlFetchResult> {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    throwIfAborted(options.signal);
    try {
      return await fetchHtml(url);
    } catch (error) {
      lastError = error;
      if (isAbortError(error)) throw error;
      const retryable = isRetryableImportError(error);
      const hasAttemptsLeft = attempt < maxRetries;
      if (!retryable) throw error;

      const retryAfterAt = error instanceof ProxyFetchError ? error.retryAfterAt : undefined;
      const local = error instanceof ProxyFetchError && error.kind === "local_rate_limit" ? true as const : undefined;
      const deadline = retryAfterAt ? { chapterId, at: retryAfterAt, ...(local ? { local } : {}) } : undefined;
      if (deadline) options.onRetryDeadline?.(chapterId, deadline.at, local);
      if (!hasAttemptsLeft) {
        if (deadline) {
          throw new ImportWaitBudgetError(
            "The source asked us to wait before retrying. Resume this import after the displayed retry time.",
            deadline,
          );
        }
        throw error;
      }

      const retryDelay = deadline
        ? retryWaitMs(deadline.at) ?? Number.POSITIVE_INFINITY
        : error instanceof ProxyFetchError && error.retryAfterMs !== null
          ? error.retryAfterMs
          : backoffMs(attempt);
      if (!Number.isFinite(retryDelay) || retryDelay > MAX_AUTOMATIC_RETRY_WAIT_MS - waitBudget.waitedMs) {
        throw new ImportWaitBudgetError(
          "The source asked us to wait longer than this import can stay active. The remaining chapters are saved for Resume Import.",
          deadline,
        );
      }
      await abortableDelay(retryDelay, options.signal);
      waitBudget.waitedMs += retryDelay;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Failed to fetch chapter.");
}

function toExistingSet(existing?: Set<string> | string[]): Set<string> {
  if (!existing) return new Set();
  return existing instanceof Set ? new Set(existing) : new Set(existing);
}

function describeGateError(gate: "login-required" | "adult-consent" | "not-found", url: string): Error {
  if (gate === "login-required") {
    return new Error(
      `This AO3 work (${url}) requires an AO3 login or is restricted. FanFicBinder only supports publicly accessible works. ` +
        "Open the chapter in your browser and use Manual Entry instead.",
    );
  }
  if (gate === "adult-consent") {
    return new Error(
      "This AO3 work shows an adult-content warning that could not be confirmed automatically. " +
        "Open it once in your browser, then try again, or use Manual Entry.",
    );
  }
  return new Error("That AO3 work was not found. Check the URL and try again.");
}

/**
 * Fetch the work page and build a deterministic chapter manifest.
 * Falls back to a single-chapter manifest when the page has chapter content
 * but no recognizable chapter index.
 */
export async function fetchAo3WorkManifest(workUrl: string, fetchHtml: HtmlFetcher, signal?: AbortSignal): Promise<WorkManifest> {
  const canonical = normalizeAo3WorkUrl(workUrl);
  const workId = parseAo3WorkId(canonical) ?? "";
  throwIfAborted(signal);

  const result = await fetchHtml(canonical);
  throwIfAborted(signal);
  if (typeof result !== "string") validateEffectiveAo3Url(result.effectiveUrl, workId);
  const html = typeof result === "string" ? result : result.content;
  const effectiveUrl = typeof result === "string" ? canonical : result.effectiveUrl;

  const gate = detectAo3AccessGate(html);
  if (gate) throw describeGateError(gate, canonical);

  const { manifest, incomplete } = discoverAo3Manifest(html, effectiveUrl);
  if (manifest) return manifest;
  if (incomplete) {
    throw new Error("AO3 shows this work has multiple chapters, but its chapter list could not be verified. Use Fetch Chapter for one chapter or Manual Entry.");
  }
  const single = parseAo3Chapter(html, workId);
  const meta = parseAo3Metadata(html);
  if (single) {
    const chapterTitle = single.title !== "Unknown Chapter"
      ? single.title
      : meta?.title || "AO3 Work " + workId;
    const chapterId = parseAo3ChapterId(effectiveUrl, workId);
    if (chapterId && single.chapterId && chapterId !== single.chapterId) {
      throw new Error("AO3 returned a chapter that does not match its URL. Try the chapter URL again or use Manual Entry.");
    }
    return {
      metadata: {
        title: meta?.title || `AO3 Work ${workId}`,
        author: meta?.author || "Unknown Author",
        ...(meta ? { authors: meta.authors } : {}),
        ...(meta?.language ? { language: meta.language } : {}),
        workId,
        sourceUrl: canonical,
      },
      chapters: [
        {
          id: single.chapterId ?? chapterId ?? `work-${workId}`,
          url: chapterId ? effectiveUrl : canonical,
          title: chapterTitle,
          order: 1,
        },
      ],
    };
  }

  throw new Error(
    "No chapter list was found on that AO3 page. It may be restricted, or AO3 changed its layout. " +
      "Try fetching a single chapter URL, or use Manual Entry.",
  );
}

/**
 * Import every chapter in a manifest, sequentially and politely.
 *
 * - No parallel requests (sequential by design).
 * - Already-imported URLs are skipped, never duplicated.
 * - Successfully imported chapters are returned even when later chapters
 *   fail or the import is cancelled.
 */
export async function importAo3WorkChapters(
  manifest: WorkManifest,
  fetchHtml: HtmlFetcher,
  options: WorkImportOptions = {},
): Promise<WorkImportOutcome> {
  const workId = manifest.metadata.workId ?? parseAo3WorkId(manifest.metadata.sourceUrl);
  if (!workId) throw new Error("The AO3 manifest is missing a verifiable work ID.");
  const existing = toExistingSet(options.existingUrls);
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const imported: ImportedWorkChapter[] = [];
  const failed: FailedChapter[] = [];
  const seenInRun = new Set<string>(existing);
  const retryWaitBudget: RetryWaitBudget = { waitedMs: 0 };

  // Fast path: if the manifest page itself was a full-work response already
  // fetched by the caller it can pass bodies via fetchHtml returning the same
  // HTML; the per-chapter loop below still guarantees correct ordering.

  for (let index = 0; index < manifest.chapters.length; index++) {
    const ref = manifest.chapters[index];
    if (options.signal?.aborted) return { imported, failed, cancelled: true, paused: false };
    validateEffectiveAo3Url(ref.url, workId);

    if (seenInRun.has(ref.url) || options.skippedChapterIds?.has(ref.id)) {
      options.onProgress?.({
        completed: imported.length,
        total: manifest.chapters.length,
        currentTitle: "Skipped for this run: " + ref.title,
        currentUrl: ref.url,
      });
      continue;
    }

    options.onProgress?.({
      completed: imported.length,
      total: manifest.chapters.length,
      currentTitle: ref.title,
      currentUrl: ref.url,
    });

    if (options.retryAfter?.chapterId === ref.id) {
      const retryDelay = retryWaitMs(options.retryAfter.at);
      if (retryDelay === null || retryDelay > MAX_AUTOMATIC_RETRY_WAIT_MS - retryWaitBudget.waitedMs) {
        failed.push({
          url: ref.url,
          title: ref.title,
          error: "The saved Retry-After time is still pending or could not be verified. Resume Import after it passes.",
        });
        return { imported, failed, cancelled: false, paused: true, retryAfter: options.retryAfter };
      }
      if (retryDelay > 0) {
        try {
          await abortableDelay(retryDelay, options.signal);
          retryWaitBudget.waitedMs += retryDelay;
        } catch (error) {
          if (isAbortError(error)) return { imported, failed, cancelled: true, paused: false };
          throw error;
        }
      }
    }

    try {
      const fetched = await fetchWithRetry(ref.url, fetchHtml, options, ref.id, retryWaitBudget);
      throwIfAborted(options.signal);
      const html = typeof fetched === "string" ? fetched : fetched.content;
      const effectiveUrl = typeof fetched === "string" ? ref.url : fetched.effectiveUrl;
      validateEffectiveAo3Url(effectiveUrl, workId);

      const gate = detectAo3AccessGate(html);
      if (gate) throw describeGateError(gate, ref.url);

      const sections = extractAo3ChapterSections(html, workId);
      const identifiedSections = sections.filter((section) => section.chapterId !== null);
      const matchingSections = identifiedSections.filter((section) => section.chapterId === ref.id);
      let section = matchingSections.length === 1 ? matchingSections[0] : undefined;
      if (!section && identifiedSections.length === 0 && sections.length === 1) {
        const responseChapterId = effectiveUrl.match(/\/chapters\/(\d+)(?:[/?#]|$)/i)?.[1];
        if (responseChapterId === ref.id || manifest.chapters.length === 1) section = sections[0];
      }
      if (!section) {
        throw new Error(
          "The AO3 response did not contain a verifiable match for chapter " + ref.id +
            ". Resume the import to retry this chapter.",
        );
      }

      const content = section.content;
      const title = section.title && section.title !== "Unknown Chapter" ? section.title : ref.title;
      if (!content) {
        throw new Error("No readable chapter text was found. The chapter may be restricted; use Manual Entry for it.");
      }

      const chapter: ImportedWorkChapter = {
        chapterId: ref.id,
        title,
        content,
        sourceUrl: effectiveUrl,
        ...(manifest.metadata.language ? { language: manifest.metadata.language } : {}),
      };
      await options.onChapter?.(chapter);
      throwIfAborted(options.signal);
      imported.push(chapter);
      seenInRun.add(ref.url);
      options.onProgress?.({
        completed: imported.length,
        total: manifest.chapters.length,
        currentTitle: title,
        currentUrl: ref.url,
      });
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted) {
        return { imported, failed, cancelled: true, paused: false };
      }
      const message = error instanceof Error ? error.message : "Unknown error";
      failed.push({ url: ref.url, title: ref.title, error: message });
      if (error instanceof ImportWaitBudgetError) {
        return {
          imported,
          failed,
          cancelled: false,
          paused: true,
          ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
        };
      }
    }

    if (index < manifest.chapters.length - 1) {
      try {
        await abortableDelay(delayMs, options.signal);
      } catch (error) {
        if (isAbortError(error)) return { imported, failed, cancelled: true, paused: false };
        throw error;
      }
    }
  }
  return { imported, failed, cancelled: options.signal?.aborted ?? false, paused: false };

}

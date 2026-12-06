import { Readability } from "@mozilla/readability";
import { getAutomatedFetchRestriction } from "@shared/automated-source-policy";
import { normalizeLanguageTag, plainTextToChapterContent } from "../chapter";
import { pruneHiddenContent } from "../content/visibility";
import { isAo3ChapterSourceUrl, isAo3Host, parseAo3ChapterResponse, parseAo3Metadata } from "../sources/ao3";
import {
  classifyProxyFailure,
  createProxyPacer,
  parseRetryAfter,
  parseRetryAfterDeadline,
  ProxyFetchError,
  type ProxyFailureKind,
} from "./proxyContract";

type ReadabilityArticle = NonNullable<ReturnType<Readability["parse"]>>;

const waitForProxyRequest = createProxyPacer();

export interface FetchChapterResult {
  title: string;
  content: string;
  nextUrl?: string | null;
  effectiveUrl?: string;
  language?: string;
}

export interface ProxyContent {
  content: string;
  effectiveUrl: string;
  sourceKind: "html" | "plain-text";
}

export interface FetchChapterSequenceCheckpoint {
  pendingUrl: string;
  visitedUrls: string[];
  chaptersFetched: number;
  retryAfterAt?: string;
  retryAfterLocal?: true;
}

export interface FetchChapterSequenceOptions {
  firstUrl?: string;
  initialState?: FetchChapterSequenceCheckpoint;
  signal?: AbortSignal;
  fetchChapter: (url: string, signal?: AbortSignal) => Promise<FetchChapterResult>;
  onChapter?: (chapter: FetchChapterResult & { sourceUrl: string; effectiveUrl: string }) => void | Promise<void>;
  onProgress?: (progress: { chaptersFetched: number; currentUrl: string }) => void;
  onCheckpoint?: (checkpoint: FetchChapterSequenceCheckpoint) => void;
  onRetryDeadline?: (pendingUrl: string, retryAfterAt: string, local?: true) => void;
}

export interface FetchChapterSequenceOutcome {
  imported: Array<FetchChapterResult & { sourceUrl: string; effectiveUrl: string }>;
  checkpoint: FetchChapterSequenceCheckpoint;
  stopReason: "complete" | "cycle" | "limit" | "cancelled" | "invalid-next" | "paused";
}

const GENERIC_CHAPTER_LIMIT = 50;
const MAX_SEQUENCE_RETRY_WAIT_MS = 60_000;
const MAX_SEQUENCE_RETRIES = 3;

function retryBackoffMs(attempt: number): number {
  return Math.min(10_000, 1_000 * 2 ** attempt);
}

function retryDeadline(error: ProxyFetchError, attempt: number): string {
  return error.retryAfterAt ?? String(Date.now() + (error.retryAfterMs ?? retryBackoffMs(attempt)));
}

function waitForSequenceRetry(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException("The request was cancelled.", "AbortError"));
  if (milliseconds <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("The request was cancelled.", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function validateFetchUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Enter a valid URL that starts with http:// or https://.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only HTTP and HTTPS URLs can be fetched.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs containing credentials cannot be fetched.");
  }
  return parsed;
}

function validateAutomatedFetchUrl(url: string): URL {
  const parsed = validateFetchUrl(url);
  const restriction = getAutomatedFetchRestriction(parsed);
  if (restriction) throw new ProxyFetchError(restriction, 403, "permanent", null);
  return parsed;
}

async function readProxyError(response: Response): Promise<{ message: string; kind: ProxyFailureKind }> {
  const contentType = response.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    const data = await response.json().catch(() => null);
    if (data && typeof data.error === "string") {
      return { message: data.error, kind: classifyProxyFailure(response.status, data.kind) };
    }
  }

  return {
    message: response.statusText || `HTTP ${response.status}`,
    kind: classifyProxyFailure(response.status, null),
  };
}

export function restoreProxyRetryDeadline(url: string, deadline: string, local?: true): void {
  waitForProxyRequest.deferUntil(url, local ? "local_rate_limit" : "upstream_rate_limit", deadline);
}

export async function fetchViaFirstPartyProxy(
  url: string,
  options: { signal?: AbortSignal; maxPacerWaitMs?: number } = {},
): Promise<ProxyContent> {
  const parsed = validateAutomatedFetchUrl(url);
  const proxyTarget = new URL(parsed);
  proxyTarget.hash = "";
  await waitForProxyRequest(proxyTarget.toString(), options.signal, options.maxPacerWaitMs ?? 10_000);
  const response = await fetch(`/api/proxy?url=${encodeURIComponent(proxyTarget.toString())}`, {
    signal: options.signal,
  });

  if (!response.ok) {
    const failure = await readProxyError(response);
    const retryAfter = response.headers.get("retry-after");
    const retryAfterMs = failure.kind === "permanent" ? null : parseRetryAfter(retryAfter);
    const rateLimited = response.status === 429 && failure.kind !== "permanent";
    const retryAfterAt = failure.kind === "permanent"
      ? undefined
      : parseRetryAfterDeadline(retryAfter) ?? (rateLimited ? String(Date.now() + 60_000) : undefined);
    if (retryAfterAt) waitForProxyRequest.deferUntil(proxyTarget.toString(), failure.kind, retryAfterAt);
    throw new ProxyFetchError(
      failure.message,
      response.status,
      failure.kind,
      retryAfterMs ?? (rateLimited ? 60_000 : null),
      retryAfterAt,
    );
  }

  const text = await response.text();
  if (!text.trim()) {
    throw new Error("The source page returned no readable content.");
  }

  const sourceKind = response.headers.get("x-source-kind");
  const validatedSourceKind = sourceKind === "plain-text" ? "plain-text" : "html";
  if (validatedSourceKind === "html" && text.includes('src="/src/main.tsx"')) {
    throw new Error("The local proxy is not available. Run the full dev server or deploy the Netlify function.");
  }

  const sourceUrl = response.headers.get("x-source-url");
  if (!sourceUrl) {
    throw new Error("The proxy did not report the resolved source URL. Refresh the app and try again.");
  }
  const effectiveUrl = validateAutomatedFetchUrl(sourceUrl);
  effectiveUrl.hash = "";
  return {
    content: text,
    effectiveUrl: effectiveUrl.toString(),
    // Older adapters sent HTML or text in the same inert transport without identifying which.
    // Missing or unknown kinds use the historical sanitized HTML extraction for compatibility.
    // Literal plain-text fidelity is not guaranteed until both versions support this header.
    sourceKind: validatedSourceKind,
  };
}

function fallbackArticle(doc: Document, title: string, content: string): ReadabilityArticle {
  return {
    title,
    content,
    textContent: content.replace(/<[^>]*>/g, " "),
    length: content.length,
    excerpt: "",
    byline: "",
    dir: doc.dir || "",
    siteName: "",
    lang: doc.documentElement.lang || "en",
    publishedTime: null,
  };
}

/**
 * Generic fallback extraction for ordinary readable pages.
 *
 * Source-specific selectors (e.g. AO3) live in the source-adapter layer
 * (`@/lib/sources`) and must not be added here.
 */
export function findFallbackContent(doc: Document): string {
  const articleTag =
    doc.querySelector("article") ||
    doc.querySelector("main") ||
    doc.querySelector(".content") ||
    doc.querySelector("#content");

  return articleTag?.innerHTML || "";
}

/**
 * Generic next-chapter guessing for ordinary readable pages.
 *
 * AO3 whole-work imports use a deterministic chapter manifest instead
 * (`@/lib/importer/workImporter`) and must not rely on this traversal.
 */
export function findNextChapterUrl(doc: Document): string | null {
  const links = Array.from(doc.querySelectorAll("a"));
  for (const link of links) {
    const text = (link.textContent || "").trim().toLowerCase();

    if (text.includes("work") || text.includes("series") || text.includes("book") || text.includes("volume")) {
      continue;
    }

    if (text === "next" || text === "next chapter" || text === "next >" || text === ">") {
      return link.href;
    }
  }

  return null;
}

function sourceHostMatches(url: URL, domain: string): boolean {
  return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
}

function plainTextTitle(sourceUrl: string): string {
  const parsed = new URL(sourceUrl);
  const segment = parsed.pathname.split("/").filter(Boolean).at(-1) ?? parsed.hostname;
  let title = segment;
  try {
    title = decodeURIComponent(segment);
  } catch {
    // Keep the encoded path segment when it contains malformed escapes.
  }
  return title.replace(/\.(?:txt|text)$/i, "").replace(/[-_]+/g, " ").trim() || "Imported Text";
}

export function chapterUrlIdentity(url: string): string {
  const identity = validateFetchUrl(url);
  identity.hash = "";
  return identity.toString();
}

export async function fetchChapterSequence(
  options: FetchChapterSequenceOptions,
): Promise<FetchChapterSequenceOutcome> {
  const prior = options.initialState;
  let currentUrl = prior ? prior.pendingUrl : options.firstUrl || "";
  if (currentUrl) validateAutomatedFetchUrl(currentUrl);
  const visited = new Set((prior?.visitedUrls ?? []).map(chapterUrlIdentity));
  let chaptersFetched = prior?.chaptersFetched ?? 0;
  let retryWaitMs = 0;
  const imported: FetchChapterSequenceOutcome["imported"] = [];
  const makeCheckpoint = (pendingUrl: string, retryAfterAt?: string, local?: true): FetchChapterSequenceCheckpoint => ({
    pendingUrl,
    visitedUrls: Array.from(visited),
    chaptersFetched,
    ...(retryAfterAt ? { retryAfterAt, ...(local ? { retryAfterLocal: local } : {}) } : {}),
  });

  if (prior?.retryAfterAt) {
    let remaining: bigint;
    try {
      remaining = BigInt(prior.retryAfterAt) - BigInt(Date.now());
    } catch {
      throw new Error("The saved retry deadline is invalid. Review or clear the saved sequence before continuing.");
    }
    if (remaining > BigInt(MAX_SEQUENCE_RETRY_WAIT_MS)) {
      const checkpoint = makeCheckpoint(currentUrl, prior.retryAfterAt, prior.retryAfterLocal);
      options.onCheckpoint?.(checkpoint);
      return { imported, checkpoint, stopReason: "paused" };
    }
    if (remaining > BigInt(0)) {
      try {
        await waitForSequenceRetry(Number(remaining), options.signal);
        retryWaitMs += Number(remaining);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          const checkpoint = makeCheckpoint(currentUrl, prior.retryAfterAt, prior.retryAfterLocal);
          return { imported, checkpoint, stopReason: "cancelled" };
        }
        throw error;
      }
    }
  }

  while (currentUrl && chaptersFetched < GENERIC_CHAPTER_LIMIT) {
    if (options.signal?.aborted) {
      return { imported, checkpoint: makeCheckpoint(currentUrl), stopReason: "cancelled" };
    }

    const requestedIdentity = chapterUrlIdentity(currentUrl);
    if (visited.has(requestedIdentity)) {
      const checkpoint = makeCheckpoint("");
      options.onCheckpoint?.(checkpoint);
      return { imported, checkpoint, stopReason: "cycle" };
    }

    options.onProgress?.({ chaptersFetched, currentUrl });
    let result: FetchChapterResult;
    let attempt = 0;
    while (true) {
      try {
        result = await options.fetchChapter(currentUrl, options.signal);
        break;
      } catch (error) {
        if (options.signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
          return { imported, checkpoint: makeCheckpoint(currentUrl), stopReason: "cancelled" };
        }
        if (!(error instanceof ProxyFetchError) || error.kind === "permanent") {
          throw error;
        }
        const exhausted = attempt >= MAX_SEQUENCE_RETRIES;
        if (exhausted && !error.retryAfterAt) throw error;

        const deadline = retryDeadline(error, attempt);
        const local = error.kind === "local_rate_limit" ? true : undefined;
        options.onRetryDeadline?.(currentUrl, deadline, local);
        const remaining = BigInt(deadline) - BigInt(Date.now());
        const remainingBudget = MAX_SEQUENCE_RETRY_WAIT_MS - retryWaitMs;
        if (exhausted || remaining > BigInt(remainingBudget)) {
          const checkpoint = makeCheckpoint(currentUrl, deadline, local);
          options.onCheckpoint?.(checkpoint);
          return { imported, checkpoint, stopReason: "paused" };
        }

        if (remaining > BigInt(0)) {
          try {
            await waitForSequenceRetry(Number(remaining), options.signal);
            retryWaitMs += Number(remaining);
          } catch (delayError) {
            if (delayError instanceof Error && delayError.name === "AbortError") {
              const checkpoint = makeCheckpoint(currentUrl, deadline, local);
              options.onCheckpoint?.(checkpoint);
              return { imported, checkpoint, stopReason: "cancelled" };
            }
            throw delayError;
          }
        }
        attempt += 1;
      }
    }
    if (options.signal?.aborted) {
      return { imported, checkpoint: makeCheckpoint(currentUrl), stopReason: "cancelled" };
    }

    const effectiveUrl = result.effectiveUrl ? validateAutomatedFetchUrl(result.effectiveUrl).toString() : currentUrl;
    const effectiveIdentity = chapterUrlIdentity(effectiveUrl);
    if (visited.has(effectiveIdentity)) {
      const checkpoint = makeCheckpoint("");
      options.onCheckpoint?.(checkpoint);
      return { imported, checkpoint, stopReason: "cycle" };
    }

    const chapter = { ...result, sourceUrl: currentUrl, effectiveUrl };
    await options.onChapter?.(chapter);
    if (options.signal?.aborted) {
      return { imported, checkpoint: makeCheckpoint(currentUrl), stopReason: "cancelled" };
    }
    visited.add(requestedIdentity);
    visited.add(effectiveIdentity);
    chaptersFetched += 1;
    imported.push(chapter);

    let nextUrl = "";
    if (result.nextUrl) {
      try {
        nextUrl = validateAutomatedFetchUrl(new URL(result.nextUrl, effectiveUrl).toString()).toString();
      } catch {
        const checkpoint = makeCheckpoint("");
        options.onCheckpoint?.(checkpoint);
        return { imported, checkpoint, stopReason: "invalid-next" };
      }
    }
    const nextIdentity = nextUrl ? chapterUrlIdentity(nextUrl) : "";
    const isCycle = Boolean(nextIdentity && visited.has(nextIdentity));
    const pendingUrl = isCycle ? "" : nextUrl;
    const checkpoint = makeCheckpoint(pendingUrl);
    options.onCheckpoint?.(checkpoint);

    if (isCycle) return { imported, checkpoint, stopReason: "cycle" };
    if (!nextUrl) return { imported, checkpoint, stopReason: "complete" };
    if (chaptersFetched >= GENERIC_CHAPTER_LIMIT) {
      return { imported, checkpoint, stopReason: "limit" };
    }
    currentUrl = nextUrl;
  }

  const stopReason = currentUrl ? "limit" : "complete";
  return { imported, checkpoint: makeCheckpoint(currentUrl), stopReason };
}

export async function mockFetchUrl(
  url: string,
  options: { signal?: AbortSignal; maxPacerWaitMs?: number } = {},
): Promise<FetchChapterResult> {
  const parsedUrl = validateAutomatedFetchUrl(url);
  if (sourceHostMatches(parsedUrl, "wattpad.com")) {
    throw new Error('Wattpad blocks external tools. Please open the chapter, copy the text, and use the "Manual" tab.');
  }
  try {
    const fetched = await fetchViaFirstPartyProxy(parsedUrl.toString(), options);
    if (options.signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
    if (fetched.sourceKind === "plain-text") {
      if (isAo3Host(parsedUrl.href) || isAo3Host(fetched.effectiveUrl)) {
        throw new Error("AO3 did not return an HTML chapter. Use Manual Entry for this page.");
      }
      return {
        title: plainTextTitle(fetched.effectiveUrl),
        content: plainTextToChapterContent(fetched.content, { preserveLineBreaks: true }),
        effectiveUrl: fetched.effectiveUrl,
      };
    }

    if (isAo3ChapterSourceUrl(parsedUrl.href) || isAo3ChapterSourceUrl(fetched.effectiveUrl)) {
      const response = parseAo3ChapterResponse(fetched.content, parsedUrl.toString(), fetched.effectiveUrl);
      return {
        title: response.section.title || "Unknown Chapter",
        content: response.section.content,
        nextUrl: response.nextUrl,
        effectiveUrl: fetched.effectiveUrl,
        language: normalizeLanguageTag(parseAo3Metadata(fetched.content)?.language),
      };
    }

    const parser = new DOMParser();
    const doc = parser.parseFromString(fetched.content, "text/html");
    doc.querySelectorAll("base").forEach((base) => base.remove());
    const base = doc.createElement("base");
    base.href = fetched.effectiveUrl;
    doc.head.appendChild(base);
    const nextUrl = findNextChapterUrl(doc);
    pruneHiddenContent(doc.body);
    doc.body.removeAttribute("style");
    doc.body.querySelectorAll("[style]").forEach((element) => element.removeAttribute("style"));

    const reader = new Readability(doc.cloneNode(true) as Document);
    let article = reader.parse();

    if (!article || !article.content || article.content.trim().length < 200) {
      const fallbackContent = findFallbackContent(doc);
      const fallbackTitle = doc.title || "Unknown Chapter";

      if (fallbackContent) {
        article = fallbackArticle(doc, fallbackTitle, fallbackContent);
      } else if (!article || !article.content) {
        throw new Error("No readable story text was found on that page.");
      }
    }

    if (!article || !article.content) {
      throw new Error("No readable story text was found on that page.");
    }

    return {
      title: article.title || "Unknown Chapter",
      content: article.content,
      nextUrl,
      effectiveUrl: fetched.effectiveUrl,
      language: normalizeLanguageTag(doc.documentElement.lang),
    };
  } catch (error) {
    if (error instanceof ProxyFetchError || (error instanceof Error && error.name === "AbortError")) {
      throw error;
    }

    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    throw new Error(`${errorMessage} Try manual entry if the source blocks fetching.`);
  }
}

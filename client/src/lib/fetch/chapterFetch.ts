import { Readability } from "@mozilla/readability";
import { getAutomatedFetchRestriction } from "@shared/automated-source-policy";
import {
  areSameChapterSourceUrls,
  chapterSourceIdentity,
  chapterUrlIdentity,
  hasDuplicateChapterSource,
  validateFetchUrl,
} from "../chapterIdentity";
import { normalizeLanguageTag, plainTextToChapterContent } from "../chapter";
import { getContentVisibilityState, pruneHiddenContent } from "../content/visibility";
import {
  isAo3ChapterSourceUrl,
  isAo3Host,
  parseAo3ChapterResponse,
  parseAo3Metadata,
} from "../sources/ao3";
export { ao3ChapterIdentity, areSameChapterSourceUrls, chapterSourceIdentity, chapterUrlIdentity, hasDuplicateChapterSource, validateFetchUrl } from "../chapterIdentity";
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
  nextUrlAmbiguous?: true;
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
  limitReached?: true;
  retryAfterAt?: string;
  retryAfterLocal?: true;
}

export interface FetchChapterSequenceOptions {
  firstUrl?: string;
  initialState?: FetchChapterSequenceCheckpoint;
  existingUrls?: Iterable<string>;
  existingChapters?: Array<{ sourceUrl?: string; requestedUrl?: string; ao3Source?: { workId: string; chapterId: string } }>;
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
  stopReason: "complete" | "cycle" | "limit" | "cancelled" | "invalid-next" | "ambiguous-next" | "paused";
}

const GENERIC_CHAPTER_LIMIT = 50;
const MAX_SEQUENCE_HISTORY = 100;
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
interface NextChapterNavigation {
  url: string | null;
  ambiguous: boolean;
}

function isVisibleNextLink(link: HTMLAnchorElement): boolean {
  const ancestry: Element[] = [];
  for (let element: Element | null = link; element; element = element.parentElement) {
    if (element.hasAttribute("inert") || element.getAttribute("aria-hidden")?.toLowerCase() === "true") return false;
    if (element.getAttribute("aria-disabled")?.toLowerCase() === "true") return false;
    if (Array.from(element.classList).some((name) => ["hidden", "d-none", "is-hidden", "u-hidden"].includes(name))) return false;
    ancestry.push(element);
  }
  let inheritedHidden = false;
  for (const element of ancestry.reverse()) {
    const visibility = getContentVisibilityState(element, inheritedHidden);
    if (visibility.omit) return false;
    inheritedHidden = visibility.hideText;
  }
  return !inheritedHidden;
}

function isNextLinkUsable(link: HTMLAnchorElement, baseUrl: string): string | null {
  if (!link.hasAttribute("href") || !(link.getAttribute("href") ?? "").trim() ||
    (link.getAttribute("href") ?? "").trim().startsWith("#") ||
    link.hasAttribute("disabled") || link.getAttribute("aria-disabled")?.toLowerCase() === "true" ||
    !isVisibleNextLink(link)) return null;
  try {
    const target = new URL(link.getAttribute("href")!.trim(), baseUrl);
    return target.protocol === "http:" || target.protocol === "https:" ? target.toString() : null;
  } catch {
    return null;
  }
}

function isChapterNavigationLink(link: HTMLAnchorElement): boolean {
  for (let element: Element | null = link; element; element = element.parentElement) {
    const context = `${element.tagName} ${element.id} ${element.className} ${element.getAttribute("aria-label") ?? ""}`;
    if (element.localName === "nav" && /chapter|story|episode/i.test(context)) return true;
    if (/chapter|pagination|pager|page-nav/i.test(context)) return true;
  }
  return false;
}

function hasChapterUrlCue(target: string, base: string): boolean {
  try {
    const url = new URL(target, base);
    return /(?:^|[\/_-])chapters?(?:$|[\/_-])|(?:^|[\/_-])episodes?(?:$|[\/_-])/i.test(url.pathname) ||
      Array.from(url.searchParams.keys()).some((key) => /^(?:chapter|episode)$/i.test(key));
  } catch {
    return false;
  }
}

function nextChapterNavigation(doc: Document): NextChapterNavigation {
  const links = Array.from(doc.querySelectorAll<HTMLAnchorElement>("a"));
  const usable = links.flatMap((link) => {
    const url = isNextLinkUsable(link, doc.baseURI);
    return url ? [{ link, url }] : [];
  });
  const explicit = usable.filter(({ link }) =>
    link.getAttribute("rel")?.split(/\s+/).some((relation) => relation.toLowerCase() === "next"),
  );
  const explicitUrls = Array.from(new Set(explicit.map(({ url }) => url)));
  if (explicitUrls.length === 1) return { url: explicitUrls[0], ambiguous: false };
  if (explicitUrls.length > 1) return { url: null, ambiguous: true };

  const labels = new Set(["next", "next chapter", "next >", ">", "next »", "next ›"]);
  const candidates = usable.flatMap(({ link, url }) => {
    const label = (link.getAttribute("aria-label") || link.getAttribute("title") || link.textContent || "")
      .replace(/\s+/g, " ").trim().toLowerCase();
    return labels.has(label) ? [{ link, url, label }] : [];
  });
  const reliableUrls = Array.from(new Set(candidates.filter(({ link, label, url }) =>
    label === "next chapter" || isChapterNavigationLink(link) || hasChapterUrlCue(url, doc.baseURI),
  ).map(({ url }) => url)));
  if (reliableUrls.length === 1) return { url: reliableUrls[0], ambiguous: false };
  if (reliableUrls.length > 1) return { url: null, ambiguous: true };

  const possibleUrls = Array.from(new Set(candidates.map(({ url }) => url)));
  return possibleUrls.length > 1
    ? { url: null, ambiguous: true }
    : { url: null, ambiguous: false };
}

export function findNextChapterUrl(doc: Document): string | null {
  return nextChapterNavigation(doc).url;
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

export async function fetchChapterSequence(
  options: FetchChapterSequenceOptions,
): Promise<FetchChapterSequenceOutcome> {
  const prior = options.initialState;
  let currentUrl = prior ? prior.pendingUrl : options.firstUrl || "";
  if (currentUrl) validateAutomatedFetchUrl(currentUrl);
  const visited = new Set((prior?.visitedUrls ?? []).map(chapterUrlIdentity));
  const visitedSources = [...(prior?.visitedUrls ?? [])];
  const existingUrls: string[] = [];
  for (const url of Array.from(options.existingUrls ?? [])) {
    try {
      chapterSourceIdentity(url);
      existingUrls.push(url);
    } catch {
      // Invalid legacy source URLs cannot identify a duplicate.
    }
  }
  let chaptersFetched = prior?.chaptersFetched ?? 0;
  let fetchedThisRun = 0;
  let retryWaitMs = 0;
  const imported: FetchChapterSequenceOutcome["imported"] = [];
  const makeCheckpoint = (
    pendingUrl: string,
    retryAfterAt?: string,
    local?: true,
    limitReached?: true,
  ): FetchChapterSequenceCheckpoint => ({
    pendingUrl,
    visitedUrls: Array.from(visited).slice(-MAX_SEQUENCE_HISTORY),
    chaptersFetched,
    ...(limitReached ? { limitReached } : {}),
    ...(retryAfterAt ? { retryAfterAt, ...(local ? { retryAfterLocal: local } : {}) } : {}),
  });
  const wasVisited = (url: string) => visited.has(chapterUrlIdentity(url)) ||
    visitedSources.some((previous) => areSameChapterSourceUrls(previous, url));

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

  while (currentUrl && fetchedThisRun < GENERIC_CHAPTER_LIMIT) {
    if (options.signal?.aborted) {
      return { imported, checkpoint: makeCheckpoint(currentUrl), stopReason: "cancelled" };
    }

    const requestedIdentity = chapterUrlIdentity(currentUrl);
    if (wasVisited(currentUrl)) {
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
    if (wasVisited(effectiveUrl)) {
      const checkpoint = makeCheckpoint("");
      options.onCheckpoint?.(checkpoint);
      return { imported, checkpoint, stopReason: "cycle" };
    }

    const chapter = { ...result, sourceUrl: currentUrl, effectiveUrl };
    const existedBeforeFetch = [currentUrl, effectiveUrl].some((url) =>
      existingUrls.some((previous) => areSameChapterSourceUrls(previous, url)) ||
      hasDuplicateChapterSource(url, options.existingChapters ?? []),
    );
    if (!existedBeforeFetch) {
      await options.onChapter?.(chapter);
    }
    if (options.signal?.aborted) {
      return { imported, checkpoint: makeCheckpoint(currentUrl), stopReason: "cancelled" };
    }
    visited.add(requestedIdentity);
    visited.add(effectiveIdentity);
    visitedSources.push(currentUrl, effectiveUrl);
    chaptersFetched += 1;
    fetchedThisRun += 1;
    imported.push(chapter);

    if (result.nextUrlAmbiguous) {
      const checkpoint = makeCheckpoint("");
      options.onCheckpoint?.(checkpoint);
      return { imported, checkpoint, stopReason: "ambiguous-next" };
    }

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
    const isCycle = Boolean(nextIdentity && wasVisited(nextUrl));
    const pendingUrl = isCycle ? "" : nextUrl;
    const checkpoint = makeCheckpoint(pendingUrl, undefined, undefined,
      Boolean(nextUrl && fetchedThisRun >= GENERIC_CHAPTER_LIMIT) ? true : undefined);
    options.onCheckpoint?.(checkpoint);

    if (isCycle) return { imported, checkpoint, stopReason: "cycle" };
    if (!nextUrl) return { imported, checkpoint, stopReason: "complete" };
    if (fetchedThisRun >= GENERIC_CHAPTER_LIMIT) {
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
      const metadataTitle = parseAo3Metadata(fetched.content)?.title;
      return {
        title: response.section.title !== "Unknown Chapter"
          ? response.section.title
          : metadataTitle || "Unknown Chapter",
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
    const nextNavigation = nextChapterNavigation(doc);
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
      ...(nextNavigation.ambiguous
        ? { nextUrlAmbiguous: true as const }
        : { nextUrl: nextNavigation.url }),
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

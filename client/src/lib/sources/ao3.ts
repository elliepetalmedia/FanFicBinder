import type { ChapterRef, SourceAdapter, WorkManifest, WorkMetadata } from "./types";
import { normalizeLanguageTag } from "@/lib/chapter";

/**
 * AO3 source adapter (public works only).
 *
 * No authentication, no cookies, no login-restricted work support. All
 * parsing follows AO3's document structure. Browser calls use DOMParser, and
 * Node tests provide the locked jsdom implementation.
 */

const AO3_HOST_SUFFIX = "archiveofourown.org";
const WORK_ID_PATTERN = /^\/works\/(\d+)(?:\/chapters\/\d+)?\/?$/i;

export function isAo3Host(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname === AO3_HOST_SUFFIX || hostname.endsWith(`.${AO3_HOST_SUFFIX}`);
  } catch {
    return false;
  }
}

/** Matches /works/{id} and chapter URLs belonging to a work. */
export function isAo3WorkUrl(url: string): boolean {
  return isAo3Host(url) && parseAo3WorkId(url) !== null;
}

export function parseAo3WorkId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) return null;
    const match = parsed.pathname.match(WORK_ID_PATTERN);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/** Normalize any AO3 work/chapter URL to https://archiveofourown.org/works/{id} */
export function normalizeAo3WorkUrl(url: string): string {
  const workId = parseAo3WorkId(url);
  if (!workId || !isAo3Host(url)) {
    throw new Error("That URL is not an AO3 work URL (expected archiveofourown.org/works/{id}).");
  }
  return `https://${AO3_HOST_SUFFIX}/works/${workId}`;
}

export function normalizeAo3ChapterUrl(raw: string, workId: string): string {
  try {
    const reference = resolveAo3ChapterReference(raw, workId);
    if (reference) return reference.url;
    return new URL(raw, "https://" + AO3_HOST_SUFFIX + "/works/" + workId + "/").toString();
  } catch {
    return raw;
  }
}

export function parseAo3ChapterId(url: string, expectedWorkId?: string): string | null {
  return parseAo3ChapterIdentity(url, expectedWorkId)?.chapterId ?? null;
}

function parseDocument(html: string): Document | null {
  if (typeof DOMParser === "undefined") return null;
  try {
    return new DOMParser().parseFromString(html, "text/html");
  } catch {
    return null;
  }
}

function parseAo3Authors(byline: Element | null): string[] {
  if (!byline) return ["Unknown Author"];
  const authors: string[] = [];
  const seen = new Set<string>();
  const links = Array.from(byline.querySelectorAll("a[rel]")).filter((link) =>
    link.getAttribute("rel")?.split(/\s+/).includes("author"),
  );
  const values = links.length > 0
    ? links.map((link) => link.textContent?.trim() ?? "")
    : [byline.textContent?.trim().replace(/^by\s+/i, "") ?? ""];
  for (const value of values) {
    if (!value) continue;
    const key = value.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    authors.push(value);
  }
  return authors.length > 0 ? authors : ["Unknown Author"];
}

const AO3_LANGUAGE_TAGS: Record<string, string> = {
  arabic: "ar", bengali: "bn", bulgarian: "bg", catalan: "ca", chinese: "zh", croatian: "hr",
  czech: "cs", danish: "da", dutch: "nl", english: "en", estonian: "et", finnish: "fi",
  french: "fr", german: "de", greek: "el", hebrew: "he", hindi: "hi", hungarian: "hu",
  indonesian: "id", italian: "it", japanese: "ja", korean: "ko", latvian: "lv", lithuanian: "lt",
  malay: "ms", norwegian: "no", polish: "pl", portuguese: "pt", romanian: "ro", russian: "ru",
  serbian: "sr", slovak: "sk", slovenian: "sl", spanish: "es", swedish: "sv", thai: "th",
  turkish: "tr", ukrainian: "uk", vietnamese: "vi",
};

function parseAo3Language(value: string | null | undefined): string | null {
  const sourceValue = value?.trim();
  if (!sourceValue) return null;
  const mapped = AO3_LANGUAGE_TAGS[sourceValue.toLocaleLowerCase()] ?? sourceValue;
  return normalizeLanguageTag(mapped) ?? null;
}

/** Public metadata: work title, ordered authors, and a recognized source language. */
export function parseAo3Metadata(html: string): { title: string; author: string; authors: string[]; language: string | null } | null {
  if (!html || typeof html !== "string") return null;

  const document = parseDocument(html);
  const title = document?.querySelector("#workskin .preface h2.title, h2.title.heading, h2.title")?.textContent?.trim() ?? "";
  const byline = document?.querySelector("#workskin .preface h3.byline, h3.byline") ?? null;
  if (!title) return null;

  const authors = parseAo3Authors(byline);
  const sourceLanguage = document?.querySelector("dd.language");
  const language = parseAo3Language(sourceLanguage?.getAttribute("lang")) ??
    parseAo3Language(sourceLanguage?.textContent);
  return { title, author: authors[0], authors, language };
}

export type Ao3AccessGate = "login-required" | "adult-consent" | "not-found" | null;

/** Detect gates we must NOT bypass (login walls) vs actionable states. */
export function detectAo3AccessGate(html: string): Ao3AccessGate {
  if (!html || typeof html !== "string") return null;
  if (/only available to (registered|logged-in|archive) users/i.test(html)) return "login-required";
  if (/this work is part of an unrevealed collection/i.test(html)) return "login-required";
  if (/log in to (view|access)/i.test(html) && /restricted/i.test(html)) return "login-required";
  if (/this work could have adult content/i.test(html)) {
    return /view_adult=true|i am (over|an adult)|i agree/i.test(html) ? null : "adult-consent";
  }
  if (/work not found|this work has been deleted|404/i.test(html) && !/chapter/i.test(html)) {
    return "not-found";
  }
  return null;
}

function parseAo3ChapterIdentity(raw: string, expectedWorkId?: string): { workId: string; chapterId: string } | null {
  const value = raw.trim();
  const baseWorkId = expectedWorkId ?? "0";
  const href = /^\d+$/.test(value)
    ? "/works/" + baseWorkId + "/chapters/" + value
    : value;
  try {
    const resolved = new URL(href, "https://" + AO3_HOST_SUFFIX + "/works/" + baseWorkId + "/");
    const fullPath = resolved.pathname.match(/^\/works\/(\d+)\/chapters\/(\d+)\/?$/i);
    const chapterOnlyPath = expectedWorkId
      ? resolved.pathname.match(/^\/chapters\/(\d+)\/?$/i)
      : null;
    const workId = fullPath?.[1] ?? (chapterOnlyPath ? expectedWorkId : undefined);
    const chapterId = fullPath?.[2] ?? chapterOnlyPath?.[1];
    if (
      !isAo3Host(resolved.href) ||
      (resolved.protocol !== "http:" && resolved.protocol !== "https:") ||
      resolved.username ||
      resolved.password ||
      !workId ||
      !chapterId ||
      (expectedWorkId && workId !== expectedWorkId)
    ) {
      return null;
    }
    return { workId, chapterId };
  } catch {
    return null;
  }
}

function resolveAo3ChapterReference(raw: string, workId: string): { chapterId: string; url: string } | null {
  const identity = parseAo3ChapterIdentity(raw, workId);
  if (!identity) return null;
  return {
    chapterId: identity.chapterId,
    url: "https://" + AO3_HOST_SUFFIX + "/works/" + identity.workId + "/chapters/" + identity.chapterId,
  };
}

function extractManifestLinks(html: string, workId: string): Array<{ chapterId: string; url: string; title: string }> {
  const document = parseDocument(html);
  if (!document) return [];
  const workskin = document.querySelector("#workskin");
  if (!workskin) return [];
  const found: Array<{ chapterId: string; url: string; title: string }> = [];
  const seen = new Set<string>();

  const add = (raw: string, rawTitle: string) => {
    const reference = resolveAo3ChapterReference(raw, workId);
    if (!reference || seen.has(reference.chapterId)) return;
    seen.add(reference.chapterId);
    const title = rawTitle.trim().replace(/^\d+\.\s*/, "");
    found.push({
      ...reference,
      title: title || "Chapter " + (found.length + 1),
    });
  };

  const chapterLists = Array.from(workskin.querySelectorAll("ol.chapter.index"))
    .filter((list) => !list.closest("#chapters, .userstuff, .summary, .notes, .comment, .comments"));
  for (const list of chapterLists) {
    for (const link of Array.from(list.querySelectorAll("a[href]"))) {
      add(link.getAttribute("href") ?? "", link.textContent ?? "");
    }
  }

  if (found.length === 0) {
    const select = Array.from(workskin.querySelectorAll("select#selected_id"))
      .find((candidate) => !candidate.closest("#chapters, .userstuff, .summary, .notes, .comment, .comments"));
    for (const option of Array.from(select?.querySelectorAll("option[value]") ?? [])) {
      add(option.getAttribute("value") ?? "", option.textContent ?? "");
    }
  }
  return found;
}

/**
 * Build an ordered manifest from a work/chapter page. Returns null when the
 * page has no recognizable chapter list (caller falls back to single-chapter).
 */
export function parseAo3Manifest(html: string, workUrl: string): WorkManifest | null {
  const workId = parseAo3WorkId(workUrl);
  if (!workId || !isAo3Host(workUrl) || !html) return null;

  const links = extractManifestLinks(html, workId);
  if (links.length === 0) return null;

  const meta = parseAo3Metadata(html);
  const canonical = normalizeAo3WorkUrl(workUrl);
  const metadata: WorkMetadata = {
    title: meta?.title || `AO3 Work ${workId}`,
    author: meta?.author || "Unknown Author",
    ...(meta ? { authors: meta.authors } : {}),
    ...(meta?.language ? { language: meta.language } : {}),
    workId,
    sourceUrl: canonical,
  };

  const chapters: ChapterRef[] = links.map((link, index) => ({
    id: link.chapterId,
    url: link.url,
    title: link.title,
    order: index + 1,
  }));

  return { metadata, chapters };
}

export interface Ao3ChapterSection {
  chapterId: string | null;
  title: string;
  content: string;
}

function isExcludedChapterBody(element: Element, chapter: Element): boolean {
  for (let parent = element.parentElement; parent && parent !== chapter; parent = parent.parentElement) {
    if (["preface", "notes", "summary", "comment", "comments"].some((name) => parent.classList.contains(name))) return true;
  }
  return false;
}

export function extractAo3ChapterSections(html: string, expectedWorkId?: string): Ao3ChapterSection[] {
  if (!html || typeof html !== "string") return [];
  const document = parseDocument(html);
  if (!document) return [];
  const container = document.querySelector("#chapters");
  if (!container) return [];
  const chapters = Array.from(container.querySelectorAll(".chapter[id^='chapter-']"));
  const sections: Ao3ChapterSection[] = [];
  for (const chapter of chapters) {
    const titleElement = chapter.querySelector(".preface .title, .chapter.preface .title");
    const titleLink = titleElement?.querySelector("a[href]");
    let chapterId: string | null = null;
    if (titleLink) {
      const identity = parseAo3ChapterIdentity(titleLink.getAttribute("href") ?? "", expectedWorkId);
      if (!identity) continue;
      chapterId = identity.chapterId;
    }
    const body = Array.from(chapter.querySelectorAll(".userstuff"))
      .find((candidate) => !isExcludedChapterBody(candidate, chapter));
    if (!body) continue;
    sections.push({
      chapterId,
      title: titleElement?.textContent?.trim() || "Unknown Chapter",
      content: body.innerHTML.trim(),
    });
  }

  if (sections.length > 0) return sections;
  if (chapters.length > 0) return [];
  const body = Array.from(container.querySelectorAll(".userstuff"))
    .find((candidate) => !candidate.closest(".preface, .notes, .summary, .comment, .comments"));
  if (!body) return [];
  const title = container.querySelector(".chapter.preface .title, .preface .title")?.textContent?.trim() || "Unknown Chapter";
  return [{ chapterId: null, title, content: body.innerHTML.trim() }];
}

export function parseAo3Chapter(html: string, expectedWorkId?: string): Ao3ChapterSection | null {
  return extractAo3ChapterSections(html, expectedWorkId)[0] ?? null;
}

/**
 * Fast-path splitter: when a response already contains several userstuff
 * bodies (e.g. ?view_full_work=true within size limits), split them in
 * document order. Returns null when fewer than 2 bodies are present.
 */
export function splitAo3FullWorkChapters(html: string, expectedWorkId?: string): string[] | null {
  const bodies = extractAo3ChapterSections(html, expectedWorkId).map((section) => section.content).filter(Boolean);
  return bodies.length >= 2 ? bodies : null;
}

/** Titles for full-work bodies, in document order. */
export function parseAo3FullWorkChapterTitles(html: string, expectedWorkId?: string): string[] {
  return extractAo3ChapterSections(html, expectedWorkId).map((section) => section.title);
}

export const ao3Adapter: SourceAdapter = {
  id: "ao3",
  handlesUrl: isAo3WorkUrl,
  supportsWholeWork: isAo3WorkUrl,
  normalizeWorkUrl: normalizeAo3WorkUrl,
};

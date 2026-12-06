import type { ChapterRef, SourceAdapter, WorkManifest, WorkMetadata } from "./types";
import { normalizeLanguageTag } from "@/lib/chapter";
import { pruneHiddenContent } from "@/lib/content/visibility";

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

export function isAo3ChapterSourceUrl(url: string): boolean {
  return isAo3Host(url) && (parseAo3WorkId(url) !== null || /^\/chapters\/\d+\/?$/i.test(new URL(url).pathname));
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
  return document ? parseAo3MetadataDocument(document) : null;
}

function parseAo3MetadataDocument(document: Document): { title: string; author: string; authors: string[]; language: string | null } | null {
  const title = document.querySelector("#workskin .preface h2.title, h2.title.heading, h2.title")?.textContent?.trim() ?? "";
  const byline = document.querySelector("#workskin .preface h3.byline, h3.byline") ?? null;
  if (!title) return null;

  const authors = parseAo3Authors(byline);
  const sourceLanguage = document?.querySelector("dd.language");
  const language = parseAo3Language(sourceLanguage?.getAttribute("lang")) ??
    parseAo3Language(sourceLanguage?.textContent);
  return { title, author: authors[0], authors, language };
}

export type Ao3AccessGate = "login-required" | "adult-consent" | "not-found" | null;

function normalizedText(element: Element | null): string {
  return element?.textContent?.replace(/\s+/g, " ").trim().toLocaleLowerCase() ?? "";
}

/** Detect interstitials from AO3's page structure, without scanning story prose or confirmation links. */
export function detectAo3AccessGate(html: string): Ao3AccessGate {
  if (!html || typeof html !== "string") return null;
  const document = parseDocument(html);
  return document ? detectAo3AccessGateDocument(document) : null;
}

function detectAo3AccessGateDocument(document: Document): Ao3AccessGate {
  const main = document.querySelector("#main");
  if (!main) return null;

  const gateElements = Array.from(main.querySelectorAll(
    "h1, h2, h3, .flash, .notice, .error, [role='alert']",
  )).filter((element) => !element.closest("#workskin, .chapter, .preface, .summary, .notes, .userstuff"));
  const gateText = gateElements.map((element) => normalizedText(element)).join(" ");
  const heading = normalizedText(gateElements.find((element) => element.matches("h1, h2, h3")) ?? null);
  const hasStory = Boolean(main.querySelector("#workskin, #chapters > .chapter"));

  if (/this work could have adult content/.test(gateText)) return "adult-consent";
  if (/work not found|this work has been deleted|404/.test(heading)) return "not-found";

  const loginHeading = /log in|restricted work|restricted/i.test(heading);
  const loginNotice = gateElements.some((element) =>
    element.matches(".flash, .notice, .error, [role='alert']"),
  );
  if (
    !hasStory && (loginHeading || loginNotice) &&
    (/only available to (registered|logged-in|archive) users/.test(normalizedText(main)) ||
      /this work is part of an unrevealed collection/.test(gateText) ||
      (/log in to (view|access)/.test(normalizedText(main)) && /restricted/.test(normalizedText(main))))
  ) {
    return "login-required";
  }

  return null;
}

export function describeAo3AccessGate(gate: Exclude<Ao3AccessGate, null>, url: string): Error {
  if (gate === "login-required") {
    return new Error(
      `This AO3 work (${url}) requires an AO3 login or is restricted. FanFicBinder only supports publicly accessible works. ` +
        "If you can access the chapter, use Manual Entry to add it.",
    );
  }
  if (gate === "adult-consent") {
    return new Error(
      "This AO3 work shows an adult-content warning that the separate chapter fetch cannot confirm. " +
        "If you can access the chapter, use Manual Entry to add it.",
    );
  }
  return new Error("That AO3 work was not found. Check the URL and try again.");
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

function workHeader(document: Document): Element | null {
  const skinWrapper = document.querySelector("#workskin")?.parentElement;
  const work = skinWrapper?.id === "work-skin" ? skinWrapper.parentElement : null;
  return work?.matches(".work") ? work : null;
}

function workHeaderNavigation(work: Element | null): Element | null {
  return work?.querySelector(":scope > ul.work.navigation.actions") ?? null;
}

export function findAo3NextChapter(document: Document, effectiveUrl: string): string | null {
  const workId = parseAo3WorkId(effectiveUrl);
  if (!workId || !isAo3Host(effectiveUrl)) return null;
  const navigation = workHeaderNavigation(workHeader(document));
  const link = navigation?.querySelector(":scope > li.chapter.next > a[href]");
  const target = link && resolveAo3ChapterReference(link.getAttribute("href") ?? "", workId);
  if (!target || target.chapterId === parseAo3ChapterId(effectiveUrl, workId)) return null;
  return target.url;
}

function publishedChapterCount(scope: Element | null): number | null {
  const raw = scope?.querySelector(":scope > .wrapper > dl.work.meta dd.stats dd.chapters")?.textContent;
  const count = Number(raw?.trim().match(/^([0-9]+)\s*\//)?.[1]);
  return Number.isSafeInteger(count) && count > 0 ? count : null;
}

interface Ao3Discovery {
  manifest: WorkManifest | null;
  incomplete: boolean;
  gate: Ao3AccessGate;
}

/** Discover the ordered published chapters from AO3's work-header layouts. */
export function discoverAo3Manifest(html: string, effectiveUrl: string): Ao3Discovery {
  const workId = parseAo3WorkId(effectiveUrl);
  const document = parseDocument(html);
  if (!workId || !isAo3Host(effectiveUrl) || !document) return { manifest: null, incomplete: false, gate: null };
  const gate = detectAo3AccessGateDocument(document);
  if (gate) return { manifest: null, incomplete: false, gate };

  const work = workHeader(document);
  const navigation = workHeaderNavigation(work);
  const publishedCount = publishedChapterCount(work);
  const currentChapter = parseAo3ChapterId(effectiveUrl, workId);
  const chapterIndex = navigation?.querySelector(":scope > li.chapter > #chapter_index");
  const options = Array.from(chapterIndex?.querySelectorAll("select#selected_id > option") ?? []);
  const byChapter = navigation?.querySelector(":scope > li.chapter.bychapter > a[href]");
  const multi = (publishedCount ?? 0) > 1 || Boolean(
    chapterIndex || navigation?.querySelector(":scope > li.chapter:is(.next, .previous, .entire, .bychapter)")
  );
  const sections = extractAo3ChapterSectionsDocument(document, workId);
  const currentBodyMatches = !currentChapter || sections.some((section) => section.chapterId === currentChapter) ||
    (sections.length === 1 && sections[0].chapterId === null);
  if (sections.length === 0 || !currentBodyMatches) {
    return { manifest: null, incomplete: multi || Boolean(currentChapter), gate: null };
  }
  const references = options.length > 0 ? options.map((option) => ({
    ref: resolveAo3ChapterReference(option.getAttribute("value") ?? "", workId),
    title: option.textContent?.trim().replace(/^\d+\.\s*/, "") ?? "",
  })) : sections.map((section) => ({
    ref: section.chapterId ? resolveAo3ChapterReference(section.chapterId, workId) : null,
    title: section.title,
  }));

  // Entire-work mode has ordinal wrappers but each title link carries the actual chapter ID.
  // Compare the wrappers to the published count before accepting the response as a complete index.
  const wrappers = Array.from(work?.querySelectorAll(":scope > #work-skin > #workskin > #chapters > .chapter[id^='chapter-']") ?? []);
  const firstFullWorkChapter = byChapter && resolveAo3ChapterReference(byChapter.getAttribute("href") ?? "", workId);
  const fullWork = !currentChapter && publishedCount !== null && (
    new URL(effectiveUrl).searchParams.get("view_full_work") === "true" || Boolean(firstFullWorkChapter)
  ) && wrappers.length === publishedCount
    && wrappers.every((wrapper, index) => wrapper.id === "chapter-" + (index + 1))
    && (!byChapter || (firstFullWorkChapter && references[0]?.ref?.chapterId === firstFullWorkChapter.chapterId));

  const ids = references.flatMap(({ ref }) => ref ? [ref.chapterId] : []);
  const selected = options.find((option) => option.hasAttribute("selected"));
  const selectedId = selected && parseAo3ChapterId(selected.getAttribute("value") ?? "", workId);
  const currentIndex = ids.indexOf(currentChapter ?? selectedId ?? "");
  const next = navigation?.querySelector(":scope > li.chapter.next > a[href]");
  const previous = navigation?.querySelector(":scope > li.chapter.previous > a[href]");
  const neighborsMatch = (!next || parseAo3ChapterId(next.getAttribute("href") ?? "", workId) === ids[currentIndex + 1])
    && (!previous || parseAo3ChapterId(previous.getAttribute("href") ?? "", workId) === ids[currentIndex - 1]);
  const verifiedSelector = options.length > 0 && (!currentChapter || currentIndex >= 0)
    && (!currentChapter || !selectedId || selectedId === currentChapter) && neighborsMatch;
  if ((!verifiedSelector && !fullWork) || ids.length === 0 || ids.length !== references.length
    || new Set(ids).size !== ids.length || (publishedCount !== null && ids.length !== publishedCount)
    || (multi && ids.length < 2)) {
    const otherChaptersPossible = Boolean(work && currentChapter && publishedCount === null)
      || wrappers.some((wrapper) => /^chapter-[2-9]$|^chapter-[1-9]\d+$/.test(wrapper.id));
    return { manifest: null, incomplete: multi || otherChaptersPossible || sections.length > 1, gate: null };
  }

  const meta = parseAo3MetadataDocument(document);
  const canonical = normalizeAo3WorkUrl(effectiveUrl);
  const metadata: WorkMetadata = {
    title: meta?.title || `AO3 Work ${workId}`,
    author: meta?.author || "Unknown Author",
    ...(meta ? { authors: meta.authors } : {}),
    ...(meta?.language ? { language: meta.language } : {}),
    workId,
    sourceUrl: canonical,
  };

  const chapters: ChapterRef[] = references.flatMap(({ ref, title }, index) => ref ? [{
    id: ref.chapterId,
    url: ref.url,
    title: title || "Chapter " + (index + 1),
    order: index + 1,
  }] : []);

  return { manifest: { metadata, chapters }, incomplete: false, gate: null };
}

export function parseAo3Manifest(html: string, workUrl: string): WorkManifest | null {
  return discoverAo3Manifest(html, workUrl).manifest;
}

export interface Ao3ChapterSection {
  chapterId: string | null;
  title: string;
  content: string;
}

export interface Ao3ResponseInspection {
  gate: Ao3AccessGate;
  sections: Ao3ChapterSection[];
}

/** Parse an AO3 response once to detect an access page and extract verified story bodies. */
export function inspectAo3Response(html: string, expectedWorkId?: string): Ao3ResponseInspection {
  if (!html || typeof html !== "string") return { gate: null, sections: [] };
  const document = parseDocument(html);
  if (!document) return { gate: null, sections: [] };
  const gate = detectAo3AccessGateDocument(document);
  return {
    gate,
    sections: gate ? [] : extractAo3ChapterSectionsDocument(document, expectedWorkId),
  };
}

function isExcludedChapterBody(element: Element, chapter: Element): boolean {
  for (let parent = element.parentElement; parent && parent !== chapter; parent = parent.parentElement) {
    if (["preface", "notes", "summary", "comment", "comments"].some((name) => parent.classList.contains(name))) return true;
  }
  return false;
}

export function extractAo3ChapterSections(html: string, expectedWorkId?: string): Ao3ChapterSection[] {
  return inspectAo3Response(html, expectedWorkId).sections;
}

function extractAo3ChapterSectionsDocument(document: Document, expectedWorkId?: string): Ao3ChapterSection[] {
  const workskin = document.querySelector("#workskin");
  const container = workskin ? workskin.querySelector(":scope > #chapters") : document.querySelector("#chapters");
  if (!container) return [];
  const chapters = Array.from(container.querySelectorAll(":scope > .chapter[id^='chapter-']"));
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
    body.querySelector(":scope > h3.landmark.heading#work")?.remove();
    const content = visibleStoryContent(body);
    if (content === null) continue;
    sections.push({
      chapterId,
      title: titleElement?.textContent?.trim() || "Unknown Chapter",
      content,
    });
  }

  if (sections.length > 0) return sections;
  if (chapters.length > 0) return [];
  const body = Array.from(container.querySelectorAll(".userstuff"))
    .find((candidate) => !candidate.closest(".preface, .notes, .summary, .comment, .comments"));
  if (!body) return [];
  const content = visibleStoryContent(body);
  if (content === null) return [];
  const title = container.querySelector(".chapter.preface .title, .preface .title")?.textContent?.trim() || "Unknown Chapter";
  return [{ chapterId: null, title, content }];
}

function visibleStoryContent(body: Element): string | null {
  const prose = body.cloneNode(true) as Element;
  pruneHiddenContent(prose);
  const text = prose.textContent?.replace(/\s+/g, " ").trim() ?? "";
  if (!text && !prose.querySelector("img")) return null;
  return prose.innerHTML.trim();
}

export interface ValidatedAo3ChapterResponse {
  section: Ao3ChapterSection;
  chapterId: string | null;
  nextUrl: string | null;
}

/** Validate one requested AO3 response before any generic article extraction runs. */
export function parseAo3ChapterResponse(
  html: string,
  requestedUrl: string,
  effectiveUrl: string,
): ValidatedAo3ChapterResponse {
  const document = parseDocument(html);
  const gate = document ? detectAo3AccessGateDocument(document) : null;
  if (gate) throw describeAo3AccessGate(gate, requestedUrl);
  if (!document) {
    throw new Error("AO3 returned a response that could not be checked for a chapter body. Use Manual Entry if you can access the text.");
  }

  const workId = parseAo3WorkId(effectiveUrl);
  const requestedOnAo3 = isAo3Host(requestedUrl);
  const requestedWorkId = requestedOnAo3 ? parseAo3WorkId(requestedUrl) : null;
  const requestedChapterId = workId && requestedOnAo3 ? parseAo3ChapterId(requestedUrl, workId) : null;
  if (!workId || !isAo3Host(effectiveUrl) || !requestedOnAo3 ||
      (requestedWorkId !== workId && !(requestedWorkId === null && requestedChapterId))) {
    throw new Error("The AO3 URL does not match the requested work.");
  }

  const effectiveChapterId = parseAo3ChapterId(effectiveUrl, workId);
  if (requestedChapterId && effectiveChapterId && requestedChapterId !== effectiveChapterId) {
    throw new Error("AO3 returned a different chapter than requested. Run chapter detection again or use Manual Entry.");
  }
  const expectedChapterId = effectiveChapterId ?? requestedChapterId;
  const sections = extractAo3ChapterSectionsDocument(document, workId);
  const identified = sections.filter((section) => section.chapterId !== null);
  const matches = expectedChapterId
    ? identified.filter((section) => section.chapterId === expectedChapterId)
    : identified;
  const section = matches.length === 1
    ? matches[0]
    : identified.length === 0 && sections.length === 1 &&
        (effectiveChapterId !== null || requestedChapterId === null)
      ? sections[0]
      : undefined;

  if (!section) {
    throw new Error(
      "AO3 did not return one verifiable chapter body. The work may require login or adult-content confirmation, or AO3 may have changed its layout. Use Manual Entry if you can access the text.",
    );
  }

  return {
    section,
    chapterId: section.chapterId ?? expectedChapterId,
    nextUrl: findAo3NextChapter(document, effectiveUrl),
  };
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

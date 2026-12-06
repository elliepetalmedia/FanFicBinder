import { isAo3Host } from "./sources/ao3";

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

export function chapterUrlIdentity(url: string): string {
  const identity = validateFetchUrl(url);
  identity.hash = "";
  return identity.toString();
}

export function ao3ChapterIdentity(url: string): string | null {
  let parsed: URL;
  try {
    parsed = validateFetchUrl(url);
  } catch {
    return null;
  }
  if (!isAo3Host(parsed.href)) return null;
  const fullChapter = parsed.pathname.match(/^\/works\/(\d+)\/chapters\/(\d+)\/?$/i);
  if (fullChapter) return `ao3:${fullChapter[1]}:${fullChapter[2]}`;
  const chapterId = parsed.pathname.match(/^\/chapters\/(\d+)\/?$/i)?.[1];
  return chapterId ? `ao3-chapter:${chapterId}` : null;
}

export function chapterSourceIdentity(url: string): string {
  return ao3ChapterIdentity(url) ?? `url:${chapterUrlIdentity(url)}`;
}

function ao3IdentityParts(identity: string): { workId?: string; chapterId: string } | null {
  const fullChapter = identity.match(/^ao3:(\d+):(\d+)$/);
  if (fullChapter) return { workId: fullChapter[1], chapterId: fullChapter[2] };
  const chapterId = identity.match(/^ao3-chapter:(\d+)$/)?.[1];
  return chapterId ? { chapterId } : null;
}

export function areSameChapterSourceUrls(firstUrl: string, secondUrl: string): boolean {
  let first: string;
  let second: string;
  try {
    first = chapterSourceIdentity(firstUrl);
    second = chapterSourceIdentity(secondUrl);
  } catch {
    return false;
  }
  if (first === second) return true;
  const firstAo3 = ao3IdentityParts(first);
  const secondAo3 = ao3IdentityParts(second);
  if (!firstAo3 || !secondAo3 || firstAo3.chapterId !== secondAo3.chapterId) return false;
  return !firstAo3.workId || !secondAo3.workId || firstAo3.workId === secondAo3.workId;
}

export function hasDuplicateChapterSource(
  sourceUrl: string | undefined,
  chapters: Array<{ sourceUrl?: string; requestedUrl?: string; ao3Source?: { workId: string; chapterId: string } }>,
): boolean {
  if (!sourceUrl) return false;
  const identity = ao3ChapterIdentity(sourceUrl);
  if (!identity) {
    return chapters.some((chapter) => [chapter.sourceUrl, chapter.requestedUrl]
      .some((candidateUrl) => Boolean(candidateUrl && areSameChapterSourceUrls(sourceUrl, candidateUrl))));
  }
  const candidate = ao3IdentityParts(identity)!;
  return chapters.some((chapter) => {
    const existing = [chapter.sourceUrl, chapter.requestedUrl]
      .filter((candidateUrl): candidateUrl is string => Boolean(candidateUrl))
      .map(ao3ChapterIdentity)
      .filter((candidateIdentity): candidateIdentity is string => candidateIdentity !== null)
      .map(ao3IdentityParts)
      .filter((parts): parts is { workId?: string; chapterId: string } => parts !== null);
    if (chapter.ao3Source) existing.push(chapter.ao3Source);
    const sameChapter = existing.filter((parts) => parts.chapterId === candidate.chapterId);
    if (sameChapter.length === 0) return false;
    const verifiedWorkIds = sameChapter.flatMap((parts) => parts.workId ? [parts.workId] : []);
    return !candidate.workId || verifiedWorkIds.length === 0 || verifiedWorkIds.includes(candidate.workId);
  });
}

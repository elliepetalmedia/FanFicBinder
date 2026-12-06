import type { Chapter } from "@/lib/chapter";
import { chapterUrlIdentity } from "@/lib/chapterIdentity";
import { getScopedFragmentIdMap } from "@/lib/content/sanitize";

export function createChapterLinkResolvers(
  chapters: Chapter[],
  destination: (chapterIndex: number, fragmentId?: string) => string,
): Array<(target: URL) => string | undefined> {
  const included = new Map<string, number | null>();
  const fragments = new Map<number, Map<string, string>>();

  chapters.forEach((chapter, index) => {
    for (const url of [chapter.sourceUrl, chapter.requestedUrl]) {
      if (!url) continue;
      try {
        const identity = chapterUrlIdentity(url);
        const prior = included.get(identity);
        if (prior === undefined) included.set(identity, index);
        else if (prior !== index) included.set(identity, null);
      } catch {
        // Invalid saved source URLs cannot identify a bundled chapter.
      }
    }
  });

  return chapters.map((_, sourceIndex) => (target) => {
    if ((target.protocol !== "http:" && target.protocol !== "https:") || target.username || target.password) return;
    let identity: string;
    try {
      identity = chapterUrlIdentity(target.toString());
    } catch {
      return;
    }
    const chapterIndex = included.get(identity);
    if (chapterIndex == null) return;

    let fragmentId: string | undefined;
    if (target.hash) {
      try {
        const sourceId = decodeURIComponent(target.hash.slice(1));
        let fragmentIds = fragments.get(chapterIndex);
        if (!fragmentIds) {
          fragmentIds = getScopedFragmentIdMap(chapters[chapterIndex].content, `chapter-${chapterIndex + 1}-`);
          fragments.set(chapterIndex, fragmentIds);
        }
        fragmentId = fragmentIds.get(sourceId);
      } catch {
        fragmentId = undefined;
      }
    }
    if (chapterIndex === sourceIndex) return fragmentId ? `#${fragmentId}` : undefined;
    return destination(chapterIndex, fragmentId);
  });
}

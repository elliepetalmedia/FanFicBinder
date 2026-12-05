import type { Chapter } from "@/lib/chapter";
import { isAo3Host } from "@/lib/sources/ao3";
import type { WorkManifest } from "@/lib/sources/types";

export function getAo3ChapterId(chapter: Chapter, manifest: WorkManifest): string | undefined {
  const workId = manifest.metadata.workId;
  if (!workId) return;
  if (chapter.ao3Source) {
    return chapter.ao3Source.workId === workId ? chapter.ao3Source.chapterId : undefined;
  }
  // Compatibility for old drafts which kept only the source URL.
  try {
    const url = new URL(chapter.sourceUrl ?? "");
    const source = url.pathname.match(/^\/works\/(\d+)(?:\/chapters\/(\d+))?\/?$/);
    if (!isAo3Host(url.href) || source?.[1] !== workId) return;
    if (source[2]) return source[2];
    if (manifest.chapters.length === 1) return manifest.chapters[0].id;
  } catch {
    return;
  }
}

export function skippedAo3Chapters(
  chapters: Chapter[],
  manifest: WorkManifest,
  removed: string[] = [],
): Set<string> {
  const ids = new Set(removed);
  for (const chapter of chapters) {
    const id = getAo3ChapterId(chapter, manifest);
    if (id) ids.add(id);
  }
  return ids;
}

export function insertAo3Chapter(chapters: Chapter[], incoming: Chapter, manifest: WorkManifest): Chapter[] {
  const id = getAo3ChapterId(incoming, manifest);
  const orders = new Map(manifest.chapters.map((ref) => [ref.id, ref.order]));
  const order = id === undefined ? undefined : orders.get(id);
  if (order === undefined) return chapters;
  let before = { index: -1, order: -Infinity };
  let after = { index: chapters.length, order: Infinity };
  for (let index = 0; index < chapters.length; index++) {
    const existingId = getAo3ChapterId(chapters[index], manifest);
    if (!existingId) continue;
    if (existingId === id) return chapters;
    const existingOrder = orders.get(existingId);
    if (existingOrder === undefined) continue;
    if (existingOrder < order && existingOrder > before.order) before = { index, order: existingOrder };
    if (existingOrder > order && existingOrder < after.order) after = { index, order: existingOrder };
  }
  // If anchors disagree after reordering, the nearest preceding source chapter wins.
  const index = before.index === -1 ? after.index : before.index + 1;
  return [...chapters.slice(0, index), incoming, ...chapters.slice(index)];
}

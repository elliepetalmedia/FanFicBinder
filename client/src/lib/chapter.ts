import { countBoundedUnicodeWords } from "@/lib/epubContent";
import { CONTENT_BLOCK_ELEMENTS, pruneHiddenContent } from "@/lib/content/visibility";

export interface Chapter {
  id: string;
  title: string;
  content: string;
  wordCount: number;
  /** Canonical URL the chapter was imported from, when known. Used for dedupe/resume. */
  sourceUrl?: string;
  /** URL submitted for fetching when it redirected to sourceUrl. */
  requestedUrl?: string;
  ao3Source?: { workId: string; chapterId: string };
  language?: string;
}

export interface BookMetadata {
  title: string;
  author: string;
  authors?: string[];
  language?: string;
  cover?: ArrayBuffer | null;
}

export function normalizeLanguageTag(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 64) return;
  try {
    return Intl.getCanonicalLocales(value.trim())[0];
  } catch {
    return;
  }
}

export function bookLanguage(chapters: Chapter[], explicit?: string): string {
  // The first chapter with a known language sets the default for mixed books.
  return normalizeLanguageTag(explicit)
    ?? chapters.map((chapter) => normalizeLanguageTag(chapter.language)).find(Boolean)
    ?? "en";
}

export function escapeXml(unsafe: string): string {
  if (!unsafe) return "";
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case "<": return "&lt;";
      case ">": return "&gt;";
      case "&": return "&amp;";
      case "'": return "&apos;";
      case '"': return "&quot;";
      default: return c;
    }
  });
}

export function plainTextToChapterContent(text: string, options: { preserveLineBreaks?: boolean } = {}): string {
  if (options.preserveLineBreaks) {
    return text.replace(/\r\n?/g, "\n")
      .split(/\n[ \t]*\n+/)
      .map((paragraph) => paragraph.split("\n").filter((line) => line.trim()).map(escapeXml).join("<br />"))
      .filter(Boolean)
      .map((paragraph) => `<p>${paragraph}</p>`)
      .join("");
  }
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${escapeXml(line)}</p>`)
    .join("");
}

export function countWords(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length;
}

function visibleNodeText(content: string): string {
  const document = new DOMParser().parseFromString("<body>" + content + "</body>", "text/html");
  pruneHiddenContent(document.body);
  const parts: string[] = [];
  const stack: Array<{ node?: Node; closeBlock?: boolean }> = [{ node: document.body }];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    if (current.closeBlock) {
      parts.push("\n");
      continue;
    }
    const currentNode = current.node;
    if (!currentNode) continue;
    if (currentNode.nodeType === 3) {
      parts.push(currentNode.nodeValue ?? "");
      continue;
    }
    if (currentNode.nodeType !== 1) continue;
    const element = currentNode as Element;
    const isBlock = CONTENT_BLOCK_ELEMENTS.has(element.localName.toLowerCase());
    if (isBlock) {
      parts.push("\n");
      stack.push({ closeBlock: true });
    }
    const children = Array.from(element.childNodes);
    for (let index = children.length - 1; index >= 0; index--) {
      stack.push({ node: children[index] });
    }
  }
  return parts.join("");
}

function fallbackHtmlText(html: string): string {
  const withoutNonVisible = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  const text = withoutNonVisible
    .replace(/<br\b[^>]*>|<\/?(?:address|article|blockquote|dd|div|dl|dt|figcaption|figure|h[1-6]|hr|li|ol|p|pre|section|table|td|th|tr|ul)\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, " ");
  const decoded = text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|hellip|mdash|ndash|rsquo|lsquo|rdquo|ldquo|copy|reg);/gi, (entity, name: string) => {
    const key = name.toLowerCase();
    if (key === "amp") return "&";
    if (key === "lt") return "<";
    if (key === "gt") return ">";
    if (key === "quot") return '"';
    if (key === "apos") return "'";
    if (key === "nbsp") return " ";
    if (key === "hellip") return "…";
    if (key === "mdash") return "—";
    if (key === "ndash") return "–";
    if (key === "rsquo") return "’";
    if (key === "lsquo") return "‘";
    if (key === "rdquo") return "”";
    if (key === "ldquo") return "“";
    if (key === "copy") return "©";
    if (key === "reg") return "®";
    const codePoint = key.startsWith("#x")
      ? Number.parseInt(key.slice(2), 16)
      : Number.parseInt(key.slice(1), 10);
    try {
      return Number.isInteger(codePoint) ? String.fromCodePoint(codePoint) : entity;
    } catch {
      return entity;
    }
  });
  return decoded.replace(/&[a-z][a-z0-9]+;/gi, " ");
}

/** Count the visible text in imported HTML using the binder's whitespace rule. */
export function countChapterWords(content: string): number {
  if (!/<(?:[a-z][\w:-]*(?:\s|\/?>)|!--)/i.test(content)) return countWords(content);
  if (typeof DOMParser === "undefined") return countWords(fallbackHtmlText(content));
  return countWords(visibleNodeText(content));
}

function countWhitespaceEstimate(text: string): number {
  let count = 0;
  let inWord = false;
  for (const character of text) {
    if (/\s/.test(character)) {
      inWord = false;
    } else if (!inWord) {
      count += 1;
      inWord = true;
    }
  }
  return count;
}

/** Count plain prose with bounded Unicode segmentation; long unbroken runs use a stable estimate. */
export async function countTextWordsAsync(text: string, language?: string): Promise<number> {
  const wordCount = await countBoundedUnicodeWords(text, normalizeLanguageTag(language) ?? "en");
  return wordCount ?? countWhitespaceEstimate(text);
}

/** Count visible HTML prose with the same inline visibility policy used by exports. */
export async function countChapterWordsAsync(content: string, language?: string): Promise<number> {
  if (!/<(?:[a-z][\w:-]*(?:\s|\/?>)|!--)/i.test(content)) {
    return countTextWordsAsync(content, language);
  }
  if (typeof DOMParser === "undefined") {
    return countTextWordsAsync(fallbackHtmlText(content), language);
  }
  return countTextWordsAsync(visibleNodeText(content), language);
}

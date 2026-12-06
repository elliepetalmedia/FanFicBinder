import { escapeXml } from "@/lib/chapter";
import { CONTENT_BLOCK_ELEMENTS, pruneHiddenContent } from "./visibility";

const SAFE_ELEMENTS = new Set([
  "a", "abbr", "b", "blockquote", "br", "cite", "code", "dd", "del", "div", "dl", "dt",
  "em", "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img",
  "li", "ol", "p", "pre", "q", "s", "small", "span", "strong", "sub", "sup", "table",
  "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
]);

const GLOBAL_ATTRIBUTES = new Set(["class", "dir", "lang", "title"]);
const SAFE_FRAGMENT_ID = /^[A-Za-z_][A-Za-z0-9_.-]{0,255}$/;
const ELEMENT_ATTRIBUTES: Record<string, Set<string>> = {
  a: new Set(["href"]),
  img: new Set(["alt", "height", "src", "width"]),
  ol: new Set(["start"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan", "scope"]),
};

export interface SanitizeContentOptions {
  /** Enables local fragment preservation and scopes IDs to one exported chapter. */
  fragmentPrefix?: string;
  /** Rewrites links that point to another chapter included in the same export. */
  resolveChapterLink?: (target: URL) => string | undefined;
}

function escapedPlainText(content: string): string {
  const escaped = escapeXml(content.trim());
  return escaped ? `<p>${escaped.replace(/\r?\n/g, "<br />")}</p>` : "<p>&#160;</p>";
}

export function isSafeContentUrl(value: string, elementName: string, attributeName: string): boolean {
  const compact = value.replace(/[\u0000-\u0020\u007f]+/g, "");
  if (attributeName === "src" && elementName === "img") {
    return /^(?:https?:|data:image\/(?:png|gif|jpe?g|webp);base64,)/i.test(compact);
  }
  if (attributeName === "href" && elementName === "a") {
    return /^(?:https?:|mailto:|tel:|#|\/|\.\.?\/)/i.test(compact);
  }
  return false;
}

function localFragment(value: string, sourceUrl?: string): { local: true; id: string } | { local: false } {
  const trimmed = value.trim();
  if (trimmed.startsWith("#")) {
    if (sourceUrl) {
      try {
        const base = new URL(sourceUrl);
        if (base.username || base.password) return { local: false };
      } catch {
        return { local: false };
      }
    }
    try {
      return { local: true, id: decodeURIComponent(trimmed.slice(1)) };
    } catch {
      return { local: true, id: "" };
    }
  }
  if (!sourceUrl) return { local: false };
  try {
    const base = new URL(sourceUrl);
    const target = new URL(trimmed, base);
    if (
      target.hash &&
      !target.username &&
      !target.password &&
      !base.username &&
      !base.password &&
      target.origin === base.origin &&
      target.pathname === base.pathname &&
      target.search === base.search
    ) {
      return { local: true, id: decodeURIComponent(target.hash.slice(1)) };
    }
  } catch {
    return { local: false };
  }
  return { local: false };
}

function generatedFragmentId(sourceId: string, prefix: string): string {
  if (SAFE_FRAGMENT_ID.test(sourceId)) return prefix + sourceId;

  const encoded = Array.from(sourceId, (character) => character.codePointAt(0)!.toString(16)).join("-");
  if (encoded.length <= 200) return `${prefix}target-${encoded || "empty"}`;

  let hash = 2166136261;
  for (let index = 0; index < sourceId.length; index += 1) {
    hash = Math.imul(hash ^ sourceId.charCodeAt(index), 16777619);
  }
  return `${prefix}target-${(hash >>> 0).toString(16)}`;
}

function scopedFragmentIds(body: Element, prefix: string, apply = true): Map<string, string> {
  const sourceToExported = new Map<string, string>();
  const used = new Set<string>();
  for (const element of Array.from(body.querySelectorAll("[id], a[name]"))) {
    const sourceIds = [element.getAttribute("id"), element.localName.toLowerCase() === "a" ? element.getAttribute("name") : null]
      .filter((sourceId): sourceId is string => sourceId !== null && sourceId.length > 0);
    if (sourceIds.length === 0) {
      element.removeAttribute("id");
      if (element.localName.toLowerCase() === "a") element.removeAttribute("name");
      continue;
    }
    const baseId = generatedFragmentId(sourceIds[0], prefix);
    let exportedId = baseId;
    let suffix = 2;
    while (used.has(exportedId)) exportedId = `${baseId}-${suffix++}`;
    used.add(exportedId);
    for (const sourceId of sourceIds) {
      if (!sourceToExported.has(sourceId)) sourceToExported.set(sourceId, exportedId);
    }
    if (apply) {
      element.setAttribute("id", exportedId);
      element.removeAttribute("name");
    }
  }
  return sourceToExported;
}

function preparedBody(content: string): HTMLElement {
  const document = new DOMParser().parseFromString(`<body>${content}</body>`, "text/html");
  const body = document.body;
  pruneHiddenContent(body);

  body.querySelectorAll("*").forEach((element) => {
    if (!element.isConnected) return;
    const elementName = element.localName.toLowerCase();
    if (SAFE_ELEMENTS.has(elementName)) return;
    const children = Array.from(element.childNodes);
    if (CONTENT_BLOCK_ELEMENTS.has(elementName)) {
      const block = document.createElement("div");
      if (element.hasAttribute("id")) block.setAttribute("id", element.getAttribute("id") ?? "");
      block.append(...children);
      element.replaceWith(block);
    } else if (element.hasAttribute("id")) {
      const descendants = Array.from(element.children);
      let containsBlock = false;
      while (descendants.length > 0 && !containsBlock) {
        const descendant = descendants.pop()!;
        if (CONTENT_BLOCK_ELEMENTS.has(descendant.localName.toLowerCase())) {
          containsBlock = true;
          break;
        }
        descendants.push(...Array.from(descendant.children));
      }
      if (containsBlock) {
        const marker = document.createElement("span");
        marker.setAttribute("id", element.getAttribute("id") ?? "");
        element.replaceWith(marker, ...children);
        return;
      }
      const wrapper = document.createElement("span");
      wrapper.setAttribute("id", element.getAttribute("id") ?? "");
      wrapper.append(...children);
      element.replaceWith(wrapper);
    } else {
      element.replaceWith(...children);
    }
  });
  return body;
}

/** Returns the exact chapter-scoped targets produced by sanitizeContent. */
export function getScopedFragmentIdMap(content: string, fragmentPrefix: string): Map<string, string> {
  if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") return new Map();
  try {
    const body = preparedBody(content);
    const prefix = fragmentPrefix.replace(/[^A-Za-z0-9_-]/g, "-");
    return scopedFragmentIds(body, prefix, false);
  } catch {
    return new Map();
  }
}

export function sanitizeContent(content: string, sourceUrl?: string, options: SanitizeContentOptions = {}): string {
  if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
    return escapedPlainText(content);
  }

  try {
    const body = preparedBody(content);

    const fragmentPrefix = options.fragmentPrefix?.replace(/[^A-Za-z0-9_-]/g, "-");
    const fragmentIds = fragmentPrefix ? scopedFragmentIds(body, fragmentPrefix) : new Map<string, string>();

    body.querySelectorAll("*").forEach((element) => {
      if (!element.isConnected) return;
      const elementName = element.localName.toLowerCase();
      if (!SAFE_ELEMENTS.has(elementName)) return;
      const allowedAttributes = ELEMENT_ATTRIBUTES[elementName] || new Set<string>();
      Array.from(element.attributes).forEach((attribute) => {
        const name = attribute.name.toLowerCase();
        const allowed = GLOBAL_ATTRIBUTES.has(name) || allowedAttributes.has(name) || (fragmentPrefix !== undefined && name === "id");
        if (elementName === "a" && name === "href" && sourceUrl && attribute.value.trim()) {
          if (fragmentPrefix) {
            const fragment = localFragment(attribute.value, sourceUrl);
            if (fragment.local) {
              const exportedId = fragmentIds.get(fragment.id);
              if (exportedId) element.setAttribute("href", `#${exportedId}`);
              else element.removeAttribute("href");
              return;
            }
          }
          try {
            const target = new URL(attribute.value, sourceUrl);
            const chapterLink = options.resolveChapterLink?.(target);
            if (chapterLink) {
              element.setAttribute("href", chapterLink);
              return;
            }
            if (["http:", "https:", "mailto:", "tel:"].includes(target.protocol) && !target.username && !target.password) {
              element.setAttribute("href", target.href);
              return;
            }
          } catch {
            // Invalid source links are removed below.
          }
          element.removeAttribute(attribute.name);
          return;
        }
        if (elementName === "a" && name === "href" && fragmentPrefix) {
          const fragment = localFragment(attribute.value);
          if (fragment.local) {
            const exportedId = fragmentIds.get(fragment.id);
            if (exportedId) element.setAttribute("href", `#${exportedId}`);
            else element.removeAttribute("href");
            return;
          }
        }
        const isUrl = name === "href" || name === "src";
        if (!allowed || (isUrl && !isSafeContentUrl(attribute.value, elementName, name))) {
          element.removeAttribute(attribute.name);
        }
      });
    });

    body.querySelectorAll("img").forEach((image) => {
      if (!image.hasAttribute("alt")) image.setAttribute("alt", "");
    });

    const serializer = new XMLSerializer();
    const serialized = Array.from(body.childNodes)
      .map((node) => serializer.serializeToString(node))
      .join("")
      .trim();
    return serialized || "<p>&#160;</p>";
  } catch (error) {
    console.error("Sanitization failed; exporting escaped plain text", error);
    return escapedPlainText(content);
  }
}

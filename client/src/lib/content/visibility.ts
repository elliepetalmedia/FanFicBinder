// Suppress the same non-prose subtrees for counting and export.
const NON_PROSE_ELEMENTS = new Set([
  "base", "button", "canvas", "embed", "form", "frame", "frameset", "head", "iframe", "input",
  "link", "math", "meta", "noscript", "object", "script", "select", "style", "svg", "template", "textarea",
]);
export const CONTENT_BLOCK_ELEMENTS = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6",
  "footer", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section",
  "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
]);
const GLOBAL_VALUES = new Set(["inherit", "initial", "unset", "revert", "revert-layer"]);
const DISPLAY_VALUES = /^(?:none|contents|(?:inline|block|run-in)(?: (?:flow|flow-root|table|flex|grid|ruby|list-item))?|inline-(?:block|table|flex|grid)|flow-root|flex|grid|list-item|table(?:-(?:row|row-group|header-group|footer-group|column|column-group|cell|caption))?|ruby(?:-(?:base|text|base-container|text-container))?)$/;
const OPACITY_VALUE = /^[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?%?$/;

function supportsValue(property: string, value: string): boolean {
  switch (property) {
    case "display": return GLOBAL_VALUES.has(value) || DISPLAY_VALUES.test(value);
    case "visibility": return GLOBAL_VALUES.has(value) || /^(visible|hidden|collapse)$/.test(value);
    case "content-visibility": return GLOBAL_VALUES.has(value) || /^(visible|hidden|auto)$/.test(value);
    case "opacity": return GLOBAL_VALUES.has(value) || OPACITY_VALUE.test(value);
    default: return false;
  }
}

/** Read only supported inline declarations, without applying source CSS to a document. */
function getVisibilityDeclarations(style: string): Map<string, { value: string; important: boolean }> {
  const winners = new Map<string, { value: string; important: boolean }>();
  let declaration = "";
  let depth = 0;
  // Quoted strings, escapes, comments and grouped values cannot start a new declaration.
  const tokens = /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)|\\[\s\S]|[(){}\[\];]|[^/"'\\(){}\[\];]+|\//g;
  const input = style + ";";
  for (let match = tokens.exec(input); match; match = tokens.exec(input)) {
    const [token] = match;
    if (token.startsWith("/*")) {
      declaration += " ";
      continue;
    }
    if (token === "(" || token === "[" || token === "{") depth++;
    if ((token === ")" || token === "]" || token === "}") && depth > 0) depth--;
    if (token !== ";" || depth) {
      declaration += token;
      continue;
    }
    const separator = declaration.indexOf(":");
    const property = declaration.slice(0, separator).trim().toLowerCase();
    const rawValue = declaration.slice(separator + 1).trim().toLowerCase();
    declaration = "";
    if (separator < 0) continue;
    const priority = /!\s*important$/.exec(rawValue);
    const value = (priority ? rawValue.slice(0, priority.index) : rawValue).trim().replace(/\s+/g, " ");
    const important = priority !== null;
    if (supportsValue(property, value) && (important || !winners.get(property)?.important)) {
      winners.set(property, { value, important });
    }
  }
  return winners;
}

export function getContentVisibilityState(
  element: Element,
  inheritedTextHidden = false,
): { omit: boolean; hideText: boolean } {
  const style = element.getAttribute("style");
  const declarations = style ? getVisibilityDeclarations(style) : undefined;
  const display = declarations?.get("display")?.value;
  const contentVisibility = declarations?.get("content-visibility")?.value;
  const opacity = declarations?.get("opacity")?.value;
  const omit = element.hasAttribute("hidden") || display === "none" || contentVisibility === "hidden" ||
    (opacity !== undefined && Number.parseFloat(opacity) <= 0);
  const visibility = declarations?.get("visibility")?.value;
  const hideText = visibility === "hidden" || visibility === "collapse" ||
    (inheritedTextHidden && visibility !== "visible" && visibility !== "initial");
  return { omit, hideText };
}

/** Prune hidden prose from a detached document while retaining visible descendants. */
export function pruneHiddenContent(root: Element): void {
  type Frame = { element: Element; hidden: boolean; closing?: boolean };
  const pending: Frame[] = [{ element: root, hidden: false }];
  while (pending.length > 0) {
    const { element, hidden, closing } = pending.pop()!;
    if (closing) {
      if (element !== root && !element.firstElementChild) element.remove();
      continue;
    }
    const visibility = getContentVisibilityState(element, hidden);
    if (NON_PROSE_ELEMENTS.has(element.localName.toLowerCase()) || visibility.omit) {
      if (element === root) root.replaceChildren();
      else element.remove();
      continue;
    }
    const textHidden = visibility.hideText;
    if (textHidden) {
      pending.push({ element, hidden: textHidden, closing: true });
      for (const child of Array.from(element.childNodes)) {
        if (child.nodeType !== 1) child.remove();
      }
    }
    for (let child = element.lastElementChild; child; child = child.previousElementSibling) {
      pending.push({ element: child, hidden: textHidden });
    }
  }
}

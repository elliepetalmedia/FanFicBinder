const HIDDEN_TEXT_ELEMENTS = new Set(["head", "script", "style", "template", "noscript"]);

export function hasVisuallyHiddenStyle(style: string): boolean {
  return style.split(";").some((declaration) => {
    const separator = declaration.indexOf(":");
    if (separator < 0) return false;
    const property = declaration.slice(0, separator).trim().toLowerCase();
    const value = declaration.slice(separator + 1).trim().replace(/\s*!important\s*$/i, "").trim().toLowerCase();
    if (property === "display") return value === "none";
    if (property === "visibility") return value === "hidden" || value === "collapse";
    if (property === "content-visibility") return value === "hidden";
    return property === "opacity" && /^[+-]?(?:0(?:\.0*)?|\.0+)$/.test(value);
  });
}

/** Visibility policy shared by the binder's word count and exported content. */
export function isVisuallyHiddenElement(element: Element): boolean {
  return HIDDEN_TEXT_ELEMENTS.has(element.localName.toLowerCase()) ||
    element.hasAttribute("hidden") ||
    hasVisuallyHiddenStyle(element.getAttribute("style") ?? "");
}

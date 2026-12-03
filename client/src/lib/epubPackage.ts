const CONTAINER_NS = "urn:oasis:names:tc:opendocument:xmlns:container";
const OPF_NS = "http://www.idpf.org/2007/opf";
const DC_NS = "http://purl.org/dc/elements/1.1/";
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const EPUB_NS = "http://www.idpf.org/2007/ops";
const NCX_NS = "http://www.daisy.org/z3986/2005/ncx/";
const XMLENC_NS = "http://www.w3.org/2001/04/xmlenc#";
const IDPF_FONT_OBFUSCATION = "http://www.idpf.org/2008/embedding";
const ADOBE_FONT_OBFUSCATION = "http://ns.adobe.com/pdf/enc#RC";
const PACKAGE_MEDIA_TYPE = "application/oebps-package+xml";
const XML_MAX_BYTES = 2 * 1024 * 1024;
const XML_MAX_NODES = 100_000;
const XML_PARSE_TIME_LIMIT_MS = 2_000;
const NAV_MAX_NODES = 10_000;
const NAV_MAX_DEPTH = 128;

export interface EpubReader {
  readonly entryCount: number;
  readonly paths: readonly string[];
  size(path: string): number | undefined;
  read(path: string, maxBytes?: number): Promise<Uint8Array>;
}

export interface EpubMetadata {
  titles: string[];
  creators: Array<{ name: string; fileAs?: string; role?: string }>;
  identifiers: Array<{ value: string; id?: string; scheme?: string }>;
  languages: string[];
  language?: string;
  publishers: string[];
  descriptions: string[];
  subjects: string[];
  dates: string[];
  rights: string[];
  sources: string[];
  contributors: string[];
  types: string[];
  formats: string[];
  relations: string[];
  coverages: string[];
  collections: string[];
  series: string[];
  seriesIndexes: string[];
  modified?: string;
  calibreSeries: string[];
  calibreSeriesIndexes: string[];
  calibreRatings: string[];
  recognizedExtensions: Array<{ name: string; value: string }>;
  unsupportedMetadata: Array<{ name: string; value: string }>;
}

export interface EpubManifestItem {
  id: string;
  href: string;
  path?: string;
  mediaType: string;
  properties: string[];
  fallback?: string;
}

export interface EpubSpineItem {
  idref: string;
  path?: string;
  mediaType?: string;
  linear: boolean;
}

export interface EpubNavigationEntry {
  label: string;
  href?: string;
  path?: string;
  fragment?: string;
  children: EpubNavigationEntry[];
}

export interface EpubPackage {
  packagePath: string;
  version: string;
  metadata: EpubMetadata;
  manifest: EpubManifestItem[];
  spine: EpubSpineItem[];
  navigation: {
    source: "epub3-nav" | "epub2-ncx" | null;
    path?: string;
    paths: string[];
    items: EpubNavigationEntry[];
    pageListCount: number | null;
  };
  cover?: EpubManifestItem;
  coverDeclared: boolean;
  coverReference?: string;
  coverPagePaths: string[];
  protectedPaths: string[];
  obfuscatedFontPaths: string[];
  hasEncryption: boolean;
  hasSignatures: boolean;
  layout: "fixed" | "reflowable" | "unknown";
  warnings: string[];
}

export class EpubPackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EpubPackageError";
  }
}

function getElements(node: ParentNode, namespace: string, localName: string): Element[] {
  return Array.from((node as Document | Element).getElementsByTagNameNS(namespace, localName));
}

function directElements(node: ParentNode, namespace: string, localName: string): Element[] {
  return Array.from(node.children).filter(
    (child) => child.namespaceURI === namespace && child.localName === localName,
  );
}

function firstDirect(node: ParentNode, namespace: string, localName: string): Element | undefined {
  return directElements(node, namespace, localName)[0];
}

function normalizedText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function decodeXmlBytes(bytes: Uint8Array): string {
  try {
    if (
      bytes.length >= 2 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xfe
    ) {
      return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    }
    if (
      bytes.length >= 2 &&
      bytes[0] === 0xfe &&
      bytes[1] === 0xff
    ) {
      return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
    }
    if (
      bytes.length >= 4 &&
      bytes[0] === 0x3c &&
      bytes[1] === 0x00 &&
      bytes[2] === 0x3f &&
      bytes[3] === 0x00
    ) {
      return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    }
    if (
      bytes.length >= 4 &&
      bytes[0] === 0x00 &&
      bytes[1] === 0x3c &&
      bytes[2] === 0x00 &&
      bytes[3] === 0x3f
    ) {
      return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new EpubPackageError("An EPUB XML document has an unsupported text encoding.");
  }
}

function removeSupportedDoctype(xml: string): string {
  if (!/<!DOCTYPE\b/i.test(xml)) return xml;

  const legacyDoctypes = [
    /^\s*<!DOCTYPE\s+package\s+PUBLIC\s+"-\/\/NISO\/\/DTD OPF 2\.0\/\/EN"\s+"http:\/\/www\.idpf\.org\/2007\/opf\.dtd"\s*>\s*$/i,
    /^\s*<!DOCTYPE\s+ncx\s+PUBLIC\s+"-\/\/NISO\/\/DTD ncx 2005-1\/\/EN"\s+"http:\/\/www\.daisy\.org\/z3986\/2005\/ncx-2005-1\.dtd"\s*>\s*$/i,
    /^\s*<!DOCTYPE\s+html\s*>\s*$/i,
    /^\s*<!DOCTYPE\s+html\s+PUBLIC\s+"-\/\/W3C\/\/DTD XHTML 1\.0 Strict\/\/EN"\s+"http:\/\/www\.w3\.org\/TR\/xhtml1\/DTD\/xhtml1-strict\.dtd"\s*>\s*$/i,
    /^\s*<!DOCTYPE\s+html\s+PUBLIC\s+"-\/\/W3C\/\/DTD XHTML 1\.0 Transitional\/\/EN"\s+"http:\/\/www\.w3\.org\/TR\/xhtml1\/DTD\/xhtml1-transitional\.dtd"\s*>\s*$/i,
    /^\s*<!DOCTYPE\s+html\s+PUBLIC\s+"-\/\/W3C\/\/DTD XHTML 1\.0 Frameset\/\/EN"\s+"http:\/\/www\.w3\.org\/TR\/xhtml1\/DTD\/xhtml1-frameset\.dtd"\s*>\s*$/i,
    /^\s*<!DOCTYPE\s+html\s+PUBLIC\s+"-\/\/W3C\/\/DTD XHTML 1\.1\/\/EN"\s+"http:\/\/www\.w3\.org\/TR\/xhtml11\/DTD\/xhtml11\.dtd"\s*>\s*$/i,
  ];
  const match = xml.match(/<!DOCTYPE[\s\S]*?>/i);
  if (!match || !legacyDoctypes.some((pattern) => pattern.test(match[0]))) {
    throw new EpubPackageError("An EPUB XML document contains an unsupported document type declaration.");
  }

  const withoutDoctype = xml.replace(match[0], "");
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(withoutDoctype)) {
    throw new EpubPackageError("An EPUB XML document contains unsupported document type declarations or entities.");
  }
  return withoutDoctype;
}

export function parseSafeEpubXml(bytes: Uint8Array, maxBytes = XML_MAX_BYTES): Document {
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 0 ||
    bytes.byteLength > XML_MAX_BYTES ||
    bytes.byteLength > maxBytes
  ) {
    throw new EpubPackageError("An EPUB XML document exceeds the inspection size limit.");
  }
  const xml = removeSupportedDoctype(decodeXmlBytes(bytes));
  if (/<\?xml-stylesheet\b/i.test(xml)) {
    throw new EpubPackageError("An EPUB XML document contains an unsupported stylesheet instruction.");
  }

  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const document = new DOMParser().parseFromString(xml, "application/xml");
  const ended = typeof performance !== "undefined" ? performance.now() : Date.now();
  if (ended - started > XML_PARSE_TIME_LIMIT_MS) {
    throw new EpubPackageError("An EPUB XML document took too long to parse.");
  }
  const root = document.documentElement;
  if (
    !root ||
    root.localName === "parsererror" ||
    document.getElementsByTagName("parsererror").length > 0
  ) {
    throw new EpubPackageError("An EPUB XML document is malformed.");
  }
  const pending: Node[] = [document];
  let nodeCount = 0;
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    nodeCount += 1;
    if (nodeCount > XML_MAX_NODES) {
      throw new EpubPackageError("An EPUB XML document contains too many nodes.");
    }
    for (let index = 0; index < current.childNodes.length; index += 1) {
      const child = current.childNodes.item(index);
      if (child) pending.push(child);
    }
  }
  return document;
}

async function readXml(reader: EpubReader, path: string): Promise<Document> {
  const size = reader.size(path);
  if (size === undefined) throw new EpubPackageError("An EPUB package resource is missing.");
  if (size > XML_MAX_BYTES) throw new EpubPackageError("An EPUB XML document exceeds the inspection size limit.");
  return parseSafeEpubXml(await reader.read(path, XML_MAX_BYTES));
}

export function resolveEpubArchiveReference(
  reference: string,
  baseFile: string,
): { path: string; fragment?: string } | undefined {
  const trimmed = reference.trim();
  if (!trimmed || /^[a-z][a-z\d+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) return undefined;

  const hashIndex = trimmed.indexOf("#");
  const beforeFragment = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const rawFragment = hashIndex >= 0 ? trimmed.slice(hashIndex + 1) : undefined;
  if (beforeFragment.includes("?") || beforeFragment.startsWith("/")) return undefined;

  let fragment: string | undefined;
  if (rawFragment !== undefined) {
    try {
      fragment = decodeURIComponent(rawFragment);
    } catch {
      return undefined;
    }
    if (fragment.includes("\0")) return undefined;
  }

  const rawPath = beforeFragment;
  if (rawPath === "") {
    return { path: baseFile, ...(fragment !== undefined ? { fragment } : {}) };
  }
  const baseDirectory = baseFile.includes("/")
    ? baseFile.slice(0, baseFile.lastIndexOf("/"))
    : "";
  const segments = rawPath === "" ? [] : rawPath.split("/");
  if (segments.some((segment) => segment === "")) return undefined;

  const resolved = baseDirectory ? baseDirectory.split("/") : [];
  for (const segment of segments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return undefined;
    }
    if (
      ((decoded === "." || decoded === "..") && segment.includes("%")) ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      return undefined;
    }
    if (decoded === ".") continue;
    if (decoded === "..") {
      if (resolved.length === 0) return undefined;
      resolved.pop();
      continue;
    }
    resolved.push(decoded);
  }
  if (resolved.length === 0) return undefined;
  return { path: resolved.join("/"), ...(fragment !== undefined ? { fragment } : {}) };
}

function pathHref(path: string, fragment?: string): string {
  return fragment === undefined ? path : path + "#" + encodeURIComponent(fragment);
}

function isFontMediaType(mediaType: string): boolean {
  return /^(?:font\/|application\/(?:font-|x-font-|vnd\.ms-opentype$))/i.test(mediaType);
}

function readMetadata(metadataElement: Element): EpubMetadata {
  const values = (name: string) =>
    directElements(metadataElement, DC_NS, name)
      .map((element) => normalizedText(element.textContent))
      .filter(Boolean);
  const creatorElements = directElements(metadataElement, DC_NS, "creator");
  const creatorsById = new Map<string, { name: string; fileAs?: string; role?: string }>();
  const creators = creatorElements
    .map((element) => {
      const name = normalizedText(element.textContent);
      if (!name) return undefined;
      const creator: { name: string; fileAs?: string; role?: string } = { name };
      const fileAs =
        element.getAttributeNS(OPF_NS, "file-as") ||
        element.getAttribute("opf:file-as");
      const role =
        element.getAttributeNS(OPF_NS, "role") ||
        element.getAttribute("opf:role");
      if (fileAs) creator.fileAs = fileAs;
      if (role) creator.role = role;
      if (element.id) creatorsById.set(element.id, creator);
      return creator;
    })
    .filter((item): item is { name: string; fileAs?: string; role?: string } => Boolean(item));

  const identifiers = directElements(metadataElement, DC_NS, "identifier")
    .map((element) => {
      const value = normalizedText(element.textContent);
      if (!value) return undefined;
      const identifier: { value: string; id?: string; scheme?: string } = { value };
      if (element.id) identifier.id = element.id;
      const scheme = element.getAttributeNS(OPF_NS, "scheme") || element.getAttribute("opf:scheme");
      if (scheme) identifier.scheme = scheme;
      return identifier;
    })
    .filter((item): item is { value: string; id?: string; scheme?: string } => Boolean(item));

  const result: EpubMetadata = {
    titles: values("title"),
    creators,
    identifiers,
    languages: values("language"),
    language: values("language")[0],
    publishers: values("publisher"),
    descriptions: values("description"),
    subjects: values("subject"),
    dates: values("date"),
    rights: values("rights"),
    sources: values("source"),
    contributors: values("contributor"),
    types: values("type"),
    formats: values("format"),
    relations: values("relation"),
    coverages: values("coverage"),
    collections: [],
    series: [],
    seriesIndexes: [],
    calibreSeries: [],
    calibreSeriesIndexes: [],
    calibreRatings: [],
    recognizedExtensions: [],
    unsupportedMetadata: [],
  };

  const metas = directElements(metadataElement, OPF_NS, "meta");
  const collectionIds = new Map<string, string>();
  const seriesCollectionIds = new Set<string>();
  const groupPositions = new Map<string, string>();
  for (const meta of metas) {
    const property = normalizedText(meta.getAttribute("property"));
    const name = normalizedText(meta.getAttribute("name"));
    const value = normalizedText(meta.textContent) || normalizedText(meta.getAttribute("content"));
    const refines = normalizedText(meta.getAttribute("refines"));

    if (refines.startsWith("#")) {
      const target = creatorsById.get(refines.slice(1));
      if (target && property === "file-as" && value) target.fileAs = value;
      if (target && property === "role" && value) target.role = value;
      if (property === "identifier-type" && value) {
        const identifier = identifiers.find((entry) => entry.id === refines.slice(1));
        if (identifier) identifier.scheme = value;
      }
      if (property === "collection-type" && value.toLowerCase() === "series") {
        seriesCollectionIds.add(refines.slice(1));
      }
      if (property === "group-position" && value) groupPositions.set(refines.slice(1), value);
      continue;
    }

    if (property === "dcterms:modified") {
      if (value) result.modified = value;
    } else if (property === "belongs-to-collection") {
      if (value) {
        result.collections.push(value);
        const id = normalizedText(meta.getAttribute("id"));
        if (id) collectionIds.set(id, value);
      }
    } else if (name.toLowerCase() === "calibre:series") {
      if (value) {
        result.calibreSeries.push(value);
        result.recognizedExtensions.push({ name: "calibre:series", value });
      }
    } else if (name.toLowerCase() === "calibre:series_index") {
      if (value) {
        result.calibreSeriesIndexes.push(value);
        result.recognizedExtensions.push({ name: "calibre:series_index", value });
      }
    } else if (name.toLowerCase() === "calibre:rating") {
      if (value) {
        result.calibreRatings.push(value);
        result.recognizedExtensions.push({ name: "calibre:rating", value });
      }
    } else if (name.toLowerCase().startsWith("calibre:")) {
      if (value) result.recognizedExtensions.push({ name, value });
    } else if (property || name) {
      result.unsupportedMetadata.push({ name: property || name, value });
    }
  }
  seriesCollectionIds.forEach((id) => {
    const collection = collectionIds.get(id);
    if (collection) {
      if (!result.series.includes(collection)) result.series.push(collection);
      const position = groupPositions.get(id);
      if (position) result.seriesIndexes.push(position);
    }
  });
  return result;
}

function metadataLayout(metadataElement: Element, warnings: string[]): EpubPackage["layout"] {
  const declared: Array<"fixed" | "reflowable"> = [];
  for (const meta of directElements(metadataElement, OPF_NS, "meta")) {
    const property = normalizedText(meta.getAttribute("property"));
    const name = normalizedText(meta.getAttribute("name")).toLowerCase();
    const value = (normalizedText(meta.textContent) || normalizedText(meta.getAttribute("content"))).toLowerCase();
    if (property === "rendition:layout") {
      if (value === "pre-paginated") declared.push("fixed");
      else if (value === "reflowable") declared.push("reflowable");
    }
    if (name === "fixed-layout") {
      if (value === "true" || value === "yes") declared.push("fixed");
      else if (value === "false" || value === "no") declared.push("reflowable");
    }
  }
  const distinct = Array.from(new Set(declared));
  if (distinct.length > 1) {
    warnings.push("Conflicting fixed-layout metadata was found.");
    return "unknown";
  }
  return distinct[0] ?? "unknown";
}

function readHtmlNavigation(
  document: Document,
  navigationPath: string,
  paths: Set<string>,
  warnings: string[],
): { items: EpubNavigationEntry[]; pageListCount: number | null } {
  let visitedNodes = 0;
  let pageListNodes = 0;
  const navs = getElements(document, XHTML_NS, "nav");
  const tocNavs = navs.filter((nav) =>
    (nav.getAttributeNS(EPUB_NS, "type") || nav.getAttribute("epub:type") || "")
      .split(/\s+/)
      .includes("toc"),
  );
  const pageNavs = navs.filter((nav) =>
    (nav.getAttributeNS(EPUB_NS, "type") || nav.getAttribute("epub:type") || "")
      .split(/\s+/)
      .includes("page-list"),
  );
  if (tocNavs.length > 1) warnings.push("More than one EPUB 3 table of contents was found.");
  if (tocNavs.length === 0) warnings.push("The EPUB 3 navigation document has no table of contents.");
  if (pageNavs.length > 1) warnings.push("More than one EPUB 3 page list was found.");

  const countListItems = (list: Element, depth = 0): number => {
    if (depth > NAV_MAX_DEPTH) throw new EpubPackageError("The EPUB navigation is too deeply nested.");
    return directElements(list, XHTML_NS, "li").reduce((count, item) => {
      pageListNodes += 1;
      if (pageListNodes > NAV_MAX_NODES) {
        throw new EpubPackageError("The EPUB navigation contains too many entries.");
      }
      const nested = directElements(item, XHTML_NS, "ol").reduce(
        (nestedCount, child) => nestedCount + countListItems(child, depth + 1),
        0,
      );
      return count + 1 + nested;
    }, 0);
  };

  const makeEntries = (list: Element, depth = 0): EpubNavigationEntry[] => {
    if (depth > NAV_MAX_DEPTH) throw new EpubPackageError("The EPUB navigation is too deeply nested.");
    return directElements(list, XHTML_NS, "li").map((listItem) => {
      visitedNodes += 1;
      if (visitedNodes > NAV_MAX_NODES) {
        throw new EpubPackageError("The EPUB navigation contains too many entries.");
      }
      const target = Array.from(listItem.children).find(
        (child) =>
          child.namespaceURI === XHTML_NS &&
          (child.localName === "a" || child.localName === "span"),
      );
      const label =
        normalizedText(target?.textContent) ||
        normalizedText(target?.getAttribute("aria-label")) ||
        normalizedText(target?.getAttribute("title")) ||
        normalizedText(listItem.textContent);
      const rawHref = target?.getAttribute("href") ?? "";
    const resolved = rawHref ? resolveEpubArchiveReference(rawHref, navigationPath) : undefined;
      if (rawHref && (!resolved || !paths.has(resolved.path))) {
        warnings.push("A navigation link points to a resource that could not be resolved.");
      }
      const nestedList = directElements(listItem, XHTML_NS, "ol")[0];
      const item: EpubNavigationEntry = {
        label,
        children: nestedList ? makeEntries(nestedList, depth + 1) : [],
      };
      if (resolved && paths.has(resolved.path)) {
        item.path = resolved.path;
        item.href = pathHref(resolved.path, resolved.fragment);
        if (resolved.fragment !== undefined) item.fragment = resolved.fragment;
      }
      return item;
    });
  };

  const tocList = tocNavs[0] ? getElements(tocNavs[0], XHTML_NS, "ol")[0] : undefined;
  const pageList = pageNavs[0] ? getElements(pageNavs[0], XHTML_NS, "ol")[0] : undefined;
  return {
    items: tocList ? makeEntries(tocList) : [],
    pageListCount: pageList ? countListItems(pageList) : null,
  };
}

function readNcxNavigation(
  document: Document,
  navigationPath: string,
  paths: Set<string>,
  warnings: string[],
): { items: EpubNavigationEntry[]; pageListCount: number | null } {
  let visitedNodes = 0;
  const makePoints = (parent: Element, depth = 0): EpubNavigationEntry[] => {
    if (depth > NAV_MAX_DEPTH) throw new EpubPackageError("The EPUB navigation is too deeply nested.");
    return directElements(parent, NCX_NS, "navPoint").map((point) => {
      visitedNodes += 1;
      if (visitedNodes > NAV_MAX_NODES) {
        throw new EpubPackageError("The EPUB navigation contains too many entries.");
      }
      const labelElement = getElements(point, NCX_NS, "navLabel")[0];
      const label = normalizedText(labelElement?.textContent);
      const content = getElements(point, NCX_NS, "content")[0];
      const rawHref = content?.getAttribute("src") ?? "";
      const resolved = rawHref ? resolveEpubArchiveReference(rawHref, navigationPath) : undefined;
      if (rawHref && (!resolved || !paths.has(resolved.path))) {
        warnings.push("An NCX link points to a resource that could not be resolved.");
      }
      const item: EpubNavigationEntry = {
        label,
        children: makePoints(point, depth + 1),
      };
      if (resolved && paths.has(resolved.path)) {
        item.path = resolved.path;
        item.href = pathHref(resolved.path, resolved.fragment);
        if (resolved.fragment !== undefined) item.fragment = resolved.fragment;
      }
      return item;
    });
  };

  const navMap = getElements(document, NCX_NS, "navMap")[0];
  const pageList = getElements(document, NCX_NS, "pageList")[0];
  if (!navMap) warnings.push("The NCX document has no navigation map.");
  const pageTargets = pageList ? getElements(pageList, NCX_NS, "pageTarget") : [];
  if (pageTargets.length > NAV_MAX_NODES) {
    throw new EpubPackageError("The EPUB page list contains too many entries.");
  }
  const pageListCount = pageList ? pageTargets.length : null;
  return {
    items: navMap ? makePoints(navMap) : [],
    pageListCount,
  };
}

async function readEncryption(
  reader: EpubReader,
  paths: Set<string>,
  manifest: EpubManifestItem[],
  warnings: string[],
): Promise<{ hasEncryption: boolean; protectedPaths: string[]; obfuscatedFontPaths: string[] }> {
  if (!paths.has("META-INF/encryption.xml")) {
    return { hasEncryption: false, protectedPaths: [], obfuscatedFontPaths: [] };
  }
  const document = await readXml(reader, "META-INF/encryption.xml");
  const encryptedData = getElements(document, XMLENC_NS, "EncryptedData");
  if (encryptedData.length === 0) {
    throw new EpubPackageError("The EPUB encryption declaration is not supported.");
  }

  const encryptedResources = new Map<string, string>();
  for (const encrypted of encryptedData) {
    const algorithm = getElements(encrypted, XMLENC_NS, "EncryptionMethod")[0]?.getAttribute("Algorithm") ?? "";
    const uri = getElements(encrypted, XMLENC_NS, "CipherReference")[0]?.getAttribute("URI") ?? "";
    const resolved = resolveEpubArchiveReference(uri, "");
    if (
      !algorithm ||
      !resolved ||
      resolved.fragment !== undefined ||
      !paths.has(resolved.path)
    ) {
      throw new EpubPackageError("The EPUB contains an unsupported or ambiguous encryption declaration.");
    }
    const previous = encryptedResources.get(resolved.path);
    if (previous) {
      throw new EpubPackageError("The EPUB contains conflicting encryption declarations.");
    }
    encryptedResources.set(resolved.path, algorithm);
  }

  const protectedPaths: string[] = [];
  const obfuscatedFontPaths: string[] = [];
  encryptedResources.forEach((algorithm, path) => {
    const item = manifest.find((candidate) => candidate.path === path);
    const knownFontAlgorithm =
      algorithm === IDPF_FONT_OBFUSCATION || algorithm === ADOBE_FONT_OBFUSCATION;
    if (knownFontAlgorithm && item && isFontMediaType(item.mediaType)) {
      obfuscatedFontPaths.push(path);
    } else {
      protectedPaths.push(path);
    }
  });
  if (protectedPaths.length > 0) {
    warnings.push("The EPUB declares encrypted resources that cannot be inspected.");
    throw new EpubPackageError("This EPUB contains encrypted content that the inspector cannot read.");
  }
  return { hasEncryption: true, protectedPaths, obfuscatedFontPaths };
}

export function resolveEpubPackagePath(container: Document, paths: ReadonlySet<string>): string {
  const containerRoot = container.documentElement;
  if (containerRoot.localName !== "container" || containerRoot.namespaceURI !== CONTAINER_NS) {
    throw new EpubPackageError("The EPUB container document has an unsupported structure.");
  }
  const rootfilesContainers = directElements(containerRoot, CONTAINER_NS, "rootfiles");
  if (rootfilesContainers.length !== 1) {
    throw new EpubPackageError("The EPUB container must have exactly one rootfiles declaration.");
  }
  const rootfiles = directElements(rootfilesContainers[0], CONTAINER_NS, "rootfile");
  if (rootfiles.length === 0) throw new EpubPackageError("The EPUB container declares no package document.");
  if (rootfiles.length > 1) {
    throw new EpubPackageError("This EPUB has multiple package documents or renditions, which are not supported.");
  }

  const rootfile = rootfiles[0];
  if (rootfile.getAttribute("media-type") !== PACKAGE_MEDIA_TYPE) {
    throw new EpubPackageError("The EPUB package document uses an unsupported media type.");
  }
  const packageReference = resolveEpubArchiveReference(rootfile.getAttribute("full-path") ?? "", "");
  if (
    !packageReference ||
    packageReference.fragment !== undefined ||
    !paths.has(packageReference.path)
  ) {
    throw new EpubPackageError("The EPUB package document path is unsafe or missing.");
  }
  return packageReference.path;
}

export async function parseEpubPackage(reader: EpubReader): Promise<EpubPackage> {
  const paths = new Set(reader.paths);
  const warnings: string[] = [];

  if (!paths.has("mimetype")) {
    throw new EpubPackageError("This file is missing the required EPUB mimetype entry.");
  }
  const mimetypeBytes = await reader.read("mimetype", 64);
  if (new TextDecoder("ascii").decode(mimetypeBytes) !== "application/epub+zip") {
    throw new EpubPackageError("This file does not declare the EPUB media type.");
  }
  if (!paths.has("META-INF/container.xml")) {
    throw new EpubPackageError("This file is missing META-INF/container.xml.");
  }

  const packagePath = resolveEpubPackagePath(await readXml(reader, "META-INF/container.xml"), paths);
  const packageDocument = await readXml(reader, packagePath);
  const packageRoot = packageDocument.documentElement;
  if (packageRoot.localName !== "package" || packageRoot.namespaceURI !== OPF_NS) {
    throw new EpubPackageError("The EPUB package document has an unsupported structure.");
  }

  const version = normalizedText(packageRoot.getAttribute("version"));
  if (!/^(?:2\.0(?:\.1)?|3\.(?:0(?:\.1)?|1|2|3))$/.test(version)) {
    throw new EpubPackageError("This EPUB package version is not supported.");
  }
  const metadataElements = directElements(packageRoot, OPF_NS, "metadata");
  const manifestElements = directElements(packageRoot, OPF_NS, "manifest");
  const spineElements = directElements(packageRoot, OPF_NS, "spine");
  if (
    metadataElements.length !== 1 ||
    manifestElements.length !== 1 ||
    spineElements.length !== 1
  ) {
    throw new EpubPackageError("The EPUB package has missing or ambiguous metadata, manifest, or spine information.");
  }
  const metadataElement = metadataElements[0];
  const manifestElement = manifestElements[0];
  const spineElement = spineElements[0];

  const manifest: EpubManifestItem[] = [];
  const ids = new Set<string>();
  let coverPropertyDeclared = false;
  let coverPropertyReference: string | undefined;
  for (const element of directElements(manifestElement, OPF_NS, "item")) {
    const id = normalizedText(element.getAttribute("id"));
    const href = normalizedText(element.getAttribute("href"));
    const mediaType = normalizedText(element.getAttribute("media-type"));
    const properties = normalizedText(element.getAttribute("properties")).split(/\s+/).filter(Boolean);
    if (properties.includes("cover-image")) {
      coverPropertyDeclared = true;
      coverPropertyReference ??= id || href || undefined;
    }
    if (!id || !href || !mediaType) {
      warnings.push("A manifest item is missing an identifier, path, or media type.");
      continue;
    }
    if (ids.has(id)) throw new EpubPackageError("The EPUB manifest contains duplicate item identifiers.");
    ids.add(id);
    const resolved = resolveEpubArchiveReference(href, packagePath);
    if (!resolved) {
      warnings.push("A manifest item has an unsafe or unsupported path.");
    } else if (!paths.has(resolved.path)) {
      warnings.push("A manifest item points to a missing archive resource.");
    }
    const fallback = normalizedText(element.getAttribute("fallback")) || undefined;
    manifest.push({
      id,
      href,
      ...(resolved && paths.has(resolved.path) ? { path: resolved.path } : {}),
      mediaType,
      properties,
      ...(fallback ? { fallback } : {}),
    });
  }
  const manifestById = new Map(manifest.map((item) => [item.id, item]));

  const spine: EpubSpineItem[] = [];
  for (const itemref of directElements(spineElement, OPF_NS, "itemref")) {
    const idref = normalizedText(itemref.getAttribute("idref"));
    const manifestItem = manifestById.get(idref);
    if (!manifestItem) {
      warnings.push("A spine entry refers to a missing manifest item.");
    }
    const linearValue = normalizedText(itemref.getAttribute("linear")).toLowerCase();
    if (linearValue && linearValue !== "yes" && linearValue !== "no") {
      warnings.push("A spine entry has an unrecognized linear value.");
    }
    spine.push({
      idref,
      ...(manifestItem?.path ? { path: manifestItem.path } : {}),
      ...(manifestItem ? { mediaType: manifestItem.mediaType } : {}),
      linear: linearValue !== "no",
    });
  }

  const metadata = readMetadata(metadataElement);
  const layout = metadataLayout(metadataElement, warnings);
  const coverPropertyItems = manifest.filter((item) => item.properties.includes("cover-image"));
  if (coverPropertyItems.length > 1) warnings.push("More than one cover image was declared.");
  const coverMetas = directElements(metadataElement, OPF_NS, "meta").filter(
    (meta) => normalizedText(meta.getAttribute("name")).toLowerCase() === "cover",
  );
  if (coverMetas.length > 1) warnings.push("More than one EPUB 2 cover declaration was found.");
  const coverMeta = coverMetas[0];
  const coverId =
    coverPropertyItems[0]?.id ??
    normalizedText(coverMeta?.getAttribute("content")) ??
    undefined;
  const cover = coverId ? manifestById.get(coverId) : undefined;
  if (coverId && !cover) warnings.push("The declared cover does not resolve to a manifest item.");
  if (cover && !cover.mediaType.startsWith("image/")) {
    warnings.push("The declared cover resource is not an image.");
  }
  const coverPagePaths: string[] = [];
  const guideNavigationPaths: string[] = [];
  const coverGuideReferences: string[] = [];
  let coverGuideDeclared = false;
  const guide = firstDirect(packageRoot, OPF_NS, "guide");
  if (guide) {
    for (const reference of directElements(guide, OPF_NS, "reference")) {
      const type = normalizedText(reference.getAttribute("type")).toLowerCase();
      if (type !== "cover" && type !== "toc") continue;
      const href = normalizedText(reference.getAttribute("href"));
      const resolved = resolveEpubArchiveReference(href, packagePath);
      if (type === "toc") {
        if (resolved && paths.has(resolved.path)) guideNavigationPaths.push(resolved.path);
        else warnings.push("The EPUB guide contains an unresolved table-of-contents reference.");
        continue;
      }
      coverGuideDeclared = true;
      if (href) coverGuideReferences.push(href);
      if (resolved && paths.has(resolved.path)) coverPagePaths.push(resolved.path);
      else warnings.push("The EPUB guide contains an unresolved cover page reference.");
    }
  }

  const encryption = await readEncryption(reader, paths, manifest, warnings);

  const navItems = manifest.filter((item) => item.properties.includes("nav"));
  if (navItems.length > 1) warnings.push("More than one EPUB 3 navigation document was declared.");
  const ncxId = normalizedText(spineElement.getAttribute("toc"));
  const ncxCandidates = manifest.filter((item) => item.mediaType === "application/x-dtbncx+xml");
  const declaredNcx = ncxId ? manifestById.get(ncxId) : undefined;
  let ncxItem: EpubManifestItem | undefined;
  if (declaredNcx?.mediaType === "application/x-dtbncx+xml") {
    ncxItem = declaredNcx;
  } else if (ncxCandidates.length === 1) {
    ncxItem = ncxCandidates[0];
  }
  if (ncxId && declaredNcx?.mediaType !== "application/x-dtbncx+xml") {
    warnings.push("The spine's NCX reference is missing or invalid.");
  }
  let navigation: EpubPackage["navigation"] = {
    source: null,
    paths: [],
    items: [],
    pageListCount: null,
  };
  const navigationPaths = Array.from(
    new Set([
      ...guideNavigationPaths,
      ...navItems.map((item) => item.path).filter((path): path is string => Boolean(path)),
      ...ncxCandidates.map((item) => item.path).filter((path): path is string => Boolean(path)),
    ]),
  );
  if (navItems.length > 1 || (ncxCandidates.length > 1 && !ncxItem)) {
    warnings.push("Navigation could not be selected unambiguously.");
  }
  if (navItems.length === 1 && navItems[0].path) {
    const navPath = navItems[0].path;
    try {
      const parsed = readHtmlNavigation(await readXml(reader, navPath), navPath, paths, warnings);
      navigation = { source: "epub3-nav", path: navPath, paths: navigationPaths, ...parsed };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      warnings.push("The EPUB 3 navigation document could not be parsed.");
      navigation = { ...navigation, path: navPath, paths: navigationPaths };
    }
  }
  if (navigation.source === null && navItems.length <= 1 && ncxItem?.path) {
    try {
      const parsed = readNcxNavigation(await readXml(reader, ncxItem.path), ncxItem.path, paths, warnings);
      navigation = { source: "epub2-ncx", path: ncxItem.path, paths: navigationPaths, ...parsed };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      warnings.push("The EPUB 2 NCX document could not be parsed.");
      navigation = { ...navigation, path: ncxItem.path, paths: navigationPaths };
    }
  }
  if (navigation.paths.length === 0) navigation.paths = navigationPaths;

  const hasSignatures = paths.has("META-INF/signatures.xml");

  return {
    packagePath,
    version,
    metadata,
    manifest,
    spine,
    navigation,
    ...(cover ? { cover } : {}),
    coverDeclared: coverPropertyDeclared || Boolean(coverMeta) || coverGuideDeclared,
    ...(coverId || coverPropertyReference || coverGuideReferences[0]
      ? { coverReference: coverId || coverPropertyReference || coverGuideReferences[0] }
      : {}),
    coverPagePaths: Array.from(new Set(coverPagePaths)),
    protectedPaths: encryption.protectedPaths,
    obfuscatedFontPaths: encryption.obfuscatedFontPaths,
    hasEncryption: encryption.hasEncryption,
    hasSignatures,
    layout,
    warnings: Array.from(new Set(warnings)),
  };
}

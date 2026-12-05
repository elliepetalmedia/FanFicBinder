import { inspectSafeRasterHeader, EPUB_CONTENT_LIMITS } from "./epubContent";
import { isSafeEpubArchiveFilePath } from "./epubArchive";
import { parseEditableEpubXml } from "./epubEditablePackage";
import {
  EpubPackageError,
  parseSafeEpubXml,
  resolveEpubArchiveReference,
  type EpubPackage,
  type EpubReader,
} from "./epubPackage";

const OPF_NS = "http://www.idpf.org/2007/opf";
const DC_NS = "http://purl.org/dc/elements/1.1/";
const EPUB_NS = "http://www.idpf.org/2007/ops";
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XML_LIMIT = 2 * 1024 * 1024;
const MAX_SPINE_SCAN_BYTES = EPUB_CONTENT_LIMITS.maxTotalDocumentBytes;
const MAX_NEW_RESOURCE_ATTEMPTS = 10_000;
const EPUB3_NAV_REQUIRED = "The EPUB 3 package must declare exactly one existing XHTML navigation document. For an older Binder export, create a new EPUB with the current Binder and open that copy.";

export type EpubCoverMarker = "epub3-cover-image" | "epub2-meta-cover";

export interface EpubCoverDiscovery {
  supported: boolean;
  reasons: string[];
  library: {
    status: "none" | "declared" | "ambiguous";
    path?: string;
    manifestId?: string;
    mediaType?: string;
    declaredBy: EpubCoverMarker[];
  };
  interior: {
    status: "none" | "simple" | "complex" | "ambiguous";
    path?: string;
    imagePath?: string;
    imageHref?: string;
    identifiedBy?: "guide" | "nav-landmark" | "epub-type";
    reason?: string;
  };
  /** Existing image paths used by one or more spine XHTML documents. */
  sharedImagePaths: string[];
}

export interface PreparedCover {
  bytes: Uint8Array;
  mediaType: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

export interface EpubCoverInteriorExpectation {
  path: string;
  beforeImagePath: string;
  beforeImageHref: string;
  afterImagePath: string;
  afterImageHref: string;
}

export interface EpubCoverMutationPlan {
  operation: "replace" | "add";
  packagePath: string;
  packageBytes: Uint8Array;
  writes: Array<{
    path: string;
    bytes: Uint8Array;
    kind: "cover-image" | "interior-cover-page";
  }>;
  expected: {
    version: string;
    uniqueIdentifier: string;
    coverPath: string;
    coverId: string;
    mediaType: PreparedCover["mediaType"];
    spineIds: string[];
    manifestIds: string[];
    navigation?: { id: string; href: string; properties: string[] };
    oldCoverId?: string;
    oldCoverPath?: string;
    coverHref: string;
    coverMetadata: "added" | "updated" | "unchanged";
    modified?: { mode: "added" | "updated"; value: string };
    interior?: EpubCoverInteriorExpectation;
  };
  summary: {
    library: "replaced" | "added";
    interior: "updated" | "unchanged" | "none";
    createdResource: boolean;
    retainedOldResource: boolean;
  };
  reasons: string[];
}

export interface EpubCoverVerificationOptions {
  beforeInterior?: Document;
  afterInterior?: Document;
}

export interface EpubCoverVerification {
  valid: boolean;
  reasons: string[];
}

interface ManifestRecord {
  element?: Element;
  id: string;
  href: string;
  path?: string;
  mediaType: string;
  properties: string[];
}

interface CoverDeclaration {
  marker: EpubCoverMarker;
  id: string;
  item?: ManifestRecord;
}

interface InteriorCandidate {
  path: string;
  identifiedBy: "guide" | "nav-landmark" | "epub-type";
  hasFragment: boolean;
}

interface InteriorPageAnalysis {
  supported: boolean;
  reason?: string;
  imagePath?: string;
  imageHref?: string;
  imageElement?: Element;
  imageCount: number;
}

function direct(parent: ParentNode, localName: string, namespace = OPF_NS): Element[] {
  return Array.from((parent as Element).children).filter(
    (element) => element.namespaceURI === namespace && element.localName === localName,
  );
}

function elements(document: Document, namespace: string, localName: string): Element[] {
  return Array.from(document.getElementsByTagNameNS(namespace, localName));
}

function normalized(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function tokens(value: string | null): string[] {
  return normalized(value).split(/\s+/).filter(Boolean);
}

function epub3NavigationItem(items: ManifestRecord[]): ManifestRecord | undefined {
  const candidates = items.filter(({ properties }) => properties.includes("nav"));
  const [navigation] = candidates;
  if (candidates.length === 1 && navigation.path && navigation.mediaType === "application/xhtml+xml"
      && navigation.properties.filter((property) => property === "nav").length === 1) {
    return navigation;
  }
}

function hasToken(element: Element, namespace: string, name: string, token: string): boolean {
  return tokens(element.getAttributeNS(namespace, name) ?? element.getAttribute(name)).includes(token);
}

function requirePackageDocument(document: Document, book: EpubPackage): {
  root: Element;
  metadata: Element;
  manifest: Element;
  spine: Element;
  items: ManifestRecord[];
} {
  const root = document.documentElement;
  if (root.namespaceURI !== OPF_NS || root.localName !== "package" || root.getAttribute("version") !== book.version) {
    throw new EpubPackageError("The EPUB package changed or uses an unsupported cover structure.");
  }
  const [metadata] = direct(root, "metadata");
  const [manifest] = direct(root, "manifest");
  const [spine] = direct(root, "spine");
  if (!metadata || direct(root, "metadata").length !== 1 || !manifest || direct(root, "manifest").length !== 1 ||
      !spine || direct(root, "spine").length !== 1) {
    throw new EpubPackageError("The EPUB package has missing or ambiguous cover structure.");
  }
  const items = direct(manifest, "item").map((element) => {
    const id = normalized(element.getAttribute("id"));
    const href = normalized(element.getAttribute("href"));
    const mediaType = normalized(element.getAttribute("media-type"));
    const resolved = resolveEpubArchiveReference(href, book.packagePath);
    return {
      element,
      id,
      href,
      ...(resolved ? { path: resolved.path } : {}),
      mediaType,
      properties: tokens(element.getAttribute("properties")),
    };
  });
  return { root, metadata, manifest, spine, items };
}

async function readPackageDocument(reader: EpubReader, book: EpubPackage): Promise<Document> {
  const size = reader.size(book.packagePath);
  if (size === undefined || size > XML_LIMIT) {
    throw new EpubPackageError("The EPUB package document is missing or exceeds the cover editing limit.");
  }
  return parseEditableEpubXml(await reader.read(book.packagePath, XML_LIMIT));
}

function getCoverDeclarations(
  document: Document,
  book: EpubPackage,
): { declarations: CoverDeclaration[]; ambiguous: boolean; reason?: string } {
  const structure = requirePackageDocument(document, book);
  const byId = new Map(structure.items.map((item) => [item.id, item]));
  const properties = structure.items.filter((item) => item.properties.includes("cover-image"));
  const legacy = direct(structure.metadata, "meta").filter(
    (element) => normalized(element.getAttribute("name")).toLowerCase() === "cover",
  );
  const declarations: CoverDeclaration[] = [];
  for (const item of properties) declarations.push({ marker: "epub3-cover-image", id: item.id, item });
  for (const element of legacy) {
    const id = normalized(element.getAttribute("content"));
    declarations.push({ marker: "epub2-meta-cover", id, ...(byId.has(id) ? { item: byId.get(id) } : {}) });
  }
  if (properties.length > 1 || legacy.length > 1) {
    return { declarations, ambiguous: true, reason: "The package contains multiple embedded-cover declarations." };
  }
  if (declarations.some(({ id, item }) => !id || !item || !item.path || !item.mediaType.startsWith("image/"))) {
    return { declarations, ambiguous: true, reason: "An embedded-cover declaration does not resolve to one packaged image." };
  }
  const targets = new Set(declarations.map(({ id, item }) => `${id}\0${item?.path ?? ""}`));
  if (targets.size > 1) {
    return { declarations, ambiguous: true, reason: "The package points its embedded-cover declarations at different images." };
  }
  return { declarations, ambiguous: false };
}

function hasFixedLayout(document: Document, book: EpubPackage): boolean {
  if (book.layout === "fixed") return true;
  const root = document.documentElement;
  const metadata = direct(root, "metadata")[0];
  const spine = direct(root, "spine")[0];
  if (!metadata || !spine) return false;
  const itemrefs = direct(spine, "itemref");
  if (itemrefs.some((item) => tokens(item.getAttribute("properties")).includes("rendition:layout-pre-paginated"))) return true;
  const spineIds = new Set(itemrefs.map((item) => item.getAttribute("id")).filter(Boolean));
  return direct(metadata, "meta").some((meta) => {
    if (normalized(meta.getAttribute("property")) !== "rendition:layout") return false;
    const refines = normalized(meta.getAttribute("refines"));
    if (!refines.startsWith("#") || !spineIds.has(refines.slice(1))) return false;
    return normalized(meta.textContent || meta.getAttribute("content")).toLowerCase() === "pre-paginated";
  });
}

function addCandidate(
  candidates: Map<string, InteriorCandidate>,
  path: string,
  identifiedBy: InteriorCandidate["identifiedBy"],
  hasFragment: boolean,
): void {
  const current = candidates.get(path);
  if (!current || priority(identifiedBy) < priority(current.identifiedBy)) {
    candidates.set(path, { path, identifiedBy, hasFragment });
  } else if (hasFragment) {
    current.hasFragment = true;
  }
}

function priority(value: InteriorCandidate["identifiedBy"]): number {
  return value === "guide" ? 0 : value === "nav-landmark" ? 1 : 2;
}

function packageGuideCandidates(document: Document, book: EpubPackage, paths: ReadonlySet<string>, candidates: Map<string, InteriorCandidate>): boolean {
  const guide = direct(document.documentElement, "guide")[0];
  if (!guide) return true;
  let resolvedAll = true;
  for (const reference of direct(guide, "reference")) {
    if (!tokens(reference.getAttribute("type")).some((token) => token.toLowerCase() === "cover")) continue;
    const resolved = resolveEpubArchiveReference(reference.getAttribute("href") ?? "", book.packagePath);
    if (!resolved || !paths.has(resolved.path)) {
      resolvedAll = false;
      continue;
    }
    addCandidate(candidates, resolved.path, "guide", resolved.fragment !== undefined);
  }
  return resolvedAll;
}

function navCandidates(
  document: Document,
  navPath: string,
  paths: ReadonlySet<string>,
  candidates: Map<string, InteriorCandidate>,
): boolean {
  if (Array.from(document.getElementsByTagName("*"))
    .some((element) => element.hasAttributeNS(XML_NS, "base")) || elements(document, XHTML_NS, "base").length > 0) return false;
  let resolvedAll = true;
  for (const nav of elements(document, XHTML_NS, "nav")) {
    if (!hasToken(nav, EPUB_NS, "type", "landmarks")) continue;
    for (const anchor of elements(nav.ownerDocument ?? document, XHTML_NS, "a")) {
      if (!nav.contains(anchor) || !hasToken(anchor, EPUB_NS, "type", "cover")) continue;
      const resolved = resolveEpubArchiveReference(anchor.getAttribute("href") ?? "", navPath);
      if (!resolved || !paths.has(resolved.path)) {
        resolvedAll = false;
        continue;
      }
      addCandidate(candidates, resolved.path, "nav-landmark", resolved.fragment !== undefined);
    }
  }
  return resolvedAll;
}

function analyzeInteriorPage(
  document: Document,
  path: string,
  paths: ReadonlySet<string>,
  mutable: boolean,
): InteriorPageAnalysis {
  const root = document.documentElement;
  const markedCover = Array.from(document.getElementsByTagName("*"))
    .some((element) => hasToken(element, EPUB_NS, "type", "cover"));
  if (Array.from(document.getElementsByTagName("*"))
    .some((element) => element.hasAttributeNS(XML_NS, "base")) || elements(document, XHTML_NS, "base").length > 0) {
    return { supported: false, reason: "The cover page uses xml:base, so its image path cannot be updated safely.", imageCount: 0 };
  }
  if (root.localName.toLowerCase() !== "html" || root.namespaceURI !== XHTML_NS) {
    return {
      supported: false,
      reason: markedCover ? "The marked cover page is not well-formed XHTML." : "The referenced page is not well-formed XHTML.",
      imageCount: 0,
    };
  }
  const allElements = Array.from(document.getElementsByTagName("*"));
  const images = elements(document, XHTML_NS, "img");
  const unsupportedVisibleElements = new Set([
    "picture", "source", "svg", "image", "use", "object", "iframe", "video", "audio", "canvas", "embed",
    "style", "script",
  ]);
  const hasOtherImageContent = allElements.some((element) =>
    unsupportedVisibleElements.has(element.localName.toLowerCase()) || element.hasAttribute("srcset") || element.hasAttribute("style") ||
    Array.from(element.attributes).some((attribute) => attribute.name.toLowerCase().startsWith("on")));
  const hasStylesheet = elements(document, XHTML_NS, "link").some((element) =>
    tokens(element.getAttribute("rel")).some((token) => token.toLowerCase() === "stylesheet"));
  if (images.length !== 1 || hasOtherImageContent || hasStylesheet) {
    return {
      supported: false,
      reason: "The interior cover page has other image or styling references that need a library-only change.",
      imageCount: images.length,
    };
  }
  const imageElement = images[0];
  if (!imageElement || imageElement.hasAttribute("srcset") || (imageElement.hasAttribute("width") && imageElement.hasAttribute("height"))) {
    return { supported: false, reason: "The interior cover page does not have one simple image reference.", imageCount: images.length };
  }
  const imageHref = normalized(imageElement.getAttribute("src"));
  const resolved = resolveEpubArchiveReference(imageHref, path);
  if (!resolved || resolved.fragment !== undefined || !paths.has(resolved.path)) {
    return { supported: false, reason: "The interior cover image reference is external, missing, or ambiguous.", imageCount: images.length };
  }
  if (!mutable) {
    return { supported: false, reason: "The interior cover page uses markup that cannot be safely rewritten.", imageCount: images.length };
  }
  return { supported: true, imagePath: resolved.path, imageHref, imageElement, imageCount: images.length };
}

function hasCoverPageMarker(document: Document): boolean {
  const landmarkCoverLinks = new Set(
    elements(document, XHTML_NS, "nav")
      .filter((nav) => hasToken(nav, EPUB_NS, "type", "landmarks"))
      .flatMap((nav) => elements(document, XHTML_NS, "a")
        .filter((anchor) => nav.contains(anchor) && hasToken(anchor, EPUB_NS, "type", "cover"))),
  );
  return Array.from(document.getElementsByTagName("*")).some((element) =>
    hasToken(element, EPUB_NS, "type", "cover") && !landmarkCoverLinks.has(element),
  );
}

function hasDoctype(bytes: Uint8Array): boolean {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return true;
  }
  const declaration = text.match(/^<\?xml\s+([^?]*)\?>/i)?.[1];
  const encoding = declaration?.match(/\bencoding\s*=\s*['"]([^'"]+)/i)?.[1];
  return (encoding !== undefined && !/^utf-8$/i.test(encoding)) || /<!DOCTYPE\b|<!ENTITY\b/i.test(text);
}

async function readXml(reader: EpubReader, path: string): Promise<{ document: Document; bytes: Uint8Array }> {
  const size = reader.size(path);
  if (size === undefined || size > XML_LIMIT) throw new RangeError("The XHTML document exceeds the cover inspection limit.");
  const bytes = await reader.read(path, XML_LIMIT);
  return { document: parseSafeEpubXml(bytes, XML_LIMIT), bytes };
}

function itemForPath(book: EpubPackage, path: string): ManifestRecord | undefined {
  const item = book.manifest.find((candidate) => candidate.path === path);
  if (!item) return undefined;
  return {
    id: item.id,
    href: item.href,
    path: item.path,
    mediaType: item.mediaType,
    properties: item.properties,
  };
}

/** Finds only declarations and cover pages the package explicitly identifies. */
export async function discoverEpubCover(
  reader: EpubReader,
  book: EpubPackage,
  packageDocument?: Document,
): Promise<EpubCoverDiscovery> {
  const document = packageDocument ?? await readPackageDocument(reader, book);
  const structure = requirePackageDocument(document, book);
  const paths = new Set(reader.paths);
  const reasons: string[] = [];
  const declarationScan = getCoverDeclarations(document, book);
  const declarationItem = declarationScan.declarations[0]?.item;
  const library: EpubCoverDiscovery["library"] = declarationScan.ambiguous
    ? { status: "ambiguous", declaredBy: [] }
    : declarationScan.declarations.length === 0
      ? { status: "none", declaredBy: [] }
      : {
          status: "declared",
          path: declarationItem?.path,
          manifestId: declarationItem?.id,
          mediaType: declarationItem?.mediaType,
          declaredBy: Array.from(new Set(declarationScan.declarations.map(({ marker }) => marker))),
        };
  if (declarationScan.reason) reasons.push(declarationScan.reason);

  const candidates = new Map<string, InteriorCandidate>();
  let scanIncomplete = false;
  if (!packageGuideCandidates(document, book, paths, candidates)) {
    scanIncomplete = true;
    reasons.push("An explicit cover reference could not be resolved safely; choose embedded-cover-only to continue.");
  }
  const navItems = book.manifest.filter((item) => item.properties.includes("nav"));
  if (navItems.length > 1) {
    reasons.push("The package declares more than one navigation document.");
    scanIncomplete = true;
  }
  for (const navItem of navItems) {
    if (!navItem.path) {
      scanIncomplete = true;
      continue;
    }
    try {
      const { document: navDocument } = await readXml(reader, navItem.path);
      if (!navCandidates(navDocument, navItem.path, paths, candidates)) {
        scanIncomplete = true;
        reasons.push("A navigation cover landmark could not be resolved safely.");
      }
    } catch {
      scanIncomplete = true;
      reasons.push("The navigation document could not be fully checked for a cover landmark.");
    }
  }

  let scannedBytes = 0;
  let shared = false;
  const spinePaths = Array.from(new Set(book.spine.map(({ path }) => path).filter((path): path is string => Boolean(path))));
  for (const path of spinePaths) {
    const item = itemForPath(book, path);
    if (!item || item.mediaType !== "application/xhtml+xml") continue;
    const size = reader.size(path);
    if (size === undefined || size > XML_LIMIT || scannedBytes + size > MAX_SPINE_SCAN_BYTES) {
      scanIncomplete = true;
      continue;
    }
    scannedBytes += size;
    try {
      const { document: page, bytes } = await readXml(reader, path);
      const mutable = !hasDoctype(bytes);
      const analysis = analyzeInteriorPage(page, path, paths, mutable);
      if (analysis.imagePath && analysis.imagePath === library.path) shared = true;
      if (hasCoverPageMarker(page)) {
        addCandidate(candidates, path, "epub-type", false);
      }
    } catch {
      scanIncomplete = true;
    }
  }

  let interior: EpubCoverDiscovery["interior"];
  if (candidates.size > 1) {
    interior = {
      status: "ambiguous",
      reason: "The EPUB identifies more than one interior cover page.",
    };
    reasons.push(interior.reason ?? "The EPUB identifies multiple interior cover pages.");
  } else if (candidates.size === 0 && scanIncomplete) {
    interior = {
      status: "complex",
      reason: "Some cover references could not be inspected within the safe XHTML limits. Choose embedded-cover-only to continue.",
    };
    reasons.push(interior.reason ?? "Some cover references could not be inspected safely.");
  } else if (candidates.size === 0) {
    interior = { status: "none" };
  } else {
    const candidate = Array.from(candidates.values())[0];
    if (!candidate) throw new EpubPackageError("The EPUB interior cover could not be selected.");
    let analysis: InteriorPageAnalysis;
    const item = itemForPath(book, candidate.path);
    if (!item || item.mediaType !== "application/xhtml+xml") {
      analysis = { supported: false, reason: "The referenced interior cover is not an XHTML resource.", imageCount: 0 };
    } else {
      try {
        const { document: page, bytes } = await readXml(reader, candidate.path);
        analysis = analyzeInteriorPage(page, candidate.path, paths, !hasDoctype(bytes));
      } catch {
        analysis = { supported: false, reason: "The referenced interior cover could not be inspected safely.", imageCount: 0 };
      }
    }
    if (scanIncomplete) {
      interior = {
        status: "complex",
        path: candidate.path,
        ...(analysis?.imagePath ? { imagePath: analysis.imagePath } : {}),
        ...(analysis?.imageHref ? { imageHref: analysis.imageHref } : {}),
        identifiedBy: candidate.identifiedBy,
        reason: "The EPUB has additional cover references that could not be checked within the safe XHTML limits. Choose embedded-cover-only to continue.",
      };
    } else if (candidate.hasFragment || !analysis?.supported || !analysis.imagePath || !analysis.imageHref) {
      interior = {
        status: "complex",
        path: candidate.path,
        ...(analysis?.imagePath ? { imagePath: analysis.imagePath } : {}),
        ...(analysis?.imageHref ? { imageHref: analysis.imageHref } : {}),
        identifiedBy: candidate.identifiedBy,
        reason: candidate.hasFragment
          ? "The cover reference targets part of a page, so only the embedded cover can be changed safely."
          : analysis?.reason ?? "The interior cover page cannot be updated safely.",
      };
    } else {
      interior = {
        status: "simple",
        path: candidate.path,
        imagePath: analysis.imagePath ?? "",
        imageHref: analysis.imageHref ?? "",
        identifiedBy: candidate.identifiedBy,
      };
    }
    if (interior.reason) reasons.push(interior.reason);
  }

  if (library.status === "ambiguous") reasons.push(declarationScan.reason ?? "The embedded cover is ambiguous.");
  if (book.hasEncryption || book.hasSignatures || book.protectedPaths.length > 0) {
    reasons.push("This EPUB contains protected resources that cannot be safely rewritten.");
  }
  const fixedLayout = hasFixedLayout(document, book);
  if (fixedLayout) reasons.push("Fixed-layout EPUBs are not supported by the cover editor.");
  const navigationPath = epub3NavigationItem(structure.items)?.path;
  const hasRequiredNavigation = !book.version.startsWith("3.") || Boolean(navigationPath && paths.has(navigationPath));
  if (!hasRequiredNavigation) reasons.push(EPUB3_NAV_REQUIRED);
  const supported = library.status !== "ambiguous" && !book.hasEncryption && !book.hasSignatures &&
    book.protectedPaths.length === 0 && !fixedLayout && hasRequiredNavigation;
  return {
    supported,
    reasons: Array.from(new Set(reasons)),
    library,
    interior,
    sharedImagePaths: shared && library.path ? [library.path] : [],
  };
}

function fail(message: string): never {
  throw new EpubPackageError(message);
}

function uniqueId(document: Document, root: Element, metadata: Element): string {
  const reference = normalized(root.getAttribute("unique-identifier"));
  const identifier = direct(metadata, "identifier", DC_NS).find((element) => element.getAttribute("id") === reference);
  const value = normalized(identifier?.textContent);
  if (!reference || !value) fail("The EPUB's unique identifier could not be preserved during cover editing.");
  return value;
}

function uniqueResourcePath(reader: EpubReader, book: EpubPackage, preferredFolder: string, extension: string): string {
  const occupied = new Set(reader.paths.map((path) => path.toLowerCase()));
  const folder = preferredFolder.replace(/^\/+|\/+$/g, "");
  for (let index = 1; index <= MAX_NEW_RESOURCE_ATTEMPTS; index += 1) {
    const name = index === 1 ? `cover-edited${extension}` : `cover-edited-${index}${extension}`;
    const candidate = folder ? `${folder}/${name}` : name;
    if (!isSafeEpubArchiveFilePath(candidate) || occupied.has(candidate.toLowerCase())) continue;
    return candidate;
  }
  return fail("A safe path for the replacement cover could not be created.");
}

function uniqueManifestId(document: Document, items: readonly ManifestRecord[]): string {
  const occupied = new Set(items.map(({ id }) => id));
  for (const element of Array.from(document.getElementsByTagName("*"))) {
    const id = element.getAttribute("id");
    const xmlId = element.getAttributeNS(XML_NS, "id");
    if (id) occupied.add(id);
    if (xmlId) occupied.add(xmlId);
  }
  for (let index = 1; index <= MAX_NEW_RESOURCE_ATTEMPTS; index += 1) {
    const candidate = index === 1 ? "cover-image-edited" : `cover-image-edited-${index}`;
    if (!occupied.has(candidate)) return candidate;
  }
  return fail("A unique manifest identifier for the replacement cover could not be created.");
}

function relativeHref(fromPath: string, toPath: string): string {
  const from = fromPath.split("/").slice(0, -1);
  const to = toPath.split("/");
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common += 1;
  const raw = [...from.slice(common).map(() => ".."), ...to.slice(common)];
  if (raw.length === 0) fail("The cover image path could not be represented safely.");
  return raw.map((segment) => segment === ".." ? segment : encodeURIComponent(segment)).join("/");
}

function qualifiedName(parent: Element, localName: string): string {
  return parent.prefix ? `${parent.prefix}:${localName}` : localName;
}

function newOpfElement(document: Document, parent: Element, localName: string): Element {
  return document.createElementNS(OPF_NS, qualifiedName(parent, localName));
}

function removeCoverProperty(item: Element): void {
  const values = tokens(item.getAttribute("properties")).filter((value) => value !== "cover-image");
  if (values.length === 0) item.removeAttribute("properties");
  else item.setAttribute("properties", values.join(" "));
}

function simpleTextNode(element: Element): Text | null {
  if (element.childNodes.length === 0) return null;
  if (element.childNodes.length !== 1 || element.firstChild?.nodeType !== Node.TEXT_NODE) {
    return fail("The EPUB's modified timestamp has rich markup and cannot be updated safely.");
  }
  return element.firstChild as Text;
}

function updateModified(document: Document, metadata: Element): { mode: "added" | "updated"; value: string } {
  const values = direct(metadata, "meta").filter((element) =>
    normalized(element.getAttribute("property")) === "dcterms:modified" && !element.hasAttribute("refines"));
  if (values.length > 1) fail("The EPUB has conflicting modified timestamps and cannot be updated safely.");
  const value = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const existing = values[0];
  if (existing) {
    const text = simpleTextNode(existing);
    if (text) text.nodeValue = value;
    else existing.appendChild(document.createTextNode(value));
    return { mode: "updated", value };
  }
  const element = newOpfElement(document, metadata, "meta");
  element.setAttribute("property", "dcterms:modified");
  element.appendChild(document.createTextNode(value));
  metadata.appendChild(element);
  return { mode: "added", value };
}

function validatePreparedCover(cover: PreparedCover): void {
  if (!(cover.bytes instanceof Uint8Array) || cover.bytes.byteLength === 0 || cover.bytes.byteLength > EPUB_CONTENT_LIMITS.maxCoverBytes ||
      !Number.isSafeInteger(cover.width) || !Number.isSafeInteger(cover.height) || cover.width < 1 || cover.height < 1 ||
      cover.width > EPUB_CONTENT_LIMITS.maxCoverDimension || cover.height > EPUB_CONTENT_LIMITS.maxCoverDimension ||
      cover.width * cover.height > EPUB_CONTENT_LIMITS.maxCoverPixels ||
      (cover.mediaType !== "image/jpeg" && cover.mediaType !== "image/png")) {
    fail("The replacement cover is empty or exceeds the supported format or dimension limits.");
  }
  const header = inspectSafeRasterHeader(cover.bytes);
  if (header.format !== cover.mediaType || header.width !== cover.width || header.height !== cover.height) {
    fail("The replacement cover does not match its approved image format and dimensions.");
  }
}

function parseWritableXhtml(bytes: Uint8Array): Document {
  if (hasDoctype(bytes)) fail("The interior cover page uses a doctype or encoding that cannot be safely preserved. Choose embedded-cover-only to continue.");
  const document = parseSafeEpubXml(bytes, XML_LIMIT);
  if (Array.from(document.getElementsByTagName("*"))
    .some((element) => element.hasAttributeNS(XML_NS, "base"))) {
    fail("The interior cover page uses xml:base, so its image path cannot be updated safely.");
  }
  return document;
}

function serializeXml(document: Document): Uint8Array {
  const bytes = new TextEncoder().encode(new XMLSerializer().serializeToString(document));
  if (bytes.byteLength > XML_LIMIT) fail("The updated EPUB XML exceeds the safe cover editing limit.");
  parseSafeEpubXml(bytes, XML_LIMIT);
  return bytes;
}

function currentCoverImage(
  document: Document,
  path: string,
  paths: ReadonlySet<string>,
): InteriorPageAnalysis {
  const analysis = analyzeInteriorPage(document, path, paths, true);
  if (!analysis.supported || !analysis.imageElement || !analysis.imagePath || !analysis.imageHref) {
    fail(analysis.reason ?? "The interior cover page cannot be updated safely.");
  }
  return analysis;
}

/** Creates an OPF plus archive-entry mutation plan without changing the source archive. */
export async function planEpubCoverMutation(
  reader: EpubReader,
  book: EpubPackage,
  packageDocument: Document,
  discovery: EpubCoverDiscovery,
  replacement: PreparedCover,
  options: { interior: "update-simple" | "library-only" },
): Promise<EpubCoverMutationPlan> {
  validatePreparedCover(replacement);
  if (!discovery.supported) fail(discovery.reasons[0] ?? "This EPUB does not have a supported cover structure.");
  const document = packageDocument.cloneNode(true) as Document;
  const structure = requirePackageDocument(document, book);
  if (hasFixedLayout(document, book)) fail("Fixed-layout EPUBs are not supported by the cover editor.");
  const declarationScan = getCoverDeclarations(document, book);
  if (declarationScan.ambiguous) fail(declarationScan.reason ?? "The embedded cover is ambiguous.");
  const declaredItem = declarationScan.declarations[0]?.item;
  const currentPath = declaredItem?.path;
  const oldCoverId = declaredItem?.id;
  const currentInterior = discovery.interior;
  if (options.interior === "update-simple" && (currentInterior.status === "complex" || currentInterior.status === "ambiguous")) {
    fail(currentInterior.reason ?? "Confirm embedded-cover-only to keep the existing interior cover page.");
  }
  const writes: EpubCoverMutationPlan["writes"] = [];
  const priorImagePath = currentPath ?? (currentInterior.status === "simple" ? currentInterior.imagePath : undefined);
  const extension = replacement.mediaType === "image/jpeg" ? ".jpg" : ".png";
  const preferredFolder = priorImagePath?.includes("/")
    ? priorImagePath.slice(0, priorImagePath.lastIndexOf("/"))
    : book.packagePath.includes("/") ? book.packagePath.slice(0, book.packagePath.lastIndexOf("/")) : "";
  const coverPath = uniqueResourcePath(reader, book, preferredFolder, extension);
  const coverHref = relativeHref(book.packagePath, coverPath);
  const coverId = uniqueManifestId(document, structure.items);
  const spineIds = direct(structure.spine, "itemref").map((item) => item.getAttribute("idref") ?? "");
  const uniqueIdentifier = uniqueId(document, structure.root, structure.metadata);
  const version = structure.root.getAttribute("version") ?? "";
  const navigation = version.startsWith("3.") ? epub3NavigationItem(structure.items) : undefined;
  if (version.startsWith("3.") && (!navigation?.path || reader.size(navigation.path) === undefined)) {
    fail(EPUB3_NAV_REQUIRED);
  }

  for (const declaration of declarationScan.declarations) {
    if (declaration.marker === "epub3-cover-image" && declaration.item?.element) removeCoverProperty(declaration.item.element);
  }
  const newItem = newOpfElement(document, structure.manifest, "item");
  newItem.setAttribute("id", coverId);
  newItem.setAttribute("href", coverHref);
  newItem.setAttribute("media-type", replacement.mediaType);
  if (Number.parseFloat(version) >= 3) newItem.setAttribute("properties", "cover-image");
  structure.manifest.appendChild(newItem);

  const coverMetas = direct(structure.metadata, "meta").filter(
    (element) => normalized(element.getAttribute("name")).toLowerCase() === "cover",
  );
  let coverMetadata: EpubCoverMutationPlan["expected"]["coverMetadata"] = "unchanged";
  if (Number.parseFloat(version) < 3) {
    if (coverMetas.length > 1) fail("The package contains more than one EPUB 2 cover declaration.");
    const legacyMeta = coverMetas[0];
    if (legacyMeta) {
      legacyMeta.setAttribute("content", coverId);
      coverMetadata = "updated";
    } else {
      const meta = newOpfElement(document, structure.metadata, "meta");
      meta.setAttribute("name", "cover");
      meta.setAttribute("content", coverId);
      structure.metadata.appendChild(meta);
      coverMetadata = "added";
    }
  } else if (coverMetas.length > 0) {
    if (coverMetas.length !== 1) fail("The package contains more than one legacy cover declaration.");
    coverMetas[0]?.setAttribute("content", coverId);
    coverMetadata = "updated";
  }

  const modified = Number.parseFloat(version) >= 3 ? updateModified(document, structure.metadata) : undefined;
  let interiorExpectation: EpubCoverInteriorExpectation | undefined;
  let interiorSummary: EpubCoverMutationPlan["summary"]["interior"] = currentInterior.status === "none" ? "none" : "unchanged";
  let beforeInteriorDocument: Document | undefined;
  let afterInteriorDocument: Document | undefined;
  if (options.interior === "update-simple" && currentInterior.status === "simple") {
    const pagePath = currentInterior.path;
    if (!pagePath) fail("The interior cover page path is missing.");
    const pageItem = itemForPath(book, pagePath);
    if (!pageItem || pageItem.mediaType !== "application/xhtml+xml") fail("The interior cover page is not a packaged XHTML resource.");
    const pageSize = reader.size(pagePath);
    if (pageSize === undefined || pageSize > XML_LIMIT) fail("The interior cover page exceeds the safe update limit.");
    const pageBytes = await reader.read(pagePath, XML_LIMIT);
    const pageDocument = parseWritableXhtml(pageBytes);
    const analysis = currentCoverImage(pageDocument, pagePath, new Set(reader.paths));
    if (analysis.imagePath !== currentInterior.imagePath || analysis.imageHref !== currentInterior.imageHref) {
      fail("The interior cover page changed since discovery. Open the EPUB again to continue.");
    }
    if (!analysis.imagePath || !analysis.imageHref || !analysis.imageElement) {
      fail("The interior cover image reference could not be updated safely.");
    }
    beforeInteriorDocument = pageDocument.cloneNode(true) as Document;
    const afterImageHref = relativeHref(pagePath, coverPath);
    analysis.imageElement.setAttribute("src", afterImageHref);
    const interiorBytes = serializeXml(pageDocument);
    afterInteriorDocument = parseSafeEpubXml(interiorBytes, XML_LIMIT);
    interiorExpectation = {
      path: pagePath,
      beforeImagePath: analysis.imagePath,
      beforeImageHref: analysis.imageHref,
      afterImagePath: coverPath,
      afterImageHref,
    };
    writes.push({ path: pagePath, bytes: interiorBytes, kind: "interior-cover-page" });
    interiorSummary = "updated";
  }

  writes.unshift({ path: coverPath, bytes: replacement.bytes.slice(), kind: "cover-image" });
  const packageBytes = serializeXml(document);
  const expectedManifestIds = [...structure.items.map(({ id }) => id), coverId];
  const plan: EpubCoverMutationPlan = {
    operation: declaredItem ? "replace" : "add",
    packagePath: book.packagePath,
    packageBytes,
    writes,
    expected: {
      version,
      uniqueIdentifier,
      coverPath,
      coverId,
      mediaType: replacement.mediaType,
      spineIds,
      manifestIds: expectedManifestIds,
      ...(navigation ? { navigation: { id: navigation.id, href: navigation.href, properties: navigation.properties } } : {}),
      ...(oldCoverId ? { oldCoverId } : {}),
      ...(currentPath ? { oldCoverPath: currentPath } : {}),
      coverHref,
      coverMetadata,
      modified,
      ...(interiorExpectation ? { interior: interiorExpectation } : {}),
    },
    summary: {
      library: declaredItem ? "replaced" : "added",
      interior: interiorSummary,
      createdResource: true,
      retainedOldResource: Boolean(priorImagePath),
    },
    reasons: currentPath && discovery.sharedImagePaths.includes(currentPath)
      ? ["The existing cover image is retained because an interior page also uses it."]
      : currentPath ? ["The existing cover image is retained in the EPUB archive."] : [],
  };

  const serializedDocument = parseSafeEpubXml(packageBytes, XML_LIMIT);
  const verification = verifyEpubCoverMutation(book, packageDocument, serializedDocument, plan, {
    ...(beforeInteriorDocument && afterInteriorDocument
      ? { beforeInterior: beforeInteriorDocument, afterInterior: afterInteriorDocument }
      : {}),
  });
  if (!verification.valid) fail("The cover plan could not verify its own package changes.");
  return plan;
}

function assertCoverTarget(document: Document, plan: EpubCoverMutationPlan): string[] {
  const reasons: string[] = [];
  try {
    const structure = requirePackageDocument(document, {
      ...({} as EpubPackage),
      packagePath: plan.packagePath,
      version: plan.expected.version,
    });
    const ids = structure.items.map((item) => item.id);
    const wantedIds = plan.expected.manifestIds;
    if (ids.length !== wantedIds.length || ids.some((id, index) => id !== wantedIds[index])) {
      reasons.push("The manifest entries changed outside the cover plan.");
    }
    if (plan.expected.navigation) {
      const expected = plan.expected.navigation;
      const actual = epub3NavigationItem(structure.items);
      if (!actual || actual.id !== expected.id || actual.href !== expected.href ||
          actual.properties.length !== expected.properties.length ||
          actual.properties.some((property, index) => property !== expected.properties[index])) {
        reasons.push("The original EPUB 3 navigation document or its manifest properties changed during cover editing.");
      }
    }
    const cover = structure.items.find(({ id }) => id === plan.expected.coverId);
    if (!cover || cover.path !== plan.expected.coverPath || cover.href !== plan.expected.coverHref || cover.mediaType !== plan.expected.mediaType) {
      reasons.push("The new cover manifest item does not point to the planned image resource.");
    }
    if (cover?.element) {
      const allowedAttributes = new Set(["id", "href", "media-type", ...(Number.parseFloat(plan.expected.version) >= 3 ? ["properties"] : [])]);
      if (Array.from(cover.element.attributes).some((attribute) => attribute.namespaceURI || !allowedAttributes.has(attribute.name)) ||
          cover.element.attributes.length !== allowedAttributes.size || cover.element.children.length !== 0) {
        reasons.push("The new cover manifest item contains unplanned attributes or child elements.");
      }
    }
    const coverProperties = structure.items.filter(({ properties }) => properties.includes("cover-image"));
    if (Number.parseFloat(plan.expected.version) >= 3 && (coverProperties.length !== 1 || coverProperties[0]?.id !== plan.expected.coverId)) {
      reasons.push("The EPUB 3 cover-image declaration is missing or ambiguous.");
    }
    const actualSpineIds = direct(structure.spine, "itemref").map((item) => item.getAttribute("idref") ?? "");
    if (actualSpineIds.length !== plan.expected.spineIds.length || actualSpineIds.some((id, index) => id !== plan.expected.spineIds[index])) {
      reasons.push("The reading order changed during cover editing.");
    }
    if (uniqueId(document, structure.root, structure.metadata) !== plan.expected.uniqueIdentifier) {
      reasons.push("The EPUB's unique identifier changed during cover editing.");
    }
    const coverMetas = direct(structure.metadata, "meta").filter(
      (element) => normalized(element.getAttribute("name")).toLowerCase() === "cover",
    );
    if (plan.expected.coverMetadata === "added" || plan.expected.coverMetadata === "updated") {
      if (coverMetas.length !== 1 || coverMetas[0]?.getAttribute("content") !== plan.expected.coverId) {
        reasons.push("The legacy embedded-cover declaration does not point to the planned manifest item.");
      }
    } else if (coverMetas.length !== 0) {
      reasons.push("An unplanned legacy embedded-cover declaration was added.");
    }
    const modified = direct(structure.metadata, "meta").filter((element) =>
      normalized(element.getAttribute("property")) === "dcterms:modified" && !element.hasAttribute("refines"));
    if (plan.expected.modified && (modified.length !== 1 || normalized(modified[0]?.textContent) !== plan.expected.modified.value)) {
      reasons.push("The EPUB modified timestamp does not match the planned update.");
    }
  } catch {
    reasons.push("The updated EPUB package structure could not be verified.");
  }
  return reasons;
}

function maskPackageChanges(document: Document, plan: EpubCoverMutationPlan, source: "before" | "after"): Document {
  const clone = document.cloneNode(true) as Document;
  const structure = requirePackageDocument(clone, {
    ...({} as EpubPackage),
    packagePath: plan.packagePath,
    version: plan.expected.version,
  });
  const newItem = structure.items.find(({ id }) => id === plan.expected.coverId);
  if (source === "after" && newItem?.element) newItem.element.parentNode?.removeChild(newItem.element);
  for (const item of structure.items) {
    if (item.properties.includes("cover-image") && item.element) removeCoverProperty(item.element);
  }
  const coverMetas = direct(structure.metadata, "meta").filter(
    (element) => normalized(element.getAttribute("name")).toLowerCase() === "cover",
  );
  if (source === "after" && plan.expected.coverMetadata === "added") {
    for (const meta of coverMetas) meta.parentNode?.removeChild(meta);
  } else {
    for (const meta of coverMetas) meta.removeAttribute("content");
  }
  if (plan.expected.modified) {
    const modified = direct(structure.metadata, "meta").filter((element) =>
      normalized(element.getAttribute("property")) === "dcterms:modified" && !element.hasAttribute("refines"));
    if (source === "after" && plan.expected.modified.mode === "added") {
      for (const meta of modified) meta.parentNode?.removeChild(meta);
    } else {
      for (const meta of modified) {
      for (const child of Array.from(meta.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) meta.removeChild(child);
      }
      }
    }
  }
  clone.normalize();
  return clone;
}

function verifyInteriorChange(
  before: Document | undefined,
  after: Document | undefined,
  expectation: EpubCoverInteriorExpectation,
): string[] {
  if (!before || !after) return ["The updated interior cover page was not reopened for verification."];
  const reasons: string[] = [];
  const beforeImages = elements(before, XHTML_NS, "img");
  const afterImages = elements(after, XHTML_NS, "img");
  if (beforeImages.length !== 1 || afterImages.length !== 1) {
    return ["The updated interior cover page does not contain exactly one image."];
  }
  const beforeHref = beforeImages[0]?.getAttribute("src") ?? "";
  const afterHref = afterImages[0]?.getAttribute("src") ?? "";
  const beforeResolved = resolveEpubArchiveReference(beforeHref, expectation.path);
  const afterResolved = resolveEpubArchiveReference(afterHref, expectation.path);
  if (!beforeResolved || beforeResolved.path !== expectation.beforeImagePath || beforeHref !== expectation.beforeImageHref) {
    reasons.push("The original interior cover image changed after review.");
  }
  if (!afterResolved || afterResolved.path !== expectation.afterImagePath || afterHref !== expectation.afterImageHref) {
    reasons.push("The updated interior page does not reference the planned cover image.");
  }
  const beforeCopy = before.cloneNode(true) as Document;
  const afterCopy = after.cloneNode(true) as Document;
  const beforeCopyImage = elements(beforeCopy, XHTML_NS, "img")[0];
  const afterCopyImage = elements(afterCopy, XHTML_NS, "img")[0];
  if (beforeCopyImage && afterCopyImage) {
    afterCopyImage.setAttribute("src", beforeCopyImage.getAttribute("src") ?? "");
    beforeCopy.normalize();
    afterCopy.normalize();
    if (!beforeCopy.isEqualNode(afterCopy)) reasons.push("The interior cover page changed beyond its planned image reference.");
  }
  return reasons;
}

/** Checks package structure and the optional XHTML mutation after reopening exported bytes. */
export function verifyEpubCoverMutation(
  originalBook: EpubPackage,
  beforePackage: Document,
  afterPackage: Document,
  plan: EpubCoverMutationPlan,
  options: EpubCoverVerificationOptions = {},
): EpubCoverVerification {
  const reasons = assertCoverTarget(afterPackage, plan);
  if (originalBook.packagePath !== plan.packagePath || originalBook.version !== plan.expected.version) {
    reasons.push("The source package identity does not match the cover plan.");
  }
  const beforeMask = maskPackageChanges(beforePackage, plan, "before");
  const afterMask = maskPackageChanges(afterPackage, plan, "after");
  if (!beforeMask.isEqualNode(afterMask)) reasons.push("Package content changed outside the planned cover fields.");
  if (plan.summary.interior === "updated" && plan.expected.interior) {
    reasons.push(...verifyInteriorChange(options.beforeInterior, options.afterInterior, plan.expected.interior));
  }
  return { valid: reasons.length === 0, reasons: Array.from(new Set(reasons)) };
}

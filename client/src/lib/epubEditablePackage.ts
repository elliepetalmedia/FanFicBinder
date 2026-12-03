import { openInspectionSession } from "./epubInspectionSession";
import {
  parseSafeEpubXml, resolveEpubArchiveReference, resolveEpubPackagePath, EpubPackageError, type EpubReader,
} from "./epubPackage";

const OPF = "http://www.idpf.org/2007/opf";
const DC = "http://purl.org/dc/elements/1.1/";
const XML = "http://www.w3.org/XML/1998/namespace";
export const EDITABLE_EPUB_XML_LIMIT = 2 * 1024 * 1024;
const CONTAINER_PATH = "META-INF/container.xml";

export function parseEditableEpubXml(bytes: Uint8Array): Document {
  if (bytes.byteLength > EDITABLE_EPUB_XML_LIMIT) throw new EpubPackageError("The package or container XML exceeds 2 MiB.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new EpubPackageError("This editor supports UTF-8 package and container documents.");
  }
  const declaration = text.match(/^<\?xml\s+([^?]*)\?>/i)?.[1];
  const encoding = declaration?.match(/\bencoding\s*=\s*['"]([^'"]+)/i)?.[1];
  if ((encoding && !/^utf-8$/i.test(encoding)) || /\bversion\s*=\s*['"]1\.1/i.test(declaration ?? "")) {
    throw new EpubPackageError("This editor supports XML 1.0 with UTF-8 encoding.");
  }
  const markup = text.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(markup)) {
    throw new EpubPackageError("The package or container uses a document type or entity declaration that the editor cannot preserve safely.");
  }
  const doc = parseSafeEpubXml(bytes);
  if (Array.from(doc.getElementsByTagName("*")).some((node) => node.hasAttributeNS(XML, "base"))) {
    throw new EpubPackageError("The package or container uses xml:base, which this editor cannot resolve safely.");
  }
  if (doc.getElementsByTagNameNS("http://www.w3.org/2000/09/xmldsig#", "Signature").length) {
    throw new EpubPackageError("This EPUB contains a digital signature. Editing could invalidate it.");
  }
  if (doc.getElementsByTagNameNS("http://www.w3.org/2001/04/xmlenc#", "EncryptedData").length) {
    throw new EpubPackageError("This EPUB declares encryption, which can include font obfuscation. Editing is unavailable for this file.");
  }
  return doc;
}

function direct(parent: Element, localName: string, ns = OPF): Element[] {
  return Array.from(parent.children).filter((node) => node.namespaceURI === ns && node.localName === localName);
}

export function readEditablePackageStructure(doc: Document, path: string, paths: ReadonlySet<string>) {
  const root = doc.documentElement;
  const version = root.getAttribute("version") ?? "";
  if (root.namespaceURI !== OPF || root.localName !== "package" || !/^(?:2\.0(?:\.1)?|3\.(?:0(?:\.1)?|1|2|3))$/.test(version)) {
    throw new EpubPackageError("This EPUB package structure or version is unsupported.");
  }
  const sections = ["metadata", "manifest", "spine"].map((name) => direct(root, name));
  if (sections.some((section) => section.length !== 1)) {
    throw new EpubPackageError("The EPUB has missing or ambiguous metadata, manifest, or spine information.");
  }
  const [[metadata], [manifest], [spine]] = sections;
  if (metadata.children.length > 1_000) {
    throw new EpubPackageError("The package contains more than 1,000 top-level metadata elements, which exceeds the editing limit.");
  }
  const ids = new Set<string>();
  const elements = Array.from(doc.getElementsByTagName("*"));
  for (const element of elements) {
    const id = element.getAttribute("id");
    const xmlId = element.getAttributeNS(XML, "id");
    for (const value of Array.from(new Set([id, xmlId]))) {
      if (!value) continue;
      if (ids.has(value)) throw new EpubPackageError("The EPUB package contains conflicting element identifiers.");
      ids.add(value);
    }
  }
  const unresolved = new Set<string>();
  for (const element of elements) {
    for (const key of ["refines", "href"]) {
      const value = element.getAttribute(key)?.trim();
      if (!value?.startsWith("#")) continue;
      const resolved = resolveEpubArchiveReference(value, path);
      if (!resolved?.fragment || !ids.has(resolved.fragment)) unresolved.add(value);
    }
  }
  const identifierRef = root.getAttribute("unique-identifier");
  const identifiers = direct(metadata, "identifier", DC);
  const identifier = identifiers.find((node) => identifierRef && node.getAttribute("id") === identifierRef)?.textContent?.trim();
  const hasRequiredText = (name: string) => direct(metadata, name, DC).some((node) => node.textContent?.trim());
  if (!identifier || !hasRequiredText("title") || !hasRequiredText("language")) {
    throw new EpubPackageError("The package must contain a title, a language, and its referenced unique identifier.");
  }

  const manifestIds = new Set<string>();
  const resources = new Set<string>();
  const items = direct(manifest, "item");
  for (const item of items) {
    const id = item.getAttribute("id");
    const ref = resolveEpubArchiveReference(item.getAttribute("href") ?? "", path);
    if (!id || !item.getAttribute("media-type")?.trim() || !ref || ref.fragment !== undefined ||
        !paths.has(ref.path) || resources.has(ref.path) || ref.path === path) {
      throw new EpubPackageError("A manifest entry has a missing, external, or conflicting resource reference.");
    }
    manifestIds.add(id);
    resources.add(ref.path);
  }
  const order = direct(spine, "itemref");
  const spineReferences = order.map((item) => item.getAttribute("idref") ?? "");
  const toc = spine.getAttribute("toc");
  const fallbackAttributes = ["fallback", "fallback-style", "media-overlay"];
  if (!order.length || spineReferences.some((id) => !manifestIds.has(id)) || (toc !== null && !manifestIds.has(toc)) ||
      items.some((item) => fallbackAttributes.some((name) => item.hasAttribute(name) && !manifestIds.has(item.getAttribute(name) ?? "")))) {
    throw new EpubPackageError("The package has a missing or invalid spine or manifest reference.");
  }
  const navigation = items.filter((item) => item.getAttribute("properties")?.split(/\s+/).includes("nav"));
  if (navigation.length > 1) throw new EpubPackageError("The package declares conflicting navigation documents.");
  for (const guide of direct(root, "guide")) {
    for (const entry of direct(guide, "reference")) {
      const ref = resolveEpubArchiveReference(entry.getAttribute("href") ?? "", path);
      if (!ref || !paths.has(ref.path)) throw new EpubPackageError("A package guide reference is missing or unsupported.");
    }
  }
  const values = (name: string) => direct(metadata, name, DC).map((node) => node.textContent?.trim() ?? "").filter(Boolean);
  const properties = direct(metadata, "meta");
  return { metadata, version, identifier, identifierRef, unresolved, technical: {
    identifiers: values("identifier"), rights: values("rights"), sources: values("source"),
    titles: values("title"), creators: values("creator"), languages: values("language"), manifestIds: Array.from(manifestIds), spineCount: order.length,
    navigation: navigation[0]?.getAttribute("href") ?? items.find((item) => item.getAttribute("id") === toc)?.getAttribute("href") ?? "",
    collections: properties.filter((node) => node.getAttribute("property")?.trim() === "belongs-to-collection").map((node) => node.textContent?.trim() ?? "").filter(Boolean),
    modified: properties.find((node) => node.getAttribute("property")?.trim() === "dcterms:modified" && !node.hasAttribute("refines"))?.textContent?.trim() ?? "",
  } };
}

function assertEditableArchive(paths: ReadonlySet<string>) {
  const lower = new Set(Array.from(paths, (path) => path.toLowerCase()));
  if (lower.has("meta-inf/signatures.xml")) throw new EpubPackageError("This EPUB contains a digital signature. Editing could invalidate it.");
  if (lower.has("meta-inf/encryption.xml")) throw new EpubPackageError("This EPUB declares encryption, which can include font obfuscation. Editing is unavailable for this file.");
  if (lower.has("meta-inf/rights.xml")) throw new EpubPackageError("This EPUB has a container-level rights-management document. Editing is unavailable for this file.");
}

export interface EditableEpubSource {
  packagePath: string;
  packageBytes: Uint8Array;
  doc: Document;
  paths: ReadonlySet<string>;
  structure: ReturnType<typeof readEditablePackageStructure>;
}

export async function withEditableEpub<T>(
  file: File,
  signal: AbortSignal,
  inspect: (source: EditableEpubSource, reader: EpubReader) => T | Promise<T>,
): Promise<T> {
  const session = openInspectionSession(signal);
  try {
    const reader = await session.open(file);
    const paths = new Set(reader.paths);
    assertEditableArchive(paths);
    if (!paths.has(CONTAINER_PATH)) throw new EpubPackageError("This EPUB is missing its container document.");
    const container = parseEditableEpubXml(await reader.read(CONTAINER_PATH, EDITABLE_EPUB_XML_LIMIT));
    const packagePath = resolveEpubPackagePath(container, paths);
    const packageBytes = await reader.read(packagePath, EDITABLE_EPUB_XML_LIMIT);
    const doc = parseEditableEpubXml(packageBytes);
    const structure = readEditablePackageStructure(doc, packagePath, paths);
    return await inspect({ packagePath, packageBytes, doc, paths, structure }, reader);
  } finally {
    session.close();
  }
}

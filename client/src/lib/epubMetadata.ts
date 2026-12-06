import { parseSafeEpubXml } from "./epubPackage";

const OPF_NS = "http://www.idpf.org/2007/opf";
const DC_NS = "http://purl.org/dc/elements/1.1/";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";
const MARC_RELATORS = "marc:relators";
const MAX_DISPLAY_AUTHORS = 100;
const MAX_DISPLAY_SUBJECTS = 200;
const MAX_DISPLAY_TEXT = 20_000;

export type EpubMetadataField =
  | "title"
  | "authors"
  | "description"
  | "language"
  | "subjects"
  | "publisher"
  | "publicationDate"
  | "seriesName"
  | "seriesPosition";

export interface EpubEditableMetadata {
  version: string;
  /** The package's first title in document order, independent of the editor target. */
  displayTitle: string;
  title: string;
  authors: string[];
  description: string;
  descriptionHasMarkup: boolean;
  language: string;
  subjects: string[];
  publisher: string;
  publicationDate: string;
  seriesName: string;
  seriesPosition: string;
  editable: Record<EpubMetadataField, boolean>;
  limitations: string[];
}

export type EpubMetadataPatch = Partial<Pick<EpubEditableMetadata, EpubMetadataField>>;

export interface EpubMetadataChange {
  field: EpubMetadataField;
  before: string | string[];
  after: string | string[];
  cleared: boolean;
}

export type EpubMetadataProjection = Pick<EpubEditableMetadata, EpubMetadataField>;

export interface EpubMetadataMutation {
  xml?: string;
  changes: EpubMetadataChange[];
  expected: EpubMetadataProjection;
}

export class EpubMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EpubMetadataError";
  }
}

interface MetadataTargets {
  metadata: Element;
  identifierValid: boolean;
  titles: Element[];
  title?: Element;
  authors: Element[];
  description?: Element;
  language?: Element;
  subjects: Element[];
  publisher?: Element;
  publicationDate?: Element;
  series?: SeriesTarget;
  titleEditable: boolean;
  authorsEditable: boolean;
  descriptionEditable: boolean;
  languageEditable: boolean;
  subjectsEditable: boolean;
  publisherEditable: boolean;
  publicationDateEditable: boolean;
  seriesEditable: boolean;
  limitations: string[];
}

interface SeriesTarget {
  kind: "epub3" | "calibre" | "both" | "new-epub3" | "new-calibre";
  standardName?: Element;
  standardPosition?: Element;
  calibreName?: Element;
  calibrePosition?: Element;
}

function directElements(parent: Element, namespace: string, localName: string): Element[] {
  return Array.from(parent.children).filter(
    (child) => child.namespaceURI === namespace && child.localName === localName,
  );
}

function normalizeSpace(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function valueOf(element: Element | undefined): string {
  return normalizeSpace(element?.textContent);
}

function textValue(element: Element | undefined): string {
  return (element?.textContent ?? "").replace(/\r\n?/g, "\n").trim();
}

function opfMetas(metadata: Element): Element[] {
  return directElements(metadata, OPF_NS, "meta");
}

function metaValue(meta: Element): string {
  return normalizeSpace(meta.textContent) || normalizeSpace(meta.getAttribute("content"));
}

function refinesTarget(meta: Element, id: string): boolean {
  return normalizeSpace(meta.getAttribute("refines")) === `#${id}`;
}

function relatedMetas(metadata: Element, element: Element): Element[] {
  return element.id ? opfMetas(metadata).filter((meta) => refinesTarget(meta, element.id)) : [];
}

function firstRefinedValue(metadata: Element, element: Element, property: string): string[] {
  return relatedMetas(metadata, element)
    .filter((meta) => normalizeSpace(meta.getAttribute("property")) === property)
    .map(metaValue)
    .filter(Boolean);
}

function declaredRole(metadata: Element, creator: Element): { role?: string; safe: boolean } {
  const attributeRole = creator.getAttributeNS(OPF_NS, "role") || creator.getAttribute("opf:role");
  const refined = firstRefinedValue(metadata, creator, "role");
  if (refined.length > 1) return { safe: false };
  if (attributeRole && refined.length && attributeRole !== refined[0]) return { safe: false };
  const role = (refined[0] || attributeRole || "").trim().toLowerCase();
  if (refined.length) {
    const roleMeta = relatedMetas(metadata, creator).find(
      (meta) => normalizeSpace(meta.getAttribute("property")) === "role",
    );
    const scheme = roleMeta?.getAttribute("scheme");
    if (scheme && scheme !== MARC_RELATORS) return { safe: false };
  }
  return { ...(role ? { role } : {}), safe: true };
}

function collectionType(metadata: Element, collection: Element): string | undefined {
  const values = firstRefinedValue(metadata, collection, "collection-type");
  if (values.length > 1) return undefined;
  return values[0]?.toLowerCase();
}

function readSeries(metadata: Element, version: string): { target?: SeriesTarget; name: string; position: string; editable: boolean } {
  const metas = opfMetas(metadata);
  const standardNames = metas.filter((meta) => normalizeSpace(meta.getAttribute("property")) === "belongs-to-collection");
  const standardSeries = standardNames.filter((element) => collectionType(metadata, element) === "series");
  const untyped = standardNames.filter((element) => {
    const type = collectionType(metadata, element);
    return type === undefined || type === "";
  });
  const collectionIds = new Set(standardNames.map((element) => element.id).filter(Boolean));
  const orphanedCollectionRefinements = metas.some((meta) => {
    const property = normalizeSpace(meta.getAttribute("property"));
    if (property !== "group-position" && property !== "collection-type") return false;
    const reference = normalizeSpace(meta.getAttribute("refines"));
    return !reference.startsWith("#") || !collectionIds.has(reference.slice(1));
  });
  const calibreNames = metas.filter((meta) => normalizeSpace(meta.getAttribute("name")).toLowerCase() === "calibre:series");
  const calibrePositions = metas.filter((meta) => normalizeSpace(meta.getAttribute("name")).toLowerCase() === "calibre:series_index");
  const conflictingCalibreValues = [...calibreNames, ...calibrePositions].some((meta) => {
    const content = normalizeSpace(meta.getAttribute("content"));
    const text = normalizeSpace(meta.textContent);
    return Boolean(content && text && content !== text);
  });
  const calibreNameValue = calibreNames.map((meta) => normalizeSpace(meta.getAttribute("content")) || metaValue(meta));
  const calibrePositionValue = calibrePositions.map((meta) => normalizeSpace(meta.getAttribute("content")) || metaValue(meta));
  const unsafeCalibreNodes = [...calibreNames, ...calibrePositions].some((meta) => meta.id || meta.hasAttribute("refines"));
  if (
    standardSeries.length > 1 || calibreNames.length > 1 || calibrePositions.length > 1 || conflictingCalibreValues || unsafeCalibreNodes ||
    (calibrePositions.length > 0 && calibreNames.length === 0) || orphanedCollectionRefinements ||
    untyped.length > 0 || (calibreNames.length !== calibrePositions.length && calibreNames.length > 0 && calibrePositions.length > 0)
  ) return { name: "", position: "", editable: false };

  const standardName = standardSeries[0];
  if (standardName?.id && Array.from(metadata.ownerDocument.getElementsByTagName("*"))
    .filter((element) => element.id === standardName.id).length > 1) {
    return { name: valueOf(standardName), position: "", editable: false };
  }
  const standardPositionValues = standardName ? firstRefinedValue(metadata, standardName, "group-position") : [];
  if (standardPositionValues.length > 1) return { name: "", position: "", editable: false };
  const standardPosition = standardName
    ? relatedMetas(metadata, standardName).find((meta) => normalizeSpace(meta.getAttribute("property")) === "group-position")
    : undefined;
  if (standardName && standardName.id && relatedMetas(metadata, standardName).some((meta) => !["collection-type", "group-position"].includes(normalizeSpace(meta.getAttribute("property"))))) {
    return { name: "", position: "", editable: false };
  }

  const standardValue = valueOf(standardName);
  const calibreValue = calibreNameValue[0] ?? "";
  const standardIndex = standardPositionValues[0] ?? "";
  const calibreIndex = calibrePositionValue[0] ?? "";
  if (standardName?.children.length || standardPosition?.children.length || [...calibreNames, ...calibrePositions].some((meta) => meta.children.length > 0)) {
    return { name: standardValue, position: standardIndex || calibreIndex, editable: false };
  }
  if (standardName && calibreNames.length && (standardValue !== calibreValue || standardIndex !== calibreIndex)) {
    return { name: standardValue, position: standardIndex, editable: false };
  }
  if (calibreNames.length && (!calibreValue || (calibrePositionValue.length && !isPositiveDecimal(calibreIndex)))) {
    return { name: calibreValue, position: calibreIndex, editable: false };
  }
  if (standardName && standardPosition && !isPositiveDecimal(standardIndex)) {
    return { name: standardValue, position: standardIndex, editable: false };
  }
  if (standardName && calibreNames.length) {
    return {
      target: { kind: "both", standardName, standardPosition, calibreName: calibreNames[0], calibrePosition: calibrePositions[0] },
      name: standardValue,
      position: standardIndex || calibreIndex,
      editable: true,
    };
  }
  if (standardName) {
    return { target: { kind: "epub3", standardName, standardPosition }, name: standardValue, position: standardIndex, editable: true };
  }
  if (calibreNames.length) {
    return { target: { kind: "calibre", calibreName: calibreNames[0], calibrePosition: calibrePositions[0] }, name: calibreValue, position: calibreIndex, editable: true };
  }
  return {
    target: version.startsWith("3.") ? { kind: "new-epub3" } : { kind: "new-calibre" },
    name: "",
    position: "",
    editable: true,
  };
}

function isPositiveDecimal(value: string): boolean {
  return /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) && Number(value) > 0;
}

export function isValidEpubSeriesPosition(value: string): boolean {
  return value === "" || isPositiveDecimal(value);
}

export function isValidEpubPublicationDate(value: string): boolean {
  if (value === "") return true;
  if (/^\d{4}$/.test(value)) return true;
  const month = /^(\d{4})-(\d{2})$/.exec(value);
  if (month) return Number(month[2]) >= 1 && Number(month[2]) <= 12;

  const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateParts) {
    const year = Number(dateParts[1]);
    const monthNumber = Number(dateParts[2]);
    const day = Number(dateParts[3]);
    if (monthNumber < 1 || monthNumber > 12) return false;
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysPerMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day >= 1 && day <= daysPerMonth[monthNumber - 1];
  }

  const dateTime = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|([+-])(\d{2}):(\d{2}))?$/i.exec(value);
  if (!dateTime || !isValidEpubPublicationDate(dateTime[1])) return false;
  if (Number(dateTime[2]) > 23 || Number(dateTime[3]) > 59 || Number(dateTime[4]) > 59) return false;
  if (dateTime[5] && (Number(dateTime[6]) > 14 || Number(dateTime[7]) > 59 || (Number(dateTime[6]) === 14 && Number(dateTime[7]) !== 0))) return false;
  return true;
}

export function isValidEpubLanguageTag(value: string): boolean {
  const normalized = value.trim();
  const grandfathered = new Set([
    "art-lojban", "cel-gaulish", "en-GB-oed", "i-ami", "i-bnn", "i-default", "i-enochian",
    "i-hak", "i-klingon", "i-lux", "i-mingo", "i-navajo", "i-pwn", "i-tao", "i-tay",
    "i-tsu", "no-bok", "no-nyn", "sgn-BE-FR", "sgn-BE-NL", "sgn-CH-DE", "zh-guoyu",
    "zh-hakka", "zh-min", "zh-min-nan", "zh-xiang",
  ].map((tag) => tag.toLowerCase()));
  if (grandfathered.has(normalized.toLowerCase())) return true;
  const subtags = normalized.split("-");
  if (subtags.some((subtag) => !subtag || !/^[A-Za-z0-9]{1,8}$/.test(subtag))) return false;
  const lower = subtags.map((subtag) => subtag.toLowerCase());
  if (lower[0] === "x") return lower.length > 1;

  let index = 0;
  if (/^[A-Za-z]{2,3}$/.test(subtags[index])) {
    index += 1;
    let extlangCount = 0;
    while (index < subtags.length && /^[A-Za-z]{3}$/.test(subtags[index]) && extlangCount < 3) {
      index += 1;
      extlangCount += 1;
    }
  } else if (/^[A-Za-z]{4}$/.test(subtags[index]) || /^[A-Za-z]{5,8}$/.test(subtags[index])) {
    index += 1;
  } else return false;

  if (index < subtags.length && /^[A-Za-z]{4}$/.test(subtags[index])) index += 1;
  if (index < subtags.length && (/^[A-Za-z]{2}$/.test(subtags[index]) || /^\d{3}$/.test(subtags[index]))) index += 1;

  const variants = new Set<string>();
  while (index < subtags.length && (/^[A-Za-z0-9]{5,8}$/.test(subtags[index]) || /^\d[A-Za-z0-9]{3}$/.test(subtags[index]))) {
    if (variants.has(lower[index])) return false;
    variants.add(lower[index]);
    index += 1;
  }

  const extensions = new Set<string>();
  while (index < subtags.length && /^[0-9A-WY-Za-wy-z]$/.test(subtags[index])) {
    if (extensions.has(lower[index])) return false;
    extensions.add(lower[index]);
    index += 1;
    const start = index;
    while (index < subtags.length && /^[A-Za-z0-9]{2,8}$/.test(subtags[index])) index += 1;
    if (start === index) return false;
  }

  if (index < subtags.length && lower[index] === "x") {
    index += 1;
    if (index === subtags.length) return false;
    index = subtags.length;
  }
  return index === subtags.length;
}

function getTargets(document: Document, version: string): MetadataTargets {
  const packageElement = document.documentElement;
  if (packageElement?.localName !== "package" || packageElement.namespaceURI !== OPF_NS) {
    throw new EpubMetadataError("The EPUB package document has an unsupported structure.");
  }
  if (normalizeSpace(packageElement.getAttribute("version")) !== version) {
    throw new EpubMetadataError("The EPUB package version changed while it was being edited.");
  }
  const metadataElements = directElements(packageElement, OPF_NS, "metadata");
  if (metadataElements.length !== 1) throw new EpubMetadataError("The EPUB metadata section is missing or ambiguous.");
  const metadata = metadataElements[0];
  const limitations: string[] = [];
  const uniqueIdentifier = normalizeSpace(packageElement.getAttribute("unique-identifier"));
  const matchingIdentifiers = directElements(metadata, DC_NS, "identifier").filter((identifier) => identifier.id === uniqueIdentifier);
  const identifierValid = Boolean(uniqueIdentifier && matchingIdentifiers.length === 1 && valueOf(matchingIdentifiers[0]));
  if (!identifierValid) limitations.push("The package unique identifier is missing or ambiguous, so this EPUB cannot be modified safely.");
  const titles = directElements(metadata, DC_NS, "title");
  const creators = directElements(metadata, DC_NS, "creator");
  const metas = opfMetas(metadata);

  const mainTitles = titles.filter((title) => firstRefinedValue(metadata, title, "title-type").some((value) => value.toLowerCase() === "main"));
  const titleTypes = titles.map((title) => firstRefinedValue(metadata, title, "title-type")).flat();
  const hasTitleLanguage = titles.some((title) => Boolean(title.getAttributeNS("http://www.w3.org/XML/1998/namespace", "lang")));
  let title: Element | undefined;
  let titleEditable = true;
  if (titles.length === 0) titleEditable = true;
  else if (titles.length === 1) title = titles[0];
  else if (mainTitles.length === 1) title = mainTitles[0];
  else if (!titleTypes.length && !hasTitleLanguage) title = titles[0];
  else {
    titleEditable = false;
    limitations.push("The primary title cannot be identified safely among multiple refined titles.");
  }
  if (title) {
    if (title.children.length > 0) {
      titleEditable = false;
      limitations.push("The primary title contains nested markup this editor cannot rewrite safely.");
    }
    if (firstRefinedValue(metadata, title, "file-as").length || title.getAttributeNS(OPF_NS, "file-as") || title.getAttribute("opf:file-as")) {
      titleEditable = false;
      limitations.push("The title has a separate sort value that this editor cannot update safely.");
    }
    if (title.id && Array.from(document.getElementsByTagName("*")).filter((element) => element.id === title.id).length > 1) {
      titleEditable = false;
      limitations.push("The title identifier is ambiguous.");
    }
  }
  if (metas.some((meta) => normalizeSpace(meta.getAttribute("name")).toLowerCase() === "calibre:title_sort")) {
    titleEditable = false;
    limitations.push("A separate title sort value may depend on this title and cannot be updated safely.");
  }

  const authorCreators: Element[] = [];
  let authorsEditable = true;
  for (const creator of creators) {
    const role = declaredRole(metadata, creator);
    if (!role.safe) {
      authorsEditable = false;
      limitations.push("Creator roles cannot be interpreted safely.");
      continue;
    }
    if (!role.role || role.role === "aut" || role.role === "author") {
      authorCreators.push(creator);
      if (creator.children.length > 0) {
        authorsEditable = false;
        limitations.push("An author entry contains nested markup this editor cannot rewrite safely.");
      }
      if (creator.id && Array.from(document.getElementsByTagName("*")).filter((element) => element.id === creator.id).length > 1) {
        authorsEditable = false;
        limitations.push("An author identifier is ambiguous.");
      }
      if (creator.getAttributeNS("http://www.w3.org/XML/1998/namespace", "lang")) {
        authorsEditable = false;
        limitations.push("An author entry has language-specific text this editor cannot safely rewrite.");
      }
      const sort = creator.getAttributeNS(OPF_NS, "file-as") || creator.getAttribute("opf:file-as") || firstRefinedValue(metadata, creator, "file-as")[0];
      if (sort) {
        authorsEditable = false;
        limitations.push("An author has a separate sort name that this editor cannot update safely.");
      }
      if (creator.id && relatedMetas(metadata, creator).some((meta) => !["role"].includes(normalizeSpace(meta.getAttribute("property"))))) {
        authorsEditable = false;
        limitations.push("An author has additional refinements this editor cannot update safely.");
      }
    }
  }
  if (metas.some((meta) => normalizeSpace(meta.getAttribute("name")).toLowerCase() === "calibre:author_sort")) {
    authorsEditable = false;
    limitations.push("A separate author sort value may depend on these names and cannot be updated safely.");
  }

  const descriptions = directElements(metadata, DC_NS, "description");
  const languages = directElements(metadata, DC_NS, "language");
  const subjects = directElements(metadata, DC_NS, "subject");
  const publishers = directElements(metadata, DC_NS, "publisher");
  const dates = directElements(metadata, DC_NS, "date");
  const description = descriptions[0];
  const language = languages[0];
  const publisher = publishers[0];
  const publicationDate = dates[0];
  let descriptionEditable = descriptions.length <= 1;
  let languageEditable = true;
  let subjectsEditable = true;
  let publisherEditable = publishers.length <= 1;
  let publicationDateEditable = dates.length <= 1;

  if (!descriptionEditable) limitations.push("Multiple descriptions are present, so the primary summary is ambiguous.");
  if (language?.children.length) {
    languageEditable = false;
    limitations.push("The language entry contains nested markup this editor cannot rewrite safely.");
  }
  if (!publisherEditable) limitations.push("Multiple publishers are present, so the primary publisher is ambiguous.");
  if (!publicationDateEditable || dates.some((date) =>
    (date.id && relatedMetas(metadata, date).length > 0) ||
    Boolean((date.getAttributeNS(OPF_NS, "event") || date.getAttribute("opf:event")) &&
      (date.getAttributeNS(OPF_NS, "event") || date.getAttribute("opf:event")) !== "publication"),
  )) {
    publicationDateEditable = false;
    limitations.push("Publication dates have multiple values or refinements that this editor cannot update safely.");
  }
  if (subjects.some((subject) => subject.id || relatedMetas(metadata, subject).length > 0)) {
    subjectsEditable = false;
    limitations.push("Subject entries have identifiers or refinements this editor cannot update safely.");
  }
  if (subjects.some((subject) => subject.children.length > 0)) {
    subjectsEditable = false;
    limitations.push("A subject entry contains nested markup this editor cannot rewrite safely.");
  }
  if (publishers.some((publisher) => publisher.children.length > 0)) {
    publisherEditable = false;
    limitations.push("A publisher entry contains nested markup this editor cannot rewrite safely.");
  }
  if (dates.some((date) => date.children.length > 0)) {
    publicationDateEditable = false;
    limitations.push("A date entry contains nested markup this editor cannot rewrite safely.");
  }
  if (subjects.some((subject) => subject.attributes.length > 0)) {
    subjectsEditable = false;
    limitations.push("Subject entries have attributes this editor cannot safely preserve when changing the list.");
  }
  if (creators.length > MAX_DISPLAY_AUTHORS) {
    authorsEditable = false;
    limitations.push(`This EPUB has more than ${MAX_DISPLAY_AUTHORS} creator entries, so the author list is read-only.`);
  }
  if (subjects.length > MAX_DISPLAY_SUBJECTS) {
    subjectsEditable = false;
    limitations.push(`This EPUB has more than ${MAX_DISPLAY_SUBJECTS} subject entries, so the subject list is read-only.`);
  }
  for (const [fieldName, element] of [["title", title], ["description", descriptions[0]], ["publisher", publishers[0]], ["publication date", dates[0]]] as const) {
    if ((element?.textContent?.length ?? 0) > MAX_DISPLAY_TEXT) {
      if (fieldName === "title") titleEditable = false;
      if (fieldName === "description") descriptionEditable = false;
      if (fieldName === "publisher") publisherEditable = false;
      if (fieldName === "publication date") publicationDateEditable = false;
      limitations.push(`The ${fieldName} is too large to edit safely.`);
    }
  }
  if ((language?.textContent?.length ?? 0) > MAX_DISPLAY_TEXT) {
    languageEditable = false;
    limitations.push("The language metadata is too large to edit safely.");
  }
  if (authorCreators.some((creator) => creator.textContent!.length > MAX_DISPLAY_TEXT)) {
    authorsEditable = false;
    limitations.push("An author name is too large to edit safely.");
  }
  if (subjects.some((subject) => subject.textContent!.length > MAX_DISPLAY_TEXT)) {
    subjectsEditable = false;
    limitations.push("A subject entry is too large to edit safely.");
  }
  const series = readSeries(metadata, version);
  const packageModified = metas.filter((meta) =>
    normalizeSpace(meta.getAttribute("property")) === "dcterms:modified" && !meta.hasAttribute("refines"),
  );
  if (version.startsWith("3.") && packageModified.length > 1) {
    titleEditable = false;
    authorsEditable = false;
    descriptionEditable = false;
    languageEditable = false;
    subjectsEditable = false;
    publisherEditable = false;
    publicationDateEditable = false;
    series.editable = false;
    limitations.push("Multiple package modification timestamps prevent safe EPUB 3 editing.");
  }

  if (!series.editable) limitations.push("Series metadata is ambiguous or uses a convention this editor cannot update safely.");

  return {
    metadata,
    identifierValid,
    titles,
    ...(title ? { title } : {}),
    authors: authorCreators,
    ...(description ? { description } : {}),
    ...(language ? { language } : {}),
    subjects,
    ...(publisher ? { publisher } : {}),
    ...(publicationDate ? { publicationDate } : {}),
    ...(series.target ? { series: series.target } : {}),
    titleEditable,
    authorsEditable,
    descriptionEditable,
    languageEditable,
    subjectsEditable,
    publisherEditable,
    publicationDateEditable,
    seriesEditable: series.editable,
    limitations,
  };
}

function metadataSnapshot(document: Document, version: string): EpubEditableMetadata {
  const targets = getTargets(document, version);
  const metadata = targets.metadata;
  const creators = targets.authors;
  const description = directElements(metadata, DC_NS, "description")[0];
  const language = directElements(metadata, DC_NS, "language")[0];
  const subjects = directElements(metadata, DC_NS, "subject");
  const publisher = directElements(metadata, DC_NS, "publisher")[0];
  const date = directElements(metadata, DC_NS, "date")[0];
  const series = readSeries(metadata, version);
  const descriptionHasMarkup = Boolean(description && Array.from(description.children).length > 0);
  const editable: Record<EpubMetadataField, boolean> = {
    title: targets.titleEditable,
    authors: targets.authorsEditable,
    description: targets.descriptionEditable,
    language: targets.languageEditable,
    subjects: targets.subjectsEditable,
    publisher: targets.publisherEditable,
    publicationDate: targets.publicationDateEditable,
    seriesName: targets.seriesEditable,
    seriesPosition: targets.seriesEditable,
  };
  if (!targets.identifierValid) {
    for (const field of Object.keys(editable) as EpubMetadataField[]) editable[field] = false;
  }
  return {
    version,
    displayTitle: valueOf(targets.titles[0]).slice(0, MAX_DISPLAY_TEXT),
    title: valueOf(targets.title ?? targets.titles[0]).slice(0, MAX_DISPLAY_TEXT),
    authors: creators.slice(0, MAX_DISPLAY_AUTHORS).map((creator) => valueOf(creator).slice(0, MAX_DISPLAY_TEXT)),
    description: textValue(description).slice(0, MAX_DISPLAY_TEXT),
    descriptionHasMarkup,
    language: valueOf(language).slice(0, MAX_DISPLAY_TEXT),
    subjects: subjects.slice(0, MAX_DISPLAY_SUBJECTS).map((subject) => valueOf(subject).slice(0, MAX_DISPLAY_TEXT)),
    publisher: valueOf(publisher).slice(0, MAX_DISPLAY_TEXT),
    publicationDate: valueOf(date).slice(0, MAX_DISPLAY_TEXT),
    seriesName: series.name,
    seriesPosition: series.position,
    editable,
    limitations: Array.from(new Set(targets.limitations)),
  };
}

export function readEpubEditableMetadata(document: Document, version: string): EpubEditableMetadata {
  return metadataSnapshot(document, version);
}

function ensureNamespacePrefix(parent: Element, namespace: string, preferred: string): string {
  const existing = parent.lookupPrefix(namespace);
  if (existing) return existing;
  let prefix = preferred;
  let suffix = 1;
  while (parent.lookupNamespaceURI(prefix) && parent.lookupNamespaceURI(prefix) !== namespace) {
    prefix = `${preferred}${suffix++}`;
  }
  return prefix;
}

function createDcElement(document: Document, metadata: Element, localName: string): Element {
  const prefix = ensureNamespacePrefix(metadata, DC_NS, "dc");
  const element = document.createElementNS(DC_NS, `${prefix}:${localName}`);
  metadata.appendChild(element);
  return element;
}

function createOpfMeta(document: Document, metadata: Element): Element {
  const prefix = metadata.lookupPrefix(OPF_NS);
  const element = document.createElementNS(OPF_NS, prefix ? `${prefix}:meta` : "meta");
  metadata.appendChild(element);
  return element;
}

function setText(element: Element, value: string): void {
  while (element.firstChild) element.removeChild(element.firstChild);
  element.appendChild(element.ownerDocument.createTextNode(value));
}

function setCalibreMetaValue(meta: Element, value: string): void {
  meta.setAttribute("content", value);
  if (meta.textContent?.trim()) setText(meta, value);
}

function validXmlText(value: string): boolean {
  for (const character of value) {
    const point = character.codePointAt(0)!;
    if (!(point === 0x9 || point === 0xa || point === 0xd || (point >= 0x20 && point <= 0xd7ff) || (point >= 0xe000 && point <= 0xfffd) || (point >= 0x10000 && point <= 0x10ffff))) return false;
  }
  return true;
}

function normalizeAuthors(values: string[]): string[] {
  return values.map(normalizeSpace).filter(Boolean);
}

function normalizeSubjects(values: string[]): string[] {
  return values.map(normalizeSpace).filter(Boolean);
}

function stableProjection(snapshot: EpubEditableMetadata): EpubMetadataProjection {
  return {
    title: snapshot.title,
    authors: snapshot.authors,
    description: snapshot.description,
    language: snapshot.language,
    subjects: snapshot.subjects,
    publisher: snapshot.publisher,
    publicationDate: snapshot.publicationDate,
    seriesName: snapshot.seriesName,
    seriesPosition: snapshot.seriesPosition,
  };
}

function sameValue(first: unknown, second: unknown): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

function createChange(field: EpubMetadataField, before: string | string[], after: string | string[]): EpubMetadataChange | undefined {
  if (sameValue(before, after)) return undefined;
  const cleared = Array.isArray(after) ? after.length === 0 : after === "";
  return { field, before, after, cleared };
}

function primaryElement(metadata: Element, localName: string): Element | undefined {
  return directElements(metadata, DC_NS, localName)[0];
}

function setScalar(document: Document, metadata: Element, localName: string, value: string, preferred?: Element): void {
  let target = preferred ?? primaryElement(metadata, localName);
  if (!target && value) target = createDcElement(document, metadata, localName);
  if (!target) return;
  if (!value) {
    target.remove();
    return;
  }
  setText(target, value);
}

function removeSafeAuthorElements(metadata: Element, authors: Element[]): void {
  for (const author of authors) {
    const hasUnknownAttribute = Array.from(author.attributes).some((attribute) =>
      attribute.namespaceURI !== XMLNS_NS &&
      !(attribute.namespaceURI === OPF_NS && attribute.localName === "role") &&
      !(attribute.namespaceURI === null && attribute.name === "opf:role"),
    );
    if (author.id || relatedMetas(metadata, author).length > 0 || hasUnknownAttribute) {
      throw new EpubMetadataError("Changing the number of authors could orphan an author identifier or refinement.");
    }
  }
  authors.forEach((author) => author.remove());
}

function appendAuthor(document: Document, metadata: Element, version: string, roleStyle: "unmarked" | "attribute" | "refinement"): Element {
  const creator = createDcElement(document, metadata, "creator");
  if (roleStyle === "attribute") {
    const prefix = ensureNamespacePrefix(metadata, OPF_NS, "opf");
    creator.setAttributeNS(OPF_NS, `${prefix}:role`, "aut");
  } else if (roleStyle === "refinement" && version.startsWith("3.")) {
    const usedIds = new Set(Array.from(metadata.ownerDocument.getElementsByTagName("*"), (element) => element.id).filter(Boolean));
    let index = 1;
    let id = `fb-metadata-author-${index}`;
    while (usedIds.has(id)) id = `fb-metadata-author-${++index}`;
    creator.id = id;
    const role = createOpfMeta(document, metadata);
    role.setAttribute("refines", `#${id}`);
    role.setAttribute("property", "role");
    role.setAttribute("scheme", MARC_RELATORS);
    role.appendChild(document.createTextNode("aut"));
  }
  return creator;
}

function updateAuthors(document: Document, metadata: Element, version: string, before: string[], after: string[]): void {
  const targets = getTargets(document, version);
  if (before.length === after.length) {
    targets.authors.forEach((author, index) => setText(author, after[index]));
    return;
  }
  const roleStyle = targets.authors.some((author) => author.getAttributeNS(OPF_NS, "role") === "aut" || author.getAttribute("opf:role") === "aut")
    ? "attribute"
    : targets.authors.some((author) => firstRefinedValue(metadata, author, "role").includes("aut"))
      ? "refinement"
      : "unmarked";
  const firstIndex = targets.authors.length ? Array.from(metadata.children).indexOf(targets.authors[0]) : metadata.children.length;
  removeSafeAuthorElements(metadata, targets.authors);
  const reference = metadata.children.item(firstIndex);
  for (const name of after) {
    const author = appendAuthor(document, metadata, version, roleStyle);
    setText(author, name);
    if (reference) metadata.insertBefore(author, reference);
  }
}

function addSeries(document: Document, metadata: Element, name: string, position: string, version: string): void {
  if (!name) return;
  if (version.startsWith("3.")) {
    const id = `fb-metadata-series-1`;
    const usedIds = new Set(Array.from(metadata.ownerDocument.getElementsByTagName("*"), (element) => element.id).filter(Boolean));
    let index = 1;
    let candidate = id;
    while (usedIds.has(candidate)) candidate = `fb-metadata-series-${++index}`;
    const collection = createOpfMeta(document, metadata);
    collection.setAttribute("property", "belongs-to-collection");
    collection.setAttribute("id", candidate);
    collection.appendChild(document.createTextNode(name));
    const type = createOpfMeta(document, metadata);
    type.setAttribute("refines", `#${candidate}`);
    type.setAttribute("property", "collection-type");
    type.appendChild(document.createTextNode("series"));
    if (position) {
      const groupPosition = createOpfMeta(document, metadata);
      groupPosition.setAttribute("refines", `#${candidate}`);
      groupPosition.setAttribute("property", "group-position");
      groupPosition.appendChild(document.createTextNode(position));
    }
  } else {
    const nameMeta = createOpfMeta(document, metadata);
    nameMeta.setAttribute("name", "calibre:series");
    nameMeta.setAttribute("content", name);
    if (position) {
      const positionMeta = createOpfMeta(document, metadata);
      positionMeta.setAttribute("name", "calibre:series_index");
      positionMeta.setAttribute("content", position);
    }
  }
}

function updateSeries(metadata: Element, target: SeriesTarget | undefined, patch: EpubMetadataPatch, version: string, document: Document): void {
  const current = readSeries(metadata, version);
  const name = patch.seriesName ?? current.name;
  const position = patch.seriesPosition ?? current.position;
  if (Boolean(name) !== Boolean(position) && patch.seriesPosition !== undefined && !name) {
    throw new EpubMetadataError("Add a series name before setting a series position.");
  }
  if (position && !isPositiveDecimal(position)) throw new EpubMetadataError("Enter a positive series position, such as 2 or 2.5.");
  if (!target || target.kind === "new-epub3" || target.kind === "new-calibre") {
    if (name) addSeries(document, metadata, name, position, version);
    return;
  }
  const removeStandard = target.kind === "epub3" || target.kind === "both";
  const removeCalibre = target.kind === "calibre" || target.kind === "both";
  if (!name) {
    if (removeStandard && target.standardName) {
      const id = target.standardName.id;
      target.standardName.remove();
      if (id) relatedMetas(metadata, { id } as Element).forEach((meta) => meta.remove());
    }
    if (removeCalibre) {
      target.calibreName?.remove();
      target.calibrePosition?.remove();
    }
    return;
  }
  if (removeStandard && target.standardName) {
    setText(target.standardName, name);
    if (position) {
      let groupPosition = target.standardPosition;
      if (!groupPosition) {
        groupPosition = createOpfMeta(document, metadata);
        groupPosition.setAttribute("refines", `#${target.standardName.id}`);
        groupPosition.setAttribute("property", "group-position");
      }
      setText(groupPosition, position);
    } else target.standardPosition?.remove();
  }
  if (removeCalibre && target.calibreName) {
    setCalibreMetaValue(target.calibreName, name);
    if (target.calibrePosition) {
      if (position) setCalibreMetaValue(target.calibrePosition, position);
      else target.calibrePosition.remove();
    } else if (position) {
      const index = createOpfMeta(document, metadata);
      index.setAttribute("name", "calibre:series_index");
      index.setAttribute("content", position);
    }
  }
}

function packageModified(metadata: Element): Element | undefined {
  const modified = opfMetas(metadata).filter((meta) =>
    normalizeSpace(meta.getAttribute("property")) === "dcterms:modified" && !meta.hasAttribute("refines"),
  );
  if (modified.length > 1) throw new EpubMetadataError("Multiple package modification timestamps prevent safe editing.");
  return modified[0];
}

function setModifiedText(element: Element, value: string): void {
  let timestamp: Text | undefined;
  for (const child of Array.from(element.childNodes)) {
    if (child.nodeType === child.COMMENT_NODE || child.nodeType === child.PROCESSING_INSTRUCTION_NODE) continue;
    if (child.nodeType !== child.TEXT_NODE || (child.nodeValue?.trim() && timestamp)) {
      throw new EpubMetadataError("The EPUB's modification timestamp has ambiguous markup and cannot be edited safely.");
    }
    if (child.nodeValue?.trim()) timestamp = child as Text;
  }
  if (timestamp) timestamp.data = timestamp.data.replace(/\S(?:[\s\S]*\S)?/, value);
  else element.appendChild(element.ownerDocument.createTextNode(value));
}

function createModified(metadata: Element): Element {
  const meta = createOpfMeta(metadata.ownerDocument, metadata);
  meta.setAttribute("property", "dcterms:modified");
  return meta;
}

function updateModified(metadata: Element): void {
  const value = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  setModifiedText(packageModified(metadata) ?? createModified(metadata), value);
}

function normalizePatch(patch: EpubMetadataPatch): EpubMetadataPatch {
  const result: EpubMetadataPatch = { ...patch };
  if (result.authors !== undefined) result.authors = normalizeAuthors(result.authors);
  if (result.subjects !== undefined) result.subjects = normalizeSubjects(result.subjects);
  for (const field of ["title", "description", "language", "publisher", "publicationDate", "seriesName", "seriesPosition"] as const) {
    if (result[field] !== undefined) {
      result[field] = field === "description" ? result[field]!.trim() : normalizeSpace(result[field]);
    }
  }
  if (result.seriesName === "" && result.seriesPosition === undefined) result.seriesPosition = "";
  return result;
}

function validatePatch(document: Document, original: EpubEditableMetadata, patch: EpubMetadataPatch): EpubMetadataPatch {
  const normalized = normalizePatch(patch);
  for (const field of Object.keys(normalized) as EpubMetadataField[]) {
    if (!original.editable[field]) throw new EpubMetadataError(original.limitations[0] ?? `The ${field} field cannot be edited safely in this EPUB.`);
  }
  for (const [field, value] of Object.entries(normalized) as Array<[EpubMetadataField, string | string[]]>) {
    const values = Array.isArray(value) ? value : [value];
    if (values.some((item) => !validXmlText(item))) throw new EpubMetadataError(`The ${field} field contains characters that XML cannot store.`);
  }
  if (normalized.title === "") throw new EpubMetadataError("A book title is required.");
  if (normalized.language === "") throw new EpubMetadataError("A publication language is required.");
  if (normalized.language !== undefined && !isValidEpubLanguageTag(normalized.language)) {
    throw new EpubMetadataError("Enter a valid language tag, such as en, en-GB, or zh-Hant.");
  }
  if (normalized.publicationDate !== undefined && !isValidEpubPublicationDate(normalized.publicationDate)) {
    throw new EpubMetadataError("Enter a publication date as a year, date, or ISO 8601 date and time.");
  }
  if (!isValidEpubSeriesPosition(normalized.seriesPosition ?? "")) {
    throw new EpubMetadataError("Enter a positive series position, such as 2 or 2.5.");
  }
  if (normalized.seriesPosition !== undefined && normalized.seriesPosition !== "" && !normalized.seriesName && !original.seriesName) {
    throw new EpubMetadataError("Add a series name before setting a series position.");
  }
  const targets = getTargets(document, original.version);
  const metadata = targets.metadata;
  const nextTitle = normalized.title ?? valueOf(targets.title ?? targets.titles[0]);
  const currentLanguage = directElements(metadata, DC_NS, "language")[0];
  const nextLanguage = normalized.language ?? valueOf(currentLanguage);
  if (!nextTitle) throw new EpubMetadataError("A book title is required before metadata can be updated.");
  if (!nextLanguage) throw new EpubMetadataError("A publication language is required before metadata can be updated.");
  const clearables: Array<[string, Element | undefined]> = [
    ["description", directElements(metadata, DC_NS, "description")[0]],
    ["publisher", directElements(metadata, DC_NS, "publisher")[0]],
    ["publication date", directElements(metadata, DC_NS, "date")[0]],
  ];
  for (const [field, element] of clearables) {
    const patchValue = field === "publication date" ? normalized.publicationDate : normalized[field as "description" | "publisher"];
    if (patchValue === "" && element && (element.id || relatedMetas(metadata, element).length > 0)) {
      throw new EpubMetadataError(`This ${field} has linked metadata, so it cannot be cleared safely.`);
    }
  }
  if (normalized.authors?.length === 0 && original.authors.length > 0) {
    const targets = getTargets(document, original.version);
    if (targets.authors.some((author) => author.id || relatedMetas(metadata, author).length > 0)) {
      throw new EpubMetadataError("These author entries have linked metadata, so they cannot be cleared safely.");
    }
  }
  return normalized;
}

function buildChanges(original: EpubEditableMetadata, patch: EpubMetadataPatch): EpubMetadataChange[] {
  const changes: EpubMetadataChange[] = [];
  const fields: EpubMetadataField[] = ["title", "authors", "description", "language", "subjects", "publisher", "publicationDate", "seriesName", "seriesPosition"];
  for (const field of fields) {
    const after = patch[field];
    if (after === undefined) continue;
    const change = createChange(field, original[field] as string | string[], after as string | string[]);
    if (change) changes.push(change);
  }
  return changes;
}

export function applyEpubMetadataChanges(
  document: Document,
  original: EpubEditableMetadata,
  patch: EpubMetadataPatch,
): EpubMetadataMutation {
  const current = metadataSnapshot(document, original.version);
  if (!sameValue(stableProjection(current), stableProjection(original))) {
    throw new EpubMetadataError("The EPUB metadata changed while the editor was open. Reload the file before applying changes.");
  }
  const normalized = normalizePatch(patch);
  const changes = buildChanges(original, normalized);
  if (!changes.length) return { changes, expected: stableProjection(current) };
  validatePatch(document, original, normalized);

  const clone = document.cloneNode(true) as Document;
  const targets = getTargets(clone, original.version);
  const metadata = targets.metadata;
  const fields = new Set(changes.map((change) => change.field));

  if (fields.has("title")) setScalar(clone, metadata, "title", normalized.title!, targets.title);
  if (fields.has("authors")) updateAuthors(clone, metadata, original.version, original.authors, normalized.authors!);
  if (fields.has("description")) setScalar(clone, metadata, "description", normalized.description!);
  if (fields.has("language")) setScalar(clone, metadata, "language", normalized.language!);
  if (fields.has("subjects")) {
    const sharedCount = Math.min(targets.subjects.length, normalized.subjects!.length);
    for (let index = 0; index < sharedCount; index += 1) setText(targets.subjects[index], normalized.subjects![index]);
    for (let index = sharedCount; index < targets.subjects.length; index += 1) targets.subjects[index].remove();
    for (let index = sharedCount; index < normalized.subjects!.length; index += 1) {
      setText(createDcElement(clone, metadata, "subject"), normalized.subjects![index]);
    }
  }
  if (fields.has("publisher")) setScalar(clone, metadata, "publisher", normalized.publisher!);
  if (fields.has("publicationDate")) setScalar(clone, metadata, "date", normalized.publicationDate!);
  if (fields.has("seriesName") || fields.has("seriesPosition")) updateSeries(metadata, targets.series, normalized, original.version, clone);

  if (original.version.startsWith("3.")) updateModified(metadata);
  let xml = new XMLSerializer().serializeToString(clone);
  if (!/^\s*<\?xml\b/i.test(xml)) xml = `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`;
  const encoded = new TextEncoder().encode(xml);
  const verified = parseSafeEpubXml(encoded);
  const expected: EpubMetadataProjection = { ...stableProjection(original) };
  Object.assign(expected, normalized);
  const verifiedMetadata = metadataSnapshot(verified, original.version);
  for (const field of Array.from(fields)) {
    if (!sameValue(verifiedMetadata[field], expected[field])) {
      throw new EpubMetadataError(`The updated ${field} value could not be verified after XML serialization.`);
    }
  }
  return { xml, changes, expected };
}

function replaceContentWithMarker(element: Element | undefined): void {
  if (!element) return;
  while (element.firstChild) element.removeChild(element.firstChild);
  element.appendChild(element.ownerDocument.createTextNode("__edited-metadata-value__"));
}

function maskElementPair(beforeElement: Element | undefined, afterElement: Element | undefined): void {
  if (beforeElement && afterElement) {
    replaceContentWithMarker(beforeElement);
    replaceContentWithMarker(afterElement);
  } else {
    removeElements([beforeElement, afterElement].filter((element): element is Element => Boolean(element)));
  }
}

function removeElements(elements: Element[]): void {
  elements.forEach((element) => element.remove());
}

function maskSeriesMetadata(metadata: Element, version: string): void {
  const target = readSeries(metadata, version).target;
  if (!target || target.kind === "new-epub3" || target.kind === "new-calibre") return;
  const seriesNodes = [target.standardName, target.standardPosition, target.calibreName, target.calibrePosition]
    .filter((element): element is Element => Boolean(element));
  const collectionId = target.standardName?.id;
  if (collectionId) {
    seriesNodes.push(...opfMetas(metadata).filter((meta) =>
      normalizeSpace(meta.getAttribute("refines")) === `#${collectionId}` &&
      ["collection-type", "group-position"].includes(normalizeSpace(meta.getAttribute("property"))),
    ));
  }
  removeElements(Array.from(new Set(seriesNodes)));
}

/**
 * Confirms that metadata outside the explicitly edited fields is structurally
 * identical before and after mutation. The known EPUB 3 package timestamp is
 * excluded because it is intentionally refreshed for every real edit.
 */
export function assertUneditedEpubMetadataPreserved(
  before: Document,
  after: Document,
  version: string,
  fields: readonly EpubMetadataField[],
): void {
  const beforeCopy = before.cloneNode(true) as Document;
  const afterCopy = after.cloneNode(true) as Document;
  const beforeMutable = getTargets(beforeCopy, version);
  const afterMutable = getTargets(afterCopy, version);
  const beforeMetadata = beforeMutable.metadata;
  const afterMetadata = afterMutable.metadata;
  const selected = new Set(fields);

  if (selected.has("title")) {
    maskElementPair(beforeMutable.title, afterMutable.title);
  }
  if (selected.has("authors")) {
    if (beforeMutable.authors.length === afterMutable.authors.length) {
      beforeMutable.authors.forEach(replaceContentWithMarker);
      afterMutable.authors.forEach(replaceContentWithMarker);
    } else {
      removeElements(beforeMutable.authors);
      removeElements(afterMutable.authors);
    }
  }
  if (selected.has("description")) {
    maskElementPair(
      directElements(beforeMutable.metadata, DC_NS, "description")[0],
      directElements(afterMutable.metadata, DC_NS, "description")[0],
    );
  }
  if (selected.has("language")) {
    maskElementPair(beforeMutable.language, afterMutable.language);
  }
  if (selected.has("subjects")) {
    removeElements(directElements(beforeMutable.metadata, DC_NS, "subject"));
    removeElements(directElements(afterMutable.metadata, DC_NS, "subject"));
  }
  if (selected.has("publisher")) {
    maskElementPair(
      directElements(beforeMutable.metadata, DC_NS, "publisher")[0],
      directElements(afterMutable.metadata, DC_NS, "publisher")[0],
    );
  }
  if (selected.has("publicationDate")) {
    maskElementPair(beforeMutable.publicationDate, afterMutable.publicationDate);
  }
  if (selected.has("seriesName") || selected.has("seriesPosition")) {
    maskSeriesMetadata(beforeMutable.metadata, version);
    maskSeriesMetadata(afterMutable.metadata, version);
  }
  if (version.startsWith("3.")) {
    const afterModified = packageModified(afterMetadata);
    if (!afterModified) throw new EpubMetadataError("The EPUB package modification timestamp is missing after editing.");
    setModifiedText(packageModified(beforeMetadata) ?? createModified(beforeMetadata), "MODIFIED");
    setModifiedText(afterModified, "MODIFIED");
  }

  beforeMetadata.normalize();
  afterMetadata.normalize();

  if (!beforeMetadata.isEqualNode(afterMetadata)) {
    throw new EpubMetadataError("The EPUB metadata outside the selected fields changed during editing.");
  }
}

import { getCanonicalPageUrl } from "./publicUrls";
export const EPUB_INSPECTOR_URL = getCanonicalPageUrl("/tools/epub-inspector");

export interface InspectionDocument {
  position: number;
  title: string;
  words: number | null;
  included: boolean;
  exclusion?: "non-linear" | "navigation" | "cover" | "duplicate" | "unreadable";
  note?: string;
}

export interface InspectionFact {
  label: string;
  values: readonly string[];
}

export interface InspectionCover {
  blob?: Blob;
  format?: string;
  width?: number;
  height?: number;
  bytes?: number;
  note?: string;
}

export interface EpubInspection {
  version: string;
  fileBytes: number;
  words: number | null;
  partial: boolean;
  titles: readonly string[];
  creators: readonly string[];
  metadata: readonly InspectionFact[];
  extensions: readonly InspectionFact[];
  unknownMetadata: number;
  structure: readonly InspectionFact[];
  documents: readonly InspectionDocument[];
  warnings: readonly string[];
  cover?: InspectionCover;
}

export function formatEpubSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
}

export function formatInspectionSummary(
  result: EpubInspection,
  options: { title: boolean; metadata: boolean; structure: boolean; link: boolean },
  estimates: readonly string[],
): string {
  const lines = [
    "EPUB inspection",
    `EPUB version: ${result.version}`,
    `File size: ${formatEpubSize(result.fileBytes)}`,
    `Counted content documents: ${result.documents.filter((document) => document.included).length}`,
    result.words === null ? "Word count: unavailable"
      : `${result.partial ? "Partial estimated word count" : "Estimated word count"}: ${result.words.toLocaleString("en-US")}`,
    ...estimates,
  ];
  if (options.title) {
    if (result.titles.length) lines.push(`Title: ${result.titles.join("; ")}`);
    if (result.creators.length) lines.push(`Creators: ${result.creators.join("; ")}`);
  }
  function appendFacts(facts: readonly InspectionFact[]) {
    for (const { label, values } of facts) if (values.length) lines.push(`${label}: ${values.join("; ")}`);
  }
  if (options.metadata) appendFacts([...result.metadata, ...result.extensions]);
  if (options.structure) appendFacts(result.structure);
  if (options.link) lines.push("", `Inspect an EPUB with FanFicBinder: ${EPUB_INSPECTOR_URL}`);
  return lines.join("\n");
}

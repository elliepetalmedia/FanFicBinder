import { getCanonicalPageUrl } from "./publicUrls";
import {
  calculateReading,
  DEFAULT_DAILY_MINUTES,
  DEFAULT_READING_WPM,
  formatDuration,
  formatNumber,
  MAX_CHAPTER_COUNT,
  MAX_WORD_COUNT,
  parseNumericInput,
} from "./readingCalculator";

export type CompletionStatus = "complete" | "in-progress" | "hiatus" | "abandoned" | "unknown";
export type WarningMode = "unspecified" | "none" | "creator-chose-not-to-use" | "unknown" | "custom";
export type RecommendationField =
  | "author" | "fandom" | "pairing" | "source" | "url" | "words" | "chapters"
  | "status" | "rating" | "warnings" | "tags" | "review" | "personalRating" | "estimates";

export interface RecommendationInput {
  title: string;
  author: string;
  fandom: string;
  pairing: string;
  source: string;
  url: string;
  words: string;
  chapters: string;
  status: CompletionStatus | "";
  rating: string;
  ratingCustom: string;
  warningMode: WarningMode;
  warnings: string[];
  warningCustom: string;
  tags: string[];
  review: string;
  personalRating: string;
}

export interface RecommendationVisibility extends Record<RecommendationField, boolean> {}

export interface RecommendationModel {
  title: string;
  author?: string;
  fandom?: string;
  pairing?: string;
  source?: string;
  url?: string;
  words?: number;
  chapters?: number;
  status?: CompletionStatus;
  rating?: string;
  warningMode: WarningMode;
  warnings: string[];
  tags: string[];
  review?: string;
  personalRating?: string;
  estimates?: { readingTime: string; pages: string; referenceNovels: string; wpm: number };
  visibility: RecommendationVisibility;
  attributionReminder: boolean;
}

export interface RecommendationCardContent {
  title: string;
  author?: string;
  review?: string;
  details: Array<{ label: string; value: string }>;
  badges?: string[];
  sourceUrl?: string;
  example?: boolean;
}

export const RECOMMENDATION_CANONICAL_URL = getCanonicalPageUrl("/tools/fanfiction-recommendation-card");
export const RECOMMENDATION_DEFAULT_WPM = DEFAULT_READING_WPM;
export const RECOMMENDATION_FIELDS: RecommendationField[] = [
  "author", "fandom", "pairing", "source", "url", "words", "chapters", "status",
  "rating", "warnings", "tags", "review", "personalRating", "estimates",
];

export const STATUS_OPTIONS: Array<{ value: CompletionStatus; label: string }> = [
  { value: "complete", label: "Complete" },
  { value: "in-progress", label: "Work in progress" },
  { value: "hiatus", label: "Hiatus" },
  { value: "abandoned", label: "Abandoned" },
  { value: "unknown", label: "Unknown" },
];
export const WARNING_MODE_OPTIONS: Array<{ value: WarningMode; label: string }> = [
  { value: "unspecified", label: "No warning information entered" },
  { value: "none", label: "No warnings apply" },
  { value: "creator-chose-not-to-use", label: "Creator chose not to use warnings" },
  { value: "unknown", label: "Warning status unknown" },
  { value: "custom", label: "Custom warning text" },
];

export const EMPTY_RECOMMENDATION: RecommendationInput = {
  title: "", author: "", fandom: "", pairing: "", source: "", url: "", words: "", chapters: "",
  status: "", rating: "", ratingCustom: "", warningMode: "unspecified", warnings: [], warningCustom: "",
  tags: [], review: "", personalRating: "",
};

const MAX = {
  title: 120, author: 80, fandom: 120, pairing: 120, source: 60, rating: 60,
  warning: 120, tag: 40, tags: 12, review: 500, url: 2048,
} as const;

const RATINGS = new Set(["General audiences", "Teen audiences", "Mature audiences", "Explicit content", "Unrated"]);
const WARNINGS = new Set(["Graphic violence", "Major character death", "Sexual violence", "Underage sexual content"]);
const STATUSES = new Set<CompletionStatus>(["complete", "in-progress", "hiatus", "abandoned", "unknown"]);
const WARNING_MODES = new Set<WarningMode>(["unspecified", "none", "creator-chose-not-to-use", "unknown", "custom"]);

export const RECOMMENDATION_LIMITS = { ...MAX, words: MAX_WORD_COUNT, chapters: MAX_CHAPTER_COUNT };
export const RATING_OPTIONS = Array.from(RATINGS);
export const WARNING_OPTIONS = Array.from(WARNINGS);

function countGraphemes(value: string): number {
  if (typeof Intl.Segmenter === "function") {
    return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value)).length;
  }
  return Array.from(value).length;
}

function cleanText(raw: string, label: string, max: number, errors: Record<string, string>, key: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(value)) {
    errors[key] = `${label} contains unsupported control characters.`;
  } else if (countGraphemes(value) > max) {
    errors[key] = `${label} must be ${max} characters or fewer.`;
  }
  return value;
}

function validateStoryUrl(raw: string, errors: Record<string, string>): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  if (value.length > MAX.url) {
    errors.url = `Story URL must be ${MAX.url} characters or fewer.`;
    return undefined;
  }
  try {
    const parsed = new URL(value);
    const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
    if (!authority || authority.includes("@") || /[\\\s<>"\u0000-\u001f\u007f-\u009f]/.test(value)
      || /%(?![\da-f]{2})/i.test(value) || !parsed.hostname || parsed.username || parsed.password) {
      errors.url = "Enter a complete HTTP or HTTPS story URL without embedded credentials.";
      return undefined;
    }
    return value;
  } catch {
    errors.url = "Enter a complete HTTP or HTTPS story URL.";
    return undefined;
  }
}

function cleanList(values: string[], label: string, maxItems: number, maxLength: number, errors: Record<string, string>, key: string): string[] {
  if (!Array.isArray(values)) {
    errors[key] = `${label} must be a list.`;
    return [];
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    if (typeof raw !== "string") {
      errors[key] = `${label} must contain text only.`;
      continue;
    }
    const value = cleanText(raw, label, maxLength, errors, key);
    if (!value) continue;
    const normalized = value.toLocaleLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(value);
  }
  if (result.length > maxItems) errors[key] = `${label} can contain at most ${maxItems} items.`;
  return result.slice(0, maxItems);
}

export function visibilityDefaults(): RecommendationVisibility {
  return {
    author: true, fandom: true, pairing: true, source: true, url: false, words: true, chapters: true,
    status: true, rating: true, warnings: true, tags: true, review: true, personalRating: true, estimates: false,
  };
}

export const EXAMPLE_RECOMMENDATIONS: RecommendationInput[] = [
  {
    ...EMPTY_RECOMMENDATION,
    title: "The Cartographer of Quiet Stars",
    author: "Mira North",
    fandom: "The Glass Meridian (fictional)",
    pairing: "Aster Vale / Rowan Quill",
    source: "Example Archive",
    url: "https://example.com/stories/quiet-stars",
    words: "84000",
    chapters: "18",
    status: "complete",
    rating: "Teen audiences",
    warningMode: "none",
    tags: ["slow burn", "found family", "astronomy"],
    review: "A gentle, beautifully paced journey about making a home among the stars.",
    personalRating: "5/5",
  },
  {
    ...EMPTY_RECOMMENDATION,
    title: "A Treaty Written in Rain",
    author: "Jules Fern",
    fandom: "Crown of Tides (fictional)",
    source: "Example Archive",
    url: "https://example.com/stories/treaty-in-rain",
    words: "120000",
    chapters: "24",
    status: "in-progress",
    rating: "General audiences",
    warningMode: "unknown",
    tags: ["political intrigue", "mutual pining"],
    review: "The worldbuilding is vivid, and every conversation changes the stakes.",
  },
];

/** Validate manual story information and derive only estimates supported by valid input. */
export function buildRecommendation(
  input: RecommendationInput,
  visibility: Partial<RecommendationVisibility> = {},
): { model: RecommendationModel | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const title = cleanText(input.title, "Story title", MAX.title, errors, "title");
  if (!title) errors.title ??= "Enter a story title.";
  const author = cleanText(input.author, "Author name", MAX.author, errors, "author");
  const fandom = cleanText(input.fandom, "Fandom", MAX.fandom, errors, "fandom");
  const pairing = cleanText(input.pairing, "Relationship or pairing", MAX.pairing, errors, "pairing");
  const source = cleanText(input.source, "Story source", MAX.source, errors, "source");
  const rating = input.rating === "custom"
    ? cleanText(input.ratingCustom, "Custom rating", MAX.rating, errors, "ratingCustom")
    : input.rating ? (RATINGS.has(input.rating) ? input.rating : (errors.rating = "Choose a supported rating or enter a custom rating.", undefined)) : undefined;
  if (input.rating === "custom" && !rating) errors.ratingCustom ??= "Enter a custom rating or leave rating unset.";
  const status = !input.status ? undefined : STATUSES.has(input.status) ? input.status : (errors.status = "Choose a valid completion status.", undefined);
  const warningMode = WARNING_MODES.has(input.warningMode) ? input.warningMode : (errors.warningMode = "Choose a valid warning status.", "unspecified");
  const warningItems = cleanList(input.warnings, "Content warning", 8, MAX.warning, errors, "warnings");
  const customWarning = cleanText(input.warningCustom, "Custom warning", MAX.warning, errors, "warningCustom");
  if (warningMode === "custom" && customWarning) warningItems.push(customWarning);
  if (warningMode === "custom" && warningItems.length === 0) errors.warningCustom = "Enter a custom warning or choose a different warning status.";
  if (warningMode !== "custom" && customWarning) errors.warningCustom = "Select custom warning status to include a custom warning.";
  if (warningMode === "none" && warningItems.length) errors.warnings = "Remove warning text when selecting ‘No warnings apply’.";
  if (warningMode === "creator-chose-not-to-use" && warningItems.length) errors.warnings = "Remove warning text when using the creator’s warning status.";
  if (warningMode === "unknown" && warningItems.length) errors.warnings = "Remove warning text when the warning status is unknown.";
  if (warningMode === "unspecified" && warningItems.length) errors.warningMode = "Choose how to describe the entered content warnings.";
  const tags = cleanList(input.tags, "Tag", MAX.tags, MAX.tag, errors, "tags");
  const review = cleanText(input.review, "Personal recommendation", MAX.review, errors, "review");
  const personalRating = cleanText(input.personalRating, "Personal rating", 20, errors, "personalRating");
  if (personalRating) {
    const parsed = personalRating.match(/^(\d+(?:\.\d+)?)(?:\s*\/\s*5)?$/);
    if (!parsed || Number(parsed[1]) < 1 || Number(parsed[1]) > 5) {
      errors.personalRating = "Use a rating from 1 to 5, such as 4.5/5.";
    }
  }
  const url = validateStoryUrl(input.url, errors);

  const wordsParsed = parseNumericInput(input.words, { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true, optional: true, thousands: true });
  const chaptersParsed = parseNumericInput(input.chapters, { label: "Chapter count", min: 0, max: MAX_CHAPTER_COUNT, integer: true, optional: true, thousands: true });
  if (wordsParsed.error) errors.words = wordsParsed.error;
  if (chaptersParsed.error) errors.chapters = chaptersParsed.error;
  if (wordsParsed.value !== null && chaptersParsed.value !== null && wordsParsed.value > 0 && chaptersParsed.value > wordsParsed.value) {
    errors.chapters = "Chapter count cannot exceed the word count.";
  }

  const visible: RecommendationVisibility = { ...visibilityDefaults(), ...visibility };
  for (const field of RECOMMENDATION_FIELDS) if (typeof visible[field] !== "boolean") errors.visibility = "Choose whether each optional field appears on the card.";
  if (Object.keys(errors).length) return { model: null, errors };
  const words = wordsParsed.value ?? undefined;
  const chapters = chaptersParsed.value ?? undefined;
  const estimates = words === undefined ? undefined : (() => {
    const reading = calculateReading({ words, readingWpm: RECOMMENDATION_DEFAULT_WPM, dailyMinutes: DEFAULT_DAILY_MINUTES });
    return {
      readingTime: formatDuration(reading.readingMinutes),
      pages: `${formatNumber(reading.pagesMin, 0)}–${formatNumber(reading.pagesMax, 0)}`,
      referenceNovels: formatNumber(reading.novelEquivalents),
      wpm: RECOMMENDATION_DEFAULT_WPM,
    };
  })();
  const validatedRating = input.rating === "custom" ? rating : input.rating || undefined;
  return {
    model: {
      title: title!, author, fandom, pairing, source, url, words, chapters, status, rating: validatedRating,
      warningMode, warnings: warningItems, tags, review, personalRating, estimates, visibility: visible,
      attributionReminder: !author || !url,
    },
    errors: {},
  };
}

/** Return the fields selected for output while preserving core title and status information. */
export function visibleRecommendation(model: RecommendationModel): RecommendationModel {
  const result = { ...model };
  for (const field of RECOMMENDATION_FIELDS) {
    if (model.visibility[field]) continue;
    switch (field) {
      case "author": result.author = undefined; break;
      case "fandom": result.fandom = undefined; break;
      case "pairing": result.pairing = undefined; break;
      case "source": result.source = undefined; break;
      case "url": result.url = undefined; break;
      case "words": result.words = undefined; break;
      case "chapters": result.chapters = undefined; break;
      case "status": result.status = undefined; break;
      case "rating": result.rating = undefined; break;
      case "warnings": result.warnings = []; result.warningMode = "unspecified"; break;
      case "tags": result.tags = []; break;
      case "review": result.review = undefined; break;
      case "personalRating": result.personalRating = undefined; break;
      case "estimates": result.estimates = undefined; break;
    }
  }
  return result;
}

/** Shape content for cards and accessibility text from the same selected fields. */
export function getRecommendationCardContent(model: RecommendationModel): RecommendationCardContent {
  const item = visibleRecommendation(model);
  const details: RecommendationCardContent["details"] = [];
  if (item.fandom) details.push({ label: "Fandom", value: item.fandom });
  if (item.pairing) details.push({ label: "Relationship", value: item.pairing });
  if (item.source) details.push({ label: "Source", value: item.source });
  if (item.status) {
    details.push({ label: "Status", value: STATUS_OPTIONS.find((option) => option.value === item.status)!.label });
  }
  if (item.rating) details.push({ label: "Rating", value: item.rating });
  if (item.visibility.warnings && item.warningMode === "unspecified") details.push({ label: "Warnings", value: "No warning information entered" });
  else if (item.warningMode === "none") details.push({ label: "Warnings", value: "No warnings apply" });
  else if (item.warningMode === "creator-chose-not-to-use") details.push({ label: "Warnings", value: "Creator chose not to use warnings" });
  else if (item.warningMode === "unknown") details.push({ label: "Warnings", value: "Warning status unknown" });
  else if (item.warnings.length) details.push({ label: "Warnings", value: item.warnings.join(", ") });
  if (item.words !== undefined) details.push({ label: "Length", value: `${formatNumber(item.words, 0)} words` });
  if (item.chapters !== undefined) details.push({ label: "Chapters", value: formatNumber(item.chapters, 0) });
  if (item.estimates) {
    details.push({ label: "Estimated reading time", value: `${item.estimates.readingTime} at ${item.estimates.wpm} WPM` });
    details.push({ label: "Estimated pages", value: `${item.estimates.pages} (250–300 words/page)` });
    details.push({ label: "Reference novels", value: `${item.estimates.referenceNovels} (80,000 words each)` });
  }
  if (item.personalRating) details.push({ label: "My rating", value: item.personalRating });
  return {
    title: item.title,
    author: item.author,
    review: item.review,
    details,
    badges: item.tags,
    sourceUrl: item.url,
  };
}

function escapeMarkdown(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\`*_{}\[\]()#+.!|~-])/g, "\\$1");
}

function markdownLinkDestination(value: string): string {
  return `<${value.replace(/&(?=(?:#[xX]?[\da-f]+|[a-z][\da-z]+);)/gi, "&amp;")}>`;
}

/** Produce plain text or Markdown from exactly the visible fields. */
export function buildRecommendationText(
  source: RecommendationModel,
  style: "plain" | "markdown",
  canonicalUrl = RECOMMENDATION_CANONICAL_URL,
): string {
  const model = visibleRecommendation(source);
  const format = (value: string) => style === "markdown" ? escapeMarkdown(value) : value;
  const lines = [style === "markdown" ? `# ${format(model.title)}` : model.title];
  if (model.author) lines.push(`by ${format(model.author)}`);
  if (model.fandom) lines.push(`Fandom: ${format(model.fandom)}`);
  if (model.pairing) lines.push(`Relationship or pairing: ${format(model.pairing)}`);
  if (model.source) lines.push(`Source: ${format(model.source)}`);
  if (model.status) {
    lines.push(`Status: ${format(STATUS_OPTIONS.find((option) => option.value === model.status)!.label)}`);
  }
  if (model.rating) lines.push(`Rating: ${format(model.rating)}`);
  if (model.visibility.warnings && model.warningMode === "unspecified") lines.push("Warnings: No warning information entered");
  else if (model.warningMode === "none") lines.push("Warnings: No warnings apply");
  else if (model.warningMode === "creator-chose-not-to-use") lines.push("Warnings: Creator chose not to use warnings");
  else if (model.warningMode === "unknown") lines.push("Warnings: Unknown");
  else if (model.warningMode === "custom" || model.warnings.length) lines.push(`Warnings: ${model.warnings.map(format).join(", ")}`);
  if (model.words !== undefined) lines.push(`Length: ${formatNumber(model.words, 0)} words`);
  if (model.chapters !== undefined) lines.push(`Chapters: ${formatNumber(model.chapters, 0)}`);
  if (model.estimates) {
    lines.push(`Estimated reading time: ${model.estimates.readingTime} at ${model.estimates.wpm} WPM`);
    lines.push(`Estimated printed pages: ${model.estimates.pages} (250–300 words per page)`);
    lines.push(`Reference novels: ${model.estimates.referenceNovels} (80,000 words each)`);
  }
  if (model.tags.length) lines.push(`Tags: ${model.tags.map(format).join(", ")}`);
  if (model.personalRating) lines.push(`My rating: ${format(model.personalRating)}`);
  if (model.review) lines.push(style === "markdown" ? `\n**Why I recommend it**\n\n${format(model.review)}` : `\nWhy I recommend it:\n${model.review}`);
  if (model.url) lines.push(style === "markdown"
    ? `\n[Read the original](${markdownLinkDestination(model.url)})`
    : `\nRead the original: ${model.url}`);
  lines.push(`\nCreate your own recommendation card: ${canonicalUrl}`);
  return lines.join("\n");
}

import { getCanonicalPageUrl } from "./publicUrls";
import {
  calculateReading,
  DEFAULT_DAILY_MINUTES,
  DEFAULT_READING_WPM,
  formatNumber,
  MAX_CHAPTER_COUNT,
  MAX_WORD_COUNT,
  MAX_READING_WPM,
  MIN_READING_WPM,
  parseNumericInput,
} from "./readingCalculator";
import { splitRecapGraphemes } from "./recapText";

export interface RecapInputs {
  stories: string;
  words: string;
  fandoms: string;
  chapters: string;
  favoriteFandom: string;
  favoritePairing: string;
  favoriteTrope: string;
  longest: string;
  wpm: string;
  completedWordsOnly: boolean;
}

export type RecapPeriodKind = "annual" | "monthly" | "custom" | "all-time";

export interface RecapPeriodInput {
  kind: RecapPeriodKind;
  year: string;
  month: string;
  start: string;
  end: string;
}

export interface RecapStat {
  id: string;
  label: string;
  value: string;
}

export interface RecapModel {
  periodLabel: string;
  stats: RecapStat[];
  assumptions: string[];
}

export const RECAP_CANONICAL_URL = getCanonicalPageUrl("/tools/fanfiction-wrapped");
export const RECAP_FILENAME = "fanficbinder-reading-recap.png";
export const DEFAULT_RECAP_HEADING = "My Fanfiction Reading Recap";

export const EXAMPLE_RECAP_INPUTS: Readonly<RecapInputs> = Object.freeze({
  stories: "127",
  words: "8400000",
  fandoms: "18",
  chapters: "642",
  favoriteFandom: "Fantasy",
  favoritePairing: "",
  favoriteTrope: "Found family",
  longest: "240000",
  wpm: "250",
  completedWordsOnly: true,
});

const MAX_RECAP_COUNT = MAX_CHAPTER_COUNT;
const TEXT_LIMIT = 60;
const HEADING_LIMIT = 80;
const AVERAGE_DAYS_PER_YEAR = 365.2425;
const AVERAGE_DAYS_PER_MONTH = AVERAGE_DAYS_PER_YEAR / 12;
const DAY_MILLISECONDS = 86_400_000;
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;
const SHORT_MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

type NumericField = "stories" | "words" | "fandoms" | "chapters" | "longest" | "wpm";
type TextField = "favoriteFandom" | "favoritePairing" | "favoriteTrope";

interface DateParts {
  year: number;
  month: number;
  day: number;
  epoch: number;
}

interface ParsedPeriod {
  label: string;
  days: number | null;
  monthUnits: number | null;
}

function trimText(raw: string): string {
  return raw.trim();
}

function graphemeCount(value: string): number {
  return splitRecapGraphemes(value).length;
}

/** Validate single-line user text by grapheme length, preserving Unicode and emoji. */
export function validateRecapText(raw: string, label: string, maxGraphemes: number): string | null {
  if (!Number.isInteger(maxGraphemes) || maxGraphemes < 0) {
    throw new RangeError("Text length limit must be a non-negative whole number.");
  }
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(raw)) {
    return `${label} cannot contain control characters or line breaks.`;
  }
  const value = trimText(raw);
  if (!value) return `Enter ${label.toLowerCase()}.`;
  if (graphemeCount(value) > maxGraphemes) {
    return `${label} must be ${maxGraphemes} characters or fewer.`;
  }
  return null;
}

function parseYear(raw: string, errorKey: string, errors: Record<string, string>): number | null {
  const value = raw.trim();
  if (!/^\d{1,4}$/.test(value)) {
    errors[errorKey] = "Enter a year from 1 to 9999.";
    return null;
  }
  const year = Number(value);
  if (year < 1 || year > 9999) {
    errors[errorKey] = "Enter a year from 1 to 9999.";
    return null;
  }
  return year;
}

function utcEpoch(year: number, monthIndex: number, day: number): number {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, monthIndex, day);
  return date.getTime();
}

function parseDate(raw: string, field: "start" | "end", errors: Record<string, string>): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) {
    errors[field] = `Enter a valid ${field} date in YYYY-MM-DD format.`;
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) {
    errors[field] = `Enter a valid ${field} date.`;
    return null;
  }
  const epoch = utcEpoch(year, month - 1, day);
  const date = new Date(epoch);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    errors[field] = `Enter a valid ${field} date.`;
    return null;
  }
  return { year, month, day, epoch };
}

function formatYear(year: number): string {
  return String(year).padStart(4, "0");
}

function parsePeriod(input: RecapPeriodInput, errors: Record<string, string>): ParsedPeriod | null {
  if (input.kind === "all-time") return { label: "All time", days: null, monthUnits: null };

  if (input.kind === "annual") {
    const year = parseYear(input.year, "year", errors);
    if (year === null) return null;
    const days = (utcEpoch(year + 1, 0, 1) - utcEpoch(year, 0, 1)) / DAY_MILLISECONDS;
    return { label: `Year ${formatYear(year)}`, days, monthUnits: 12 };
  }

  if (input.kind === "monthly") {
    const year = parseYear(input.year, "year", errors);
    const rawMonth = input.month.trim();
    const month = /^\d{1,2}$/.test(rawMonth) ? Number(rawMonth) : Number.NaN;
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      errors.month = "Enter a month from 1 to 12.";
    }
    if (year === null || errors.month) return null;
    const days = (utcEpoch(year, month, 1) - utcEpoch(year, month - 1, 1)) / DAY_MILLISECONDS;
    return { label: `${MONTH_NAMES[month - 1]} ${formatYear(year)}`, days, monthUnits: 1 };
  }

  if (input.kind === "custom") {
    const start = parseDate(input.start, "start", errors);
    const end = parseDate(input.end, "end", errors);
    if (!start || !end) return null;
    if (end.epoch < start.epoch) {
      errors.end = "End date must fall on or after the start date.";
      return null;
    }
    const days = (end.epoch - start.epoch) / DAY_MILLISECONDS + 1;
    const label = `${SHORT_MONTH_NAMES[start.month - 1]} ${start.day}, ${formatYear(start.year)} – ${SHORT_MONTH_NAMES[end.month - 1]} ${end.day}, ${formatYear(end.year)}`;
    return { label, days, monthUnits: days / AVERAGE_DAYS_PER_MONTH };
  }

  errors.period = "Choose a valid recap period.";
  return null;
}

function readNumeric(
  raw: string,
  field: NumericField,
  label: string,
  max: number,
  errors: Record<string, string>,
): number | null {
  const parsed = parseNumericInput(raw, {
    label,
    min: field === "wpm" ? MIN_READING_WPM : 0,
    max,
    integer: field !== "wpm",
    optional: true,
    thousands: true,
  });
  if (parsed.error) errors[field] = parsed.error;
  return parsed.value;
}

function addStat(stats: RecapStat[], id: string, label: string, value: string): void {
  stats.push({ id, label, value });
}

function selectMilestone(
  stories: number | null,
  words: number | null,
  longest: number | null,
): string | null {
  if (words !== null && words >= 1_000_000) return "You read at least one million words.";
  if (stories !== null && stories >= 100) return "You finished at least 100 stories.";
  if (words !== null && words >= 80_000) return "You read at least one reference-length novel's worth of words.";
  if (longest !== null && longest > 0) return "You completed a story.";
  if (stories !== null && stories > 0) return "You finished at least one story.";
  return null;
}

function formatHours(minutes: number): string {
  return `${formatNumber(minutes / 60, 2)} hours`;
}

function formatWordCount(words: number, maxDecimals = 0): string {
  const formatted = formatNumber(words, maxDecimals);
  const displayedValue = Number(formatted.replace(/,/g, ""));
  return `${formatted} ${displayedValue === 1 ? "word" : "words"}`;
}

/** Validate aggregate inputs and derive only statistics supported by those inputs. */
export function buildRecap(
  inputs: RecapInputs,
  period: RecapPeriodInput,
): { model: RecapModel | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const parsedPeriod = parsePeriod(period, errors);

  const stories = readNumeric(inputs.stories, "stories", "Stories finished", MAX_RECAP_COUNT, errors);
  const words = readNumeric(inputs.words, "words", "Words read", MAX_WORD_COUNT, errors);
  const fandoms = readNumeric(inputs.fandoms, "fandoms", "Fandoms explored", MAX_RECAP_COUNT, errors);
  const chapters = readNumeric(inputs.chapters, "chapters", "Chapters read", MAX_RECAP_COUNT, errors);
  const longest = readNumeric(inputs.longest, "longest", "Longest story word count", MAX_WORD_COUNT, errors);
  const wpm = readNumeric(inputs.wpm, "wpm", "Reading speed", MAX_READING_WPM, errors);

  const textValues: Partial<Record<TextField, string>> = {};
  const textLabels: Record<TextField, string> = {
    favoriteFandom: "Favorite fandom",
    favoritePairing: "Favorite relationship or pairing",
    favoriteTrope: "Favorite trope",
  };
  for (const field of Object.keys(textLabels) as TextField[]) {
    const raw = inputs[field];
    if (!raw.trim()) continue;
    const error = validateRecapText(raw, textLabels[field], TEXT_LIMIT);
    if (error) errors[field] = error;
    else textValues[field] = raw.trim();
  }

  if (chapters !== null && words !== null && chapters > words) {
    errors.chapters = "Chapters read cannot exceed the total words read.";
  }
  if (inputs.completedWordsOnly && longest !== null && words !== null && longest > words) {
    errors.longest = "Longest completed story cannot exceed the total words read.";
  }
  if (stories === 0 && longest !== null && longest > 0) {
    errors.longest = "A positive longest story requires at least one story finished.";
  }
  if (stories !== null && stories > 0 && words === 0) {
    errors.words = "A positive finished-story count requires a positive word total.";
  }
  if (inputs.completedWordsOnly && stories === 0 && words !== null && words > 0) {
    errors.words = "Words cannot be positive when zero finished stories are included in the total.";
  }
  if (inputs.completedWordsOnly && stories !== null && stories > 0 && words !== null && words < stories) {
    errors.words = "The compatible word total must include at least one word per finished story.";
  }
  if (inputs.completedWordsOnly && stories !== null && stories > 0 && longest !== null && words !== null
    && words > stories * longest) {
    errors.longest = "The longest story cannot be shorter than the average length of all finished stories.";
  }

  const meaningful = stories !== null || words !== null || fandoms !== null || chapters !== null
    || longest !== null || Boolean(textValues.favoriteFandom || textValues.favoritePairing || textValues.favoriteTrope);
  if (!meaningful) {
    errors.form = "Enter at least one reading statistic. Reading speed alone is not a reading statistic.";
  }
  if (Object.keys(errors).length > 0 || !parsedPeriod) return { model: null, errors };

  const stats: RecapStat[] = [];
  const assumptions: string[] = [];
  if (stories !== null) addStat(stats, "stories", "Stories finished", formatNumber(stories, 0));
  if (words !== null) addStat(stats, "words", "Words read", formatNumber(words, 0));
  if (fandoms !== null) addStat(stats, "fandoms", "Fandoms explored", formatNumber(fandoms, 0));
  if (chapters !== null) addStat(stats, "chapters", "Chapters read", formatNumber(chapters, 0));
  if (textValues.favoriteFandom) addStat(stats, "favoriteFandom", "Favorite fandom", textValues.favoriteFandom);
  if (textValues.favoritePairing) addStat(stats, "favoritePairing", "Favorite relationship or pairing", textValues.favoritePairing);
  if (textValues.favoriteTrope) addStat(stats, "favoriteTrope", "Favorite trope", textValues.favoriteTrope);
  if (longest !== null) addStat(stats, "longest", "Longest completed story", formatWordCount(longest));

  if (words !== null) {
    const readingWpm = wpm ?? DEFAULT_READING_WPM;
    const reading = calculateReading({ words, readingWpm, dailyMinutes: DEFAULT_DAILY_MINUTES });
    addStat(stats, "novels", "Reference novels · 80k words", formatNumber(reading.novelEquivalents));
    addStat(stats, "readingTime", `Est. reading time · ${formatNumber(readingWpm, 6)} WPM`, formatHours(reading.readingMinutes));
    addStat(stats, "pages", "Est. pages · 250–300 words/page", `${formatNumber(reading.pagesMin, 0)}–${formatNumber(reading.pagesMax, 0)} pages`);
    assumptions.push("80,000 words is an illustrative reference novel length, not a universal novel length.");
    assumptions.push(`Reading time is estimated at ${formatNumber(readingWpm, 6)} words per minute; it is not measured time.`);
    assumptions.push("Printed pages are estimated at 250–300 words per page.");

    if (inputs.completedWordsOnly && stories !== null && stories > 0) {
      addStat(stats, "avgStory", "Average words per finished story", formatWordCount(words / stories));
      assumptions.push("Average story length uses only the word total you confirmed covers finished stories.");
    }

    if (parsedPeriod.days !== null) {
      addStat(stats, "wordsPerDay", "Average words per day", formatWordCount(words / parsedPeriod.days, 2));
      addStat(stats, "wordsPerWeek", "Average words per week", formatWordCount(words / parsedPeriod.days * 7, 2));
      assumptions.push(`Daily and weekly word figures average the total across all ${parsedPeriod.days} calendar days in the selected period; they do not imply you read every day.`);
    }
  }

  if (stories !== null && parsedPeriod.monthUnits !== null) {
    addStat(stats, "storiesPerMonth", "Average finished stories per month", formatNumber(stories / parsedPeriod.monthUnits));
    if (period.kind === "custom") {
      assumptions.push(`The custom period covers ${parsedPeriod.days} calendar days. Its monthly story average uses 365.2425 ÷ 12 days as an average calendar month.`);
    } else if (period.kind === "annual") {
      assumptions.push("Average finished stories per month divides the story total across all 12 calendar months in the selected year.");
    } else {
      assumptions.push("Average finished stories per month uses the selected calendar month.");
    }
  }

  const milestone = selectMilestone(stories, words, longest);
  if (milestone) addStat(stats, "milestone", "Milestone", milestone);

  return { model: { periodLabel: parsedPeriod.label, stats, assumptions }, errors: {} };
}

/** Return selected statistics in model order and reject unknown, duplicate, or oversized selections. */
export function selectRecapStats(model: RecapModel, selectedIds: string[]): RecapStat[] {
  if (!Array.isArray(selectedIds) || selectedIds.length < 1 || selectedIds.length > 8) {
    throw new RangeError("Choose between 1 and 8 recap statistics.");
  }
  if (new Set(selectedIds).size !== selectedIds.length) {
    throw new RangeError("A recap statistic can only be selected once.");
  }
  const knownIds = new Set(model.stats.map((stat) => stat.id));
  if (selectedIds.some((id) => !knownIds.has(id))) {
    throw new RangeError("One or more selected recap statistics are unavailable.");
  }
  const selected = new Set(selectedIds);
  return model.stats.filter((stat) => selected.has(stat.id));
}

/** Build reviewable plain text from only the selected statistics. */
export function buildRecapText(recap: {
  heading: string;
  periodLabel: string;
  stats: RecapStat[];
}): string {
  const headingError = validateRecapText(recap.heading, "Heading", HEADING_LIMIT);
  if (headingError) throw new RangeError(headingError);
  const periodError = validateRecapText(recap.periodLabel, "Period", TEXT_LIMIT);
  if (periodError) throw new RangeError(periodError);
  if (recap.stats.length < 1 || recap.stats.length > 8) {
    throw new RangeError("Choose between 1 and 8 recap statistics.");
  }
  for (const stat of recap.stats) {
    const labelError = validateRecapText(stat.label, "Statistic label", TEXT_LIMIT);
    const valueError = validateRecapText(stat.value, "Statistic value", 100);
    if (labelError || valueError) throw new RangeError(labelError ?? valueError ?? "Invalid recap text.");
  }
  return [
    recap.heading.trim(),
    recap.periodLabel.trim(),
    "",
    ...recap.stats.map((stat) => `${stat.label}: ${stat.value}`),
    "",
    "Create your own:",
    RECAP_CANONICAL_URL,
  ].join("\n");
}

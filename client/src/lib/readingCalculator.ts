import { getCanonicalPageUrl } from "./publicUrls";
/** Shared local-only math for the reading calculator and binder estimate. */
export const DEFAULT_READING_WPM = 250;
export const DEFAULT_DAILY_MINUTES = 30;
export const DEFAULT_NARRATION_WPM = 150;
export const DEFAULT_PLAYBACK_SPEED = 1;
export const MAX_WORD_COUNT = 1_000_000_000;
export const MAX_CHAPTER_COUNT = 1_000_000;
export const MIN_READING_WPM = 1;
export const MAX_READING_WPM = 2_000;
export const MAX_DAILY_MINUTES = 1_440;
export const MIN_NARRATION_WPM = 1;
export const MAX_NARRATION_WPM = 2_000;
export const MIN_PLAYBACK_SPEED = 0.25;
export const MAX_PLAYBACK_SPEED = 4;
export const MAX_DEADLINE_DAYS = 36_500;
export const READING_CALCULATOR_URL = getCanonicalPageUrl("/tools/reading-calculator");

export interface NumericInputOptions {
  label: string;
  min: number;
  max: number;
  integer?: boolean;
  optional?: boolean;
  thousands?: boolean;
}

export interface NumericInputResult {
  value: number | null;
  error: string | null;
}

export interface ReadingInput {
  words: number;
  readingWpm: number;
  dailyMinutes: number;
  chapters?: number | null;
}

export interface ReadingEstimate extends ReadingInput {
  chapters: number | null;
  readingMinutes: number;
  pagesMin: number;
  pagesMax: number;
  novelEquivalents: number;
  readingDays: number;
  wordsPerChapter: number | null;
  minutesPerChapter: number | null;
}

export interface ProgressInput {
  mode: "words" | "percent";
  value: number;
}

export interface ProgressEstimate extends ProgressInput {
  remainingWords: number;
  remainingMinutes: number;
  remainingDays: number;
}

export interface DeadlineInput {
  remainingWords: number;
  readingWpm: number;
  days: number;
  chapters?: number | null;
  totalWords?: number;
}

export interface DeadlineEstimate extends Omit<DeadlineInput, "chapters" | "totalWords"> {
  chapters: number | null;
  totalWords: number | null;
  wordsPerDay: number;
  minutesPerDay: number;
  chaptersPerDay: number | null;
}

export interface ReadingSummaryOptions {
  includePages?: boolean;
  includeNovelEquivalents?: boolean;
  includeSchedule?: boolean;
  includeChapterAverages?: boolean;
  includeProgress?: boolean;
  includeDeadline?: boolean;
  includeListening?: boolean;
  progress?: ProgressEstimate | null;
  deadline?: DeadlineEstimate | null;
  listeningMinutes?: number | null;
}

function assertRange(label: string, value: number, min: number, max: number, integer = false): void {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new RangeError(`${label} must be ${integer ? "a whole number" : "a number"} from ${min} to ${max}.`);
  }
}

function assertWords(words: number, label = "Word count"): void {
  assertRange(label, words, 0, MAX_WORD_COUNT, true);
}

function assertReadingWpm(readingWpm: number): void {
  assertRange("Reading speed", readingWpm, MIN_READING_WPM, MAX_READING_WPM);
}

function assertDailyMinutes(dailyMinutes: number): void {
  assertRange("Daily reading time", dailyMinutes, 1, MAX_DAILY_MINUTES);
}

function assertChapters(chapters: number): void {
  assertRange("Chapter count", chapters, 1, MAX_CHAPTER_COUNT, true);
}

function parseGroupedDigits(value: string, allowThousands: boolean): string | null {
  if (/^\d+$/.test(value)) return value;
  if (!allowThousands) return null;
  if (/^\d{1,3}(?:,\d{3})+$/.test(value)) return value.replace(/,/g, "");
  if (/^\d{1,3}(?: \d{3})+$/.test(value)) return value.replace(/ /g, "");
  return null;
}

/** Parse a form value without silently turning malformed input into zero. */
export function parseNumericInput(raw: string, options: NumericInputOptions): NumericInputResult {
  const { label, min, max, integer = false, optional = false, thousands = false } = options;
  const trimmed = raw.trim();
  if (!trimmed) {
    return optional
      ? { value: null, error: null }
      : { value: null, error: `Enter ${label.toLowerCase()}.` };
  }

  const sign = trimmed.startsWith("-") ? "-" : trimmed.startsWith("+") ? "+" : "";
  const unsigned = sign ? trimmed.slice(1) : trimmed;
  const pieces = unsigned.split(".");
  if (pieces.length > 2 || (integer && pieces.length > 1)) {
    return { value: null, error: `${label} must be a whole number.` };
  }
  const whole = parseGroupedDigits(pieces[0], thousands);
  const fraction = pieces[1];
  if (whole === null || (fraction !== undefined && !/^\d+$/.test(fraction))) {
    return { value: null, error: `Enter a valid ${label.toLowerCase()}.` };
  }

  const value = Number(`${sign}${whole}${fraction === undefined ? "" : `.${fraction}`}`);
  if (!Number.isFinite(value)) {
    return { value: null, error: `${label} must be a finite number.` };
  }
  if (integer && !Number.isInteger(value)) {
    return { value: null, error: `${label} must be a whole number.` };
  }
  if (value < min) return { value: null, error: `${label} must be at least ${formatNumber(min)}.` };
  if (value > max) return { value: null, error: `${label} must be no more than ${formatNumber(max)}.` };
  return { value, error: null };
}

export function calculateReading(input: ReadingInput): ReadingEstimate {
  const { words, readingWpm, dailyMinutes } = input;
  assertWords(words);
  assertReadingWpm(readingWpm);
  assertDailyMinutes(dailyMinutes);
  const chapters = input.chapters ?? null;
  if (chapters !== null) assertChapters(chapters);
  if (chapters !== null && words > 0 && chapters > words) {
    throw new RangeError("Chapter count cannot exceed the word count.");
  }

  const readingMinutes = words / readingWpm;
  return {
    words,
    readingWpm,
    dailyMinutes,
    chapters,
    readingMinutes,
    pagesMin: Math.ceil(words / 300),
    pagesMax: Math.ceil(words / 250),
    novelEquivalents: words / 80_000,
    readingDays: readingMinutes === 0 ? 0 : Math.ceil(readingMinutes / dailyMinutes),
    wordsPerChapter: chapters === null ? null : words / chapters,
    minutesPerChapter: chapters === null ? null : readingMinutes / chapters,
  };
}

export function calculateProgress(
  words: number,
  readingWpm: number,
  dailyMinutes: number,
  progress: ProgressInput,
): ProgressEstimate {
  assertWords(words);
  assertReadingWpm(readingWpm);
  assertDailyMinutes(dailyMinutes);
  if (!progress || (progress.mode !== "words" && progress.mode !== "percent")) {
    throw new RangeError("Progress mode must be words or percent.");
  }
  const { mode, value } = progress;
  let remainingWords: number;
  if (mode === "words") {
    assertRange("Words read", value, 0, words, true);
    remainingWords = words - value;
  } else {
    assertRange("Percent complete", value, 0, 100);
    remainingWords = words * (100 - value) / 100;
  }
  const remainingMinutes = remainingWords / readingWpm;
  return {
    mode,
    value,
    remainingWords,
    remainingMinutes,
    remainingDays: remainingMinutes === 0 ? 0 : Math.ceil(remainingMinutes / dailyMinutes),
  };
}

export function calculateDeadline(input: DeadlineInput): DeadlineEstimate {
  const { remainingWords, readingWpm, days } = input;
  assertRange("Remaining word count", remainingWords, 0, MAX_WORD_COUNT);
  assertReadingWpm(readingWpm);
  assertRange("Days available", days, 1, MAX_DEADLINE_DAYS, true);
  const chapters = input.chapters ?? null;
  const totalWords = input.totalWords ?? null;
  if (chapters !== null) assertChapters(chapters);
  if (totalWords !== null) assertWords(totalWords, "Total word count");
  if (chapters !== null && totalWords === null) {
    throw new RangeError("Total word count is required to estimate chapters per day.");
  }
  if (totalWords !== null && remainingWords > totalWords) {
    throw new RangeError("Remaining word count cannot exceed the total word count.");
  }
  if (chapters !== null && totalWords !== null && chapters > totalWords && totalWords > 0) {
    throw new RangeError("Chapter count cannot exceed the total word count.");
  }

  return {
    remainingWords,
    readingWpm,
    days,
    chapters,
    totalWords,
    wordsPerDay: remainingWords / days,
    minutesPerDay: remainingWords / readingWpm / days,
    chaptersPerDay: chapters === null || totalWords === null || totalWords === 0
      ? null
      : (chapters * remainingWords / totalWords) / days,
  };
}

export function calculateListening(words: number, narrationWpm: number, playbackSpeed: number): number {
  assertWords(words);
  assertRange("Narration speed", narrationWpm, MIN_NARRATION_WPM, MAX_NARRATION_WPM);
  assertRange("Playback speed", playbackSpeed, MIN_PLAYBACK_SPEED, MAX_PLAYBACK_SPEED);
  return words / (narrationWpm * playbackSpeed);
}

export function sumStoryWords(storyWords: readonly number[]): number {
  if (!Array.isArray(storyWords)) throw new RangeError("Story word counts must be a list.");
  let total = 0;
  for (const words of storyWords) {
    assertWords(words, "Story word count");
    total += words;
    if (total > MAX_WORD_COUNT) throw new RangeError(`Combined word count cannot exceed ${formatNumber(MAX_WORD_COUNT)}.`);
  }
  return total;
}

/** Format positive durations to the nearest minute, showing seconds below one minute. */
export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) throw new RangeError("Duration must be a finite, non-negative number of minutes.");
  if (minutes === 0) return "0 minutes";
  const totalSeconds = minutes * 60;
  if (!Number.isFinite(totalSeconds)) throw new RangeError("Duration is too large to format.");
  if (totalSeconds < 60) {
    if (totalSeconds < 1) return "under 1 second";
    const seconds = Math.ceil(totalSeconds);
    return `about ${seconds} ${seconds === 1 ? "second" : "seconds"}`;
  }

  const totalMinutes = Math.max(1, Math.round(minutes));
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const remainder = totalMinutes % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  if (hours) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (remainder) parts.push(`${remainder} ${remainder === 1 ? "minute" : "minutes"}`);
  return parts.length === 1 ? `about ${parts[0]}` : `about ${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

export function formatNumber(value: number, maxDecimals = 2): string {
  if (!Number.isFinite(value)) throw new RangeError("Only finite numbers can be formatted.");
  assertRange("Maximum decimal places", maxDecimals, 0, 6, true);
  const formatted = new Intl.NumberFormat("en-US", { maximumFractionDigits: maxDecimals }).format(value);
  if (value !== 0 && Number(formatted.replace(/,/g, "")) === 0) {
    const threshold = maxDecimals === 0 ? "1" : `0.${"0".repeat(maxDecimals - 1)}1`;
    return value < 0 ? `-<${threshold}` : `<${threshold}`;
  }
  return formatted;
}

export function buildReadingSummary(
  reading: ReadingEstimate,
  options: ReadingSummaryOptions = {},
): string {
  const {
    includePages = true,
    includeNovelEquivalents = true,
    includeSchedule = true,
    includeChapterAverages = true,
    includeProgress = true,
    includeDeadline = true,
    includeListening = true,
    progress,
    deadline,
    listeningMinutes,
  } = options;
  const lines = [
    `Reading estimate for ${formatNumber(reading.words, 0)} words:`,
    `Estimated reading time: ${formatDuration(reading.readingMinutes)} at ${formatNumber(reading.readingWpm)} words per minute`,
  ];
  if (includePages) lines.push(`Estimated printed pages: ${formatNumber(reading.pagesMin, 0)}–${formatNumber(reading.pagesMax, 0)} (using 250–300 words per page)`);
  if (includeNovelEquivalents) lines.push(`Equivalent length: about ${formatNumber(reading.novelEquivalents)} reference-length novels (80,000 words each)`);
  if (includeSchedule) {
    lines.push(`Reading schedule: ${reading.readingDays} ${reading.readingDays === 1 ? "day" : "days"} at ${formatDuration(reading.dailyMinutes)} per day`);
  }
  if (includeChapterAverages && reading.chapters !== null) {
    lines.push(`Average chapter length: ${formatNumber(reading.wordsPerChapter ?? 0, 0)} words`);
    lines.push(`Average chapter reading time: ${formatDuration(reading.minutesPerChapter ?? 0)}`);
  }
  if (includeProgress && progress) {
    lines.push(`Reading progress: ${formatNumber(progress.remainingWords)} words remain. Estimated time: ${formatDuration(progress.remainingMinutes)}; at your daily pace, about ${progress.remainingDays} ${progress.remainingDays === 1 ? "day" : "days"}.`);
  }
  if (includeDeadline && deadline) {
    const plan = `To finish in ${deadline.days} ${deadline.days === 1 ? "day" : "days"}, aim for about ${formatNumber(deadline.wordsPerDay, 0)} words and ${formatDuration(deadline.minutesPerDay)} per day`;
    lines.push(deadline.chaptersPerDay === null
      ? `${plan} on average`
      : `${plan}, or about ${formatNumber(deadline.chaptersPerDay)} chapters per day on average`);
  }
  if (includeListening && listeningMinutes !== undefined && listeningMinutes !== null) {
    if (!Number.isFinite(listeningMinutes) || listeningMinutes < 0) {
      throw new RangeError("Listening duration must be a finite, non-negative number of minutes.");
    }
    lines.push(`Estimated listening time: ${formatDuration(listeningMinutes)}`);
  }
  lines.push("Calculate your own:", READING_CALCULATOR_URL);
  return lines.join("\n");
}

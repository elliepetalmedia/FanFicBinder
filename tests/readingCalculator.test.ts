import assert from "node:assert/strict";
import {
  buildReadingSummary,
  calculateDeadline,
  calculateListening,
  calculateProgress,
  calculateReading,
  DEFAULT_DAILY_MINUTES,
  DEFAULT_NARRATION_WPM,
  DEFAULT_READING_WPM,
  DEFAULT_PLAYBACK_SPEED,
  formatDuration,
  formatNumber,
  MAX_CHAPTER_COUNT,
  MAX_DEADLINE_DAYS,
  MAX_WORD_COUNT,
  parseNumericInput,
  READING_CALCULATOR_URL,
  sumStoryWords,
} from "../client/src/lib/readingCalculator";

function expectRangeError(callback: () => unknown, pattern?: RegExp) {
  assert.throws(callback, pattern ? { name: "RangeError", message: pattern } : { name: "RangeError" });
}

export function runReadingCalculatorTests() {
  assert.equal(DEFAULT_READING_WPM, 250);
  assert.equal(DEFAULT_DAILY_MINUTES, 30);
  assert.equal(DEFAULT_NARRATION_WPM, 150);
  assert.equal(DEFAULT_PLAYBACK_SPEED, 1);

  const caseOne = calculateReading({ words: 120_000, readingWpm: 250, dailyMinutes: 30, chapters: 24 });
  assert.equal(caseOne.readingMinutes, 480);
  assert.equal(formatDuration(caseOne.readingMinutes), "about 8 hours");
  assert.equal(caseOne.pagesMin, 400);
  assert.equal(caseOne.pagesMax, 480);
  assert.equal(caseOne.novelEquivalents, 1.5);
  assert.equal(caseOne.readingDays, 16);
  assert.equal(caseOne.wordsPerChapter, 5_000);
  assert.equal(caseOne.minutesPerChapter, 20);

  const caseTwo = calculateReading({ words: 100_000, readingWpm: 250, dailyMinutes: 30 });
  assert.equal(caseTwo.readingMinutes, 400);
  assert.equal(formatDuration(caseTwo.readingMinutes), "about 6 hours and 40 minutes");
  assert.equal(caseTwo.pagesMin, 334);
  assert.equal(caseTwo.pagesMax, 400);
  assert.equal(caseTwo.chapters, null);
  assert.equal(caseTwo.wordsPerChapter, null);
  assert.equal(caseTwo.minutesPerChapter, null);

  const progress = calculateProgress(120_000, 250, 30, { mode: "percent", value: 50 });
  assert.equal(progress.remainingWords, 60_000);
  assert.equal(progress.remainingMinutes, 240);
  assert.equal(progress.remainingDays, 8);
  assert.equal(calculateProgress(100, 250, 30, { mode: "percent", value: 99.5 }).remainingWords, 0.5);
  assert.equal(calculateProgress(120_000, 250, 30, { mode: "words", value: 0 }).remainingWords, 120_000);
  assert.equal(calculateProgress(120_000, 250, 30, { mode: "words", value: 120_000 }).remainingWords, 0);
  assert.equal(calculateProgress(120_000, 250, 30, { mode: "percent", value: 100 }).remainingDays, 0);
  assert.equal(calculateProgress(120_000, 250, 30, { mode: "percent", value: 0 }).remainingWords, 120_000);
  assert.equal(calculateProgress(0, 250, 30, { mode: "percent", value: 100 }).remainingMinutes, 0);
  const fractionalProgress = calculateProgress(100, 250, 30, { mode: "percent", value: 99.5 });
  assert.equal(calculateDeadline({ remainingWords: fractionalProgress.remainingWords, readingWpm: 250, days: 1 }).wordsPerDay, 0.5);
  assert.equal(calculateDeadline({ remainingWords: fractionalProgress.remainingWords, readingWpm: 250, days: 1 }).minutesPerDay, 0.002);

  const deadline = calculateDeadline({ remainingWords: 120_000, readingWpm: 250, days: 10 });
  assert.equal(deadline.wordsPerDay, 12_000);
  assert.equal(deadline.minutesPerDay, 48);
  assert.equal(deadline.chaptersPerDay, null);
  const chapterDeadline = calculateDeadline({ remainingWords: 60_000, readingWpm: 250, days: 10, chapters: 24, totalWords: 120_000 });
  assert.equal(chapterDeadline.chaptersPerDay, 1.2);
  assert.equal(calculateDeadline({ remainingWords: 0, readingWpm: 250, days: 10 }).minutesPerDay, 0);

  assert.equal(calculateListening(90_000, 150, 1), 600);
  assert.equal(calculateListening(90_000, 150, 1.5), 400);
  assert.equal(calculateListening(1, 2_000, 4), 1 / 8_000);
  assert.equal(calculateListening(100, 1, 0.25), 400);
  assert.equal(calculateReading({ words: 1_000, readingWpm: 250.5, dailyMinutes: 1.5 }).readingDays, Math.ceil((1_000 / 250.5) / 1.5));
  assert.equal(calculateReading({ words: 0, readingWpm: 250, dailyMinutes: 30 }).readingDays, 0);
  assert.equal(sumStoryWords([20_000, 30_000, 50_000]), 100_000);
  const combinedEstimate = calculateReading({ words: sumStoryWords([20_000, 30_000, 50_000]), readingWpm: 250, dailyMinutes: 30 });
  assert.equal(combinedEstimate.readingMinutes, caseTwo.readingMinutes);
  assert.equal(combinedEstimate.pagesMin, caseTwo.pagesMin);
  assert.equal(combinedEstimate.pagesMax, caseTwo.pagesMax);
  assert.equal(combinedEstimate.novelEquivalents, caseTwo.novelEquivalents);
  assert.equal(combinedEstimate.readingDays, caseTwo.readingDays);

  const short = calculateReading({ words: 1, readingWpm: 2_000, dailyMinutes: 1 });
  assert.equal(short.readingMinutes, 1 / 2_000);
  assert.equal(formatDuration(short.readingMinutes), "under 1 second");
  assert.equal(formatDuration(0.5), "about 30 seconds");
  assert.equal(formatDuration(0.0001), "under 1 second");
  assert.equal(formatDuration(0), "0 minutes");
  assert.equal(formatDuration(1 / 60), "about 1 second");

  const long = calculateReading({ words: 25_000_000, readingWpm: 2_000, dailyMinutes: 1_440, chapters: 50_000 });
  assert.equal(long.readingMinutes, 12_500);
  assert.equal(long.readingDays, 9);
  assert.equal(long.pagesMin, Math.ceil(25_000_000 / 300));
  assert.equal(calculateReading({ words: MAX_WORD_COUNT, readingWpm: 1, dailyMinutes: 1 }).readingMinutes, MAX_WORD_COUNT);
  assert.equal(sumStoryWords([]), 0);
  assert.equal(sumStoryWords([MAX_WORD_COUNT]), MAX_WORD_COUNT);

  const parsedComma = parseNumericInput("120,000", { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true, thousands: true });
  assert.deepEqual(parsedComma, { value: 120_000, error: null });
  assert.equal(parseNumericInput("1 000 000", { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true, thousands: true }).value, 1_000_000);
  assert.equal(parseNumericInput("1,250.5", { label: "Speed", min: 1, max: 2_000, thousands: true }).value, 1_250.5);
  assert.equal(parseNumericInput("  ", { label: "Chapters", min: 1, max: MAX_CHAPTER_COUNT, integer: true, optional: true }).value, null);
  assert.ok(parseNumericInput("", { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true }).error);
  assert.ok(parseNumericInput("12,00", { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true, thousands: true }).error);
  assert.ok(parseNumericInput("1 00 000", { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true, thousands: true }).error);
  assert.ok(parseNumericInput("1,2,3", { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true, thousands: true }).error);
  assert.ok(parseNumericInput("12.5", { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true }).error);
  assert.ok(parseNumericInput("1e3", { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true }).error);
  assert.ok(parseNumericInput("Infinity", { label: "Speed", min: 1, max: 2_000 }).error);
  assert.ok(parseNumericInput("-1", { label: "Word count", min: 0, max: MAX_WORD_COUNT }).error);
  assert.ok(parseNumericInput("1000000001", { label: "Word count", min: 0, max: MAX_WORD_COUNT }).error);
  for (const raw of ["NaN", "12abc", "1_000", "1,00", "9007199254740992"]) {
    assert.ok(parseNumericInput(raw, { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true, thousands: true }).error);
  }
  assert.equal(formatNumber(1_234_567), "1,234,567");
  assert.equal(formatNumber(1.236), "1.24");
  assert.equal(formatNumber(1 / 80_000, 4), "<0.0001");
  assert.equal(formatNumber(0.0125, 2), "0.01");

  for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_WORD_COUNT + 1, Number.MAX_SAFE_INTEGER + 1]) {
    expectRangeError(() => calculateReading({ words: value, readingWpm: 250, dailyMinutes: 30 }));
  }
  expectRangeError(() => calculateReading({ words: 100, readingWpm: 0, dailyMinutes: 30 }));
  expectRangeError(() => calculateReading({ words: 100, readingWpm: Number.NaN, dailyMinutes: 30 }));
  expectRangeError(() => calculateReading({ words: 100, readingWpm: 2_001, dailyMinutes: 30 }));
  expectRangeError(() => calculateReading({ words: 100, readingWpm: 250, dailyMinutes: 0 }));
  expectRangeError(() => calculateReading({ words: 100, readingWpm: 250, dailyMinutes: Number.POSITIVE_INFINITY }));
  expectRangeError(() => calculateReading({ words: 100, readingWpm: 250, dailyMinutes: 1_441 }));
  expectRangeError(() => calculateReading({ words: 100, readingWpm: 250, dailyMinutes: 30, chapters: 0 }));
  expectRangeError(() => calculateReading({ words: 100, readingWpm: 250, dailyMinutes: 30, chapters: 1.5 }));
  expectRangeError(() => calculateReading({ words: 100, readingWpm: 250, dailyMinutes: 30, chapters: 101 }), /cannot exceed/);
  expectRangeError(() => calculateProgress(100, 250, 30, { mode: "words", value: 101 }));
  expectRangeError(() => calculateProgress(100, 250, 30, { mode: "words", value: 1.5 }));
  expectRangeError(() => calculateProgress(100, 250, 30, { mode: "percent", value: 100.1 }));
  expectRangeError(() => calculateProgress(100, 250, 30, { mode: "percent", value: Number.NaN }));
  expectRangeError(() => calculateDeadline({ remainingWords: 100, readingWpm: 250, days: 0 }));
  for (const days of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    expectRangeError(() => calculateDeadline({ remainingWords: 100, readingWpm: 250, days }));
  }
  expectRangeError(() => calculateDeadline({ remainingWords: 100, readingWpm: 250, days: 1.5 }));
  expectRangeError(() => calculateDeadline({ remainingWords: 100, readingWpm: 250, days: MAX_DEADLINE_DAYS + 1 }));
  expectRangeError(() => calculateDeadline({ remainingWords: 100, readingWpm: 250, days: 1, chapters: 2 }), /Total word count/);
  expectRangeError(() => calculateDeadline({ remainingWords: 101, readingWpm: 250, days: 1, chapters: 2, totalWords: 100 }));
  expectRangeError(() => calculateListening(100, 0, 1));
  expectRangeError(() => calculateListening(100, 2_001, 1));
  expectRangeError(() => calculateListening(100, 150, 0.24));
  expectRangeError(() => calculateListening(100, Number.NaN, 1));
  expectRangeError(() => calculateListening(100, 150, 0));
  expectRangeError(() => calculateListening(100, 150, Number.POSITIVE_INFINITY));
  expectRangeError(() => calculateListening(100, 150, 4.1));
  expectRangeError(() => sumStoryWords([MAX_WORD_COUNT, 1]), /Combined word count/);
  expectRangeError(() => sumStoryWords([100, -1]));
  expectRangeError(() => formatDuration(Number.POSITIVE_INFINITY));
  expectRangeError(() => formatDuration(-1));
  expectRangeError(() => formatNumber(Number.NaN));
  expectRangeError(() => formatNumber(1, 1.5));

  const summary = buildReadingSummary(caseOne, {
    progress,
    deadline,
    listeningMinutes: calculateListening(caseOne.words, 150, 1.5),
  });
  assert.match(summary, /120,000 words/);
  assert.match(summary, /about 8 hours/);
  assert.match(summary, /400–480/);
  assert.match(summary, /1.5 reference-length novels/);
  assert.match(summary, /5,000 words/);
  assert.match(summary, /20 minutes/);
  assert.match(summary, /60,000 words remain/);
  assert.match(summary, /12,000 words/);
  assert.match(summary, /48 minutes per day/);
  assert.match(summary, /about 8 hours and 53 minutes/);
  assert.ok(summary.endsWith(READING_CALCULATOR_URL));
  assert.doesNotMatch(summary, /example\.com|chapter=|author|title/i);
  const minimalSummary = buildReadingSummary(caseTwo, {
    includePages: false,
    includeNovelEquivalents: false,
    includeSchedule: false,
  });
  assert.doesNotMatch(minimalSummary, /printed pages|reference-length novels|Reading schedule/);

  return "Reading calculator tests passed.";
}

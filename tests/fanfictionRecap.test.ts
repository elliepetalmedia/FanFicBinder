import assert from "node:assert/strict";
import {
  buildRecap,
  buildRecapText,
  DEFAULT_RECAP_HEADING,
  EXAMPLE_RECAP_INPUTS,
  RECAP_CANONICAL_URL,
  RECAP_FILENAME,
  RecapInputs,
  RecapPeriodInput,
  selectRecapStats,
  validateRecapText,
} from "../client/src/lib/fanfictionRecap";
import { splitRecapGraphemes } from "../client/src/lib/recapText";

function inputs(overrides: Partial<RecapInputs> = {}): RecapInputs {
  return {
    stories: "",
    words: "",
    fandoms: "",
    chapters: "",
    favoriteFandom: "",
    favoritePairing: "",
    favoriteTrope: "",
    longest: "",
    wpm: "",
    completedWordsOnly: false,
    ...overrides,
  };
}

function period(overrides: Partial<RecapPeriodInput> = {}): RecapPeriodInput {
  return {
    kind: "annual",
    year: "2024",
    month: "",
    start: "",
    end: "",
    ...overrides,
  };
}

function stat(model: NonNullable<ReturnType<typeof buildRecap>["model"]>, id: string) {
  const result = model.stats.find((entry) => entry.id === id);
  assert.ok(result, `Expected recap statistic ${id}.`);
  return result;
}

export function runFanfictionRecapTests(): string {
  const annualRecap = buildRecap(inputs({
    stories: "127",
    words: "8,400,000",
    fandoms: "18",
    chapters: "642",
    wpm: "250",
  }), period());
  assert.equal(annualRecap.errors.form, undefined);
  assert.ok(annualRecap.model);
  assert.equal(stat(annualRecap.model, "novels").value, "105");
  assert.equal(stat(annualRecap.model, "readingTime").value, "560 hours");
  assert.equal(stat(annualRecap.model, "pages").value, "28,000–33,600 pages");
  assert.equal(stat(annualRecap.model, "stories").value, "127");
  assert.ok(annualRecap.model.assumptions.some((item) => item.includes("80,000 words")));
  assert.ok(stat(annualRecap.model, "readingTime").label.includes("250 WPM"));
  assert.ok(stat(annualRecap.model, "pages").label.includes("250–300 words/page"));

  const pagesRecap = buildRecap(inputs({ words: "120000" }), period({ kind: "all-time" }));
  assert.ok(pagesRecap.model);
  assert.equal(stat(pagesRecap.model, "pages").value, "400–480 pages");
  assert.equal(pagesRecap.model.stats.some((entry) => entry.id === "wordsPerDay"), false);
  assert.equal(pagesRecap.model.stats.some((entry) => entry.id === "wordsPerWeek"), false);

  const missingWords = buildRecap(inputs({ stories: "2" }), period({ kind: "all-time" }));
  assert.ok(missingWords.model);
  assert.equal(missingWords.model.stats.some((entry) => entry.id === "words" || entry.id === "novels"), false);
  const zeroWords = buildRecap(inputs({ words: "0" }), period({ kind: "all-time" }));
  assert.ok(zeroWords.model);
  assert.equal(stat(zeroWords.model, "words").value, "0");
  assert.equal(stat(zeroWords.model, "novels").value, "0");
  assert.equal(stat(zeroWords.model, "readingTime").value, "0 hours");
  assert.equal(zeroWords.model.stats.some((entry) => entry.id === "milestone"), false);
  const wpmAlone = buildRecap(inputs({ wpm: "300" }), period());
  assert.equal(wpmAlone.model, null);
  assert.match(wpmAlone.errors.form, /at least one reading statistic/i);

  for (const words of ["-1", "1.5", "1e6", "1,00", "1000000001", "9007199254740992"]) {
    assert.ok(buildRecap(inputs({ words }), period()).errors.words, `Expected ${words} to be rejected.`);
  }
  assert.ok(buildRecap(inputs({ stories: "1000001" }), period()).errors.stories);
  assert.ok(buildRecap(inputs({ wpm: "2001", words: "1" }), period()).errors.wpm);
  assert.ok(buildRecap(inputs({ words: "1000", longest: "1001", completedWordsOnly: true }), period()).errors.longest);
  assert.ok(buildRecap(inputs({ stories: "0", longest: "1" }), period()).errors.longest);
  assert.ok(buildRecap(inputs({ chapters: "2", words: "1" }), period()).errors.chapters);
  assert.ok(buildRecap(inputs({ stories: "0", words: "1", completedWordsOnly: true }), period()).errors.words);
  assert.ok(buildRecap(inputs({ stories: "2", words: "1", completedWordsOnly: true }), period()).errors.words);
  assert.ok(buildRecap(inputs({ stories: "2", words: "1000", longest: "100", completedWordsOnly: true }), period()).errors.longest);
  assert.ok(buildRecap(inputs({ stories: "2", words: "1000", longest: "1001" }), period()).model);
  assert.ok(buildRecap(inputs({ stories: "2", words: "1000", longest: "600", completedWordsOnly: true }), period()).model);
  const decimalSpeed = buildRecap(inputs({ words: "1000", wpm: "250.5" }), period());
  assert.ok(decimalSpeed.model);
  assert.ok(stat(decimalSpeed.model, "readingTime").label.includes("250.5 WPM"));

  const completedOnly = buildRecap(inputs({ stories: "2", words: "1000", completedWordsOnly: true }), period());
  assert.ok(completedOnly.model);
  assert.equal(stat(completedOnly.model, "avgStory").value, "500 words");
  assert.ok(completedOnly.model.assumptions.some((item) => item.includes("confirmed covers finished stories")));
  const singleWord = buildRecap(inputs({ stories: "1", words: "1", longest: "1", completedWordsOnly: true }), period({
    kind: "custom", start: "2024-01-01", end: "2024-01-01",
  }));
  assert.ok(singleWord.model);
  assert.equal(stat(singleWord.model, "longest").value, "1 word");
  assert.equal(stat(singleWord.model, "avgStory").value, "1 word");
  assert.equal(stat(singleWord.model, "wordsPerDay").value, "1 word");
  assert.equal(stat(singleWord.model, "wordsPerWeek").value, "7 words");
  const mixedPopulation = buildRecap(inputs({ stories: "2", words: "1000", completedWordsOnly: false }), period());
  assert.ok(mixedPopulation.model);
  assert.equal(mixedPopulation.model.stats.some((entry) => entry.id === "avgStory"), false);

  const leapYear = buildRecap(inputs({ words: "366" }), period({ year: "2024" }));
  assert.ok(leapYear.model);
  assert.equal(stat(leapYear.model, "wordsPerDay").value, "1 word");
  assert.ok(leapYear.model.assumptions.some((item) => item.includes("all 366 calendar days")));
  const leapMonth = buildRecap(inputs({ words: "100" }), period({ kind: "monthly", year: "2024", month: "2" }));
  assert.ok(leapMonth.model);
  assert.equal(leapMonth.model.periodLabel, "February 2024");
  assert.equal(stat(leapMonth.model, "wordsPerDay").value, "3.45 words");
  const customDays = buildRecap(inputs({ words: "100", stories: "3" }), period({
    kind: "custom",
    start: "2024-02-28",
    end: "2024-03-01",
  }));
  assert.ok(customDays.model);
  assert.equal(customDays.model.periodLabel, "Feb 28, 2024 – Mar 1, 2024");
  assert.equal(stat(customDays.model, "wordsPerDay").value, "33.33 words");
  assert.equal(stat(customDays.model, "wordsPerWeek").value, "233.33 words");
  assert.ok(customDays.model.assumptions.some((item) => item.includes("365.2425 ÷ 12")));
  assert.ok(buildRecap(inputs({ words: "1" }), period({ year: "0" })).errors.year);
  assert.ok(buildRecap(inputs({ words: "1" }), period({ kind: "monthly", year: "2023", month: "13" })).errors.month);
  assert.ok(buildRecap(inputs({ words: "1" }), period({ kind: "custom", start: "2023-02-29", end: "2023-03-01" })).errors.start);
  assert.ok(buildRecap(inputs({ words: "1" }), period({ kind: "custom", start: "2024-04-10", end: "2024-04-09" })).errors.end);

  assert.equal(validateRecapText("👩‍🚀", "Heading", 1), null);
  assert.equal(validateRecapText("🚀".repeat(60), "Trope", 60), null);
  assert.match(validateRecapText("🚀".repeat(61), "Trope", 60) ?? "", /60 characters/);
  assert.equal(validateRecapText("漢字とé", "Fandom", 4), null);
  assert.match(validateRecapText(`${"a".repeat(61)}`, "Fandom", 60) ?? "", /60 characters/);
  assert.match(validateRecapText("two\nlines", "Heading", 80) ?? "", /control characters/);
  assert.match(validateRecapText("two\u2028lines", "Heading", 80) ?? "", /control characters/);
  assert.ok(buildRecap(inputs({ favoriteTrope: "two\nlines" }), period()).errors.favoriteTrope);
  const longestOnly = buildRecap(inputs({ longest: "160000" }), period());
  assert.ok(longestOnly.model);
  assert.equal(stat(longestOnly.model, "milestone").value, "You completed a story.");
  const hiddenLongestText = buildRecapText({
    heading: DEFAULT_RECAP_HEADING,
    periodLabel: longestOnly.model.periodLabel,
    stats: selectRecapStats(longestOnly.model, ["milestone"]),
  });
  assert.doesNotMatch(hiddenLongestText, /160,000/);
  const millionWords = buildRecap(inputs({ words: "1000000" }), period());
  assert.ok(millionWords.model);
  assert.equal(stat(millionWords.model, "milestone").value, "You read at least one million words.");

  const segmenterDescriptor = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
  assert.ok(!segmenterDescriptor || segmenterDescriptor.configurable);
  try {
    Object.defineProperty(Intl, "Segmenter", { configurable: true, writable: true, value: undefined });
    const graphemeSample = "👨‍👩‍👧‍👦e\u0301🇺🇳🇨🇦";
    assert.deepEqual(splitRecapGraphemes(graphemeSample), ["👨‍👩‍👧‍👦", "e\u0301", "🇺🇳", "🇨🇦"]);
    assert.equal(validateRecapText("👨‍👩‍👧‍👦".repeat(60), "Heading", 60), null);
    assert.match(validateRecapText("👨‍👩‍👧‍👦".repeat(61), "Heading", 60) ?? "", /60 characters/);
  } finally {
    if (segmenterDescriptor) Object.defineProperty(Intl, "Segmenter", segmenterDescriptor);
    else Reflect.deleteProperty(Intl, "Segmenter");
  }

  const selectionSource = buildRecap(inputs({
    stories: "2",
    words: "80000",
    favoriteFandom: "Hidden fandom",
  }), period({ kind: "all-time" }));
  assert.ok(selectionSource.model);
  const selected = selectRecapStats(selectionSource.model, ["words", "stories"]);
  assert.deepEqual(selected.map((entry) => entry.id), ["stories", "words"]);
  const shareText = buildRecapText({
    heading: DEFAULT_RECAP_HEADING,
    periodLabel: selectionSource.model.periodLabel,
    stats: selected,
  });
  assert.match(shareText, /Stories finished: 2/);
  assert.match(shareText, /Words read: 80,000/);
  assert.ok(shareText.endsWith(RECAP_CANONICAL_URL));
  assert.doesNotMatch(shareText, /Hidden fandom|Reference novels|Milestone/);
  assert.throws(() => selectRecapStats(selectionSource.model!, []), RangeError);
  assert.throws(() => selectRecapStats(selectionSource.model!, ["hidden"]), RangeError);
  assert.throws(() => selectRecapStats(selectionSource.model!, ["words", "words"]), RangeError);
  const tooManyIds = selectionSource.model.stats.slice(0, 9).map((entry) => entry.id);
  if (tooManyIds.length > 8) assert.throws(() => selectRecapStats(selectionSource.model, tooManyIds), RangeError);
  assert.throws(() => buildRecapText({ heading: "x".repeat(81), periodLabel: "All time", stats: selected }), RangeError);

  const exampleSnapshot = JSON.stringify(EXAMPLE_RECAP_INPUTS);
  const exampleRecap = buildRecap(EXAMPLE_RECAP_INPUTS, period({ kind: "annual", year: "2025" }));
  assert.ok(exampleRecap.model);
  assert.equal(JSON.stringify(EXAMPLE_RECAP_INPUTS), exampleSnapshot);
  assert.equal(buildRecap(inputs(), period()).model, null);
  assert.equal(RECAP_FILENAME, "fanficbinder-reading-recap.png");
  assert.doesNotMatch(RECAP_FILENAME, /fandom|pairing|trope/i);

  return "Fanfiction recap tests passed.";
}

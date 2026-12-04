import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { JSDOM } from "jsdom";
import { calculateReading } from "../client/src/lib/readingCalculator";
import {
  MAX_COPIES,
  MAX_PUBLICATION_PAGES,
  MAX_SIGNATURE_PLANNING_PAGES,
  MAX_SPINE_WIDTH_MM,
  MAX_PAPER_CALIPER_MM,
  MAX_TRIM_DIMENSION_MM,
  MIN_PAPER_CALIPER_MM,
  TRIM_SIZE_PRESETS,
  calculateKnownPageCount,
  calculateSignatureBudget,
  calculateSignatureSchedule,
  calculateSoftcoverWrap,
  calculateTextBlock,
  calculateWordCountPageRange,
  calculateWordCountPages,
  convertLength,
  formatPaperCost,
  millimetersToUnit,
  planSignatures,
  resolveBookbindingCurrency,
} from "../client/src/lib/bookbinding";
import { formatFoldOffsets } from "../client/src/lib/bookbindingFormatting";

function assertClose(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}.`);
}

test("word-count page estimates include optional publication pages and count leaves", () => {
  assert.deepEqual(calculateWordCountPages({ words: 50_000, wordsPerPage: 250 }), {
    contentPages: 200,
    publicationPages: 200,
    leafCount: 100,
  });
  assert.deepEqual(calculateWordCountPages({
    words: 50_001,
    wordsPerPage: 250,
    frontMatterPages: 4,
    backMatterPages: 3,
    additionalBlankPages: 2,
  }), { contentPages: 201, publicationPages: 210, leafCount: 105 });
  assert.deepEqual(calculateWordCountPages({ words: 0, wordsPerPage: 300 }), {
    contentPages: 0,
    publicationPages: 0,
    leafCount: 0,
  });
  assert.deepEqual(calculateWordCountPages({ words: 0, wordsPerPage: 300, frontMatterPages: 1 }), {
    contentPages: 0,
    publicationPages: 1,
    leafCount: 1,
  });
  assert.equal(calculateWordCountPages({ words: 23, wordsPerPage: 1.15 }).contentPages, 20);
});

test("page ranges preserve Reading Calculator defaults and support custom ordered densities", () => {
  const defaultRange = calculateWordCountPageRange({ words: 50_000 });
  const readingEstimate = calculateReading({ words: 50_000, readingWpm: 250, dailyMinutes: 30 });
  assert.equal(defaultRange.minimum.contentPages, readingEstimate.pagesMin);
  assert.equal(defaultRange.maximum.contentPages, readingEstimate.pagesMax);
  assert.deepEqual(defaultRange, {
    minimum: { contentPages: 167, publicationPages: 167, leafCount: 84 },
    maximum: { contentPages: 200, publicationPages: 200, leafCount: 100 },
    lowerWordsPerPage: 250,
    upperWordsPerPage: 300,
  });
  assert.deepEqual(calculateWordCountPageRange({
    words: 10_000,
    lowerWordsPerPage: 100,
    upperWordsPerPage: 200,
    frontMatterPages: 5,
    backMatterPages: 2,
  }), {
    minimum: { contentPages: 50, publicationPages: 57, leafCount: 29 },
    maximum: { contentPages: 100, publicationPages: 107, leafCount: 54 },
    lowerWordsPerPage: 100,
    upperWordsPerPage: 200,
  });
  const exactDecimalBoundary = calculateWordCountPageRange({ words: 23, lowerWordsPerPage: 1.15, upperWordsPerPage: 1.15 });
  assert.equal(exactDecimalBoundary.minimum.contentPages, 20);
  assert.equal(exactDecimalBoundary.maximum.contentPages, 20);
  assert.deepEqual(calculateKnownPageCount(401), { publicationPages: 401, leafCount: 201 });
});

test("page estimates reject invalid counts, densities, and overflow", () => {
  for (const words of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1_000_000_001]) {
    assert.throws(() => calculateWordCountPages({ words, wordsPerPage: 250 }), RangeError);
  }
  for (const wordsPerPage of [0, -1, 2_001, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => calculateWordCountPages({ words: 1, wordsPerPage }), RangeError);
  }
  assert.throws(() => calculateWordCountPages({ words: 1, wordsPerPage: 250, frontMatterPages: 1.5 }), RangeError);
  assert.throws(() => calculateWordCountPages({ words: 1, wordsPerPage: 250, backMatterPages: -1 }), RangeError);
  assert.throws(() => calculateWordCountPages({
    words: 1,
    wordsPerPage: 250,
    frontMatterPages: MAX_PUBLICATION_PAGES,
    backMatterPages: 1,
  }), RangeError);
  assert.throws(() => calculateWordCountPageRange({ words: 10, lowerWordsPerPage: 300, upperWordsPerPage: 250 }), RangeError);
  assert.throws(() => calculateWordCountPageRange({ words: 10, lowerWordsPerPage: 0 }), RangeError);
  assert.throws(() => calculateWordCountPageRange({ words: MAX_PUBLICATION_PAGES * 250 }), RangeError);
  assert.throws(() => calculateKnownPageCount(0), RangeError);
  assert.throws(() => calculateKnownPageCount(MAX_PUBLICATION_PAGES + 1), RangeError);
});

test("trim presets use verified standard dimensions and unit conversions", () => {
  const presets = Object.fromEntries(TRIM_SIZE_PRESETS.map((preset) => [preset.id, preset]));
  assert.deepEqual([presets.a5.widthMm, presets.a5.heightMm], [148, 210]);
  assert.deepEqual([presets.a6.widthMm, presets.a6.heightMm], [105, 148]);
  assert.deepEqual([presets["5x8"].widthMm, presets["5x8"].heightMm], [127, 203.2]);
  assertClose(presets["5.5x8.5"].widthMm, 139.7);
  assertClose(presets["5.5x8.5"].heightMm, 215.9);
  assertClose(presets["6x9"].widthMm, 152.4);
  assertClose(presets["6x9"].heightMm, 228.6);
  assert.equal(convertLength(1, "in", "mm"), 25.4);
  assert.equal(convertLength(10, "mm", "cm"), 1);
  assert.equal(millimetersToUnit(25.4, "in"), 1);
  assert.throws(() => convertLength(-1, "mm", "in"), RangeError);
  assert.throws(() => convertLength(1, "mm", "yd" as never), RangeError);
});

test("fixed signatures use preferred capacity and expose reading-page and blank-page assignments", () => {
  const plan = planSignatures({ pages: 250, mode: "fixed", preferredSheetsPerSignature: 6 });
  assert.equal(plan.signatureCount, 11);
  assert.equal(plan.totalFoldedSheets, 66);
  assert.equal(plan.totalPageCapacity, 264);
  assert.equal(plan.blankPages, 14);
  assert.equal(plan.signatures[0].readingPageStart, 1);
  assert.equal(plan.signatures[0].readingPageEnd, 24);
  assert.equal(plan.signatures.at(-1)?.readingPageStart, 241);
  assert.equal(plan.signatures.at(-1)?.readingPageEnd, 250);
  assert.equal(plan.signatures.at(-1)?.blankPages, 14);
  assert.equal(plan.signatures.at(-1)?.cumulativeReadingPageEnd, 250);
  assert.equal(plan.minimumConstraintExtraSheets, 0);
});

test("balanced schedules spread folded sheets and add only constraint-required sheets", () => {
  const defaultBounds = planSignatures({ pages: 250, mode: "balanced", preferredSheetsPerSignature: 6 });
  assert.equal(defaultBounds.totalFoldedSheets, 63);
  assert.equal(defaultBounds.totalPageCapacity, 252);
  assert.equal(defaultBounds.blankPages, 2);
  assert.deepEqual(defaultBounds.signatures.slice(0, 8).map((signature) => signature.sheets), Array(8).fill(6));
  assert.deepEqual(defaultBounds.signatures.slice(8).map((signature) => signature.sheets), [5, 5, 5]);

  const fourSheetMinimum = planSignatures({
    pages: 250,
    mode: "balanced",
    preferredSheetsPerSignature: 4,
    minimumSheetsPerSignature: 4,
    maximumSheetsPerSignature: 4,
  });
  assert.equal(fourSheetMinimum.totalFoldedSheets, 64);
  assert.equal(fourSheetMinimum.blankPages, 6);
  assert.equal(fourSheetMinimum.minimumConstraintExtraSheets, 1);
  assert.equal(fourSheetMinimum.minimumConstraintExtraBlankPages, 4);
  assert.ok(fourSheetMinimum.signatures.every((signature) => signature.sheets === 4));

  const bounded = planSignatures({
    pages: 401,
    mode: "balanced",
    preferredSheetsPerSignature: 3,
    minimumSheetsPerSignature: 2,
    maximumSheetsPerSignature: 4,
  });
  assert.equal(bounded.signatures.reduce((sum, signature) => sum + signature.sheets, 0), bounded.totalFoldedSheets);
  assert.ok(bounded.signatures.every((signature) => signature.sheets >= 2 && signature.sheets <= 4));
  assert.equal(bounded.signatures.at(-1)?.cumulativeReadingPageEnd, 401);
  assert.equal(bounded.blankPages, bounded.totalPageCapacity - 401);
  assert.equal(bounded.signatures.reduce((sum, signature) => sum + signature.blankPages, 0), bounded.blankPages);
});

test("paper planning accounts for copies, extras, exact waste ceilings, packs, and decimal-safe cents", () => {
  const plan = planSignatures({
    pages: 32,
    mode: "balanced",
    preferredSheetsPerSignature: 1,
    minimumSheetsPerSignature: 1,
    maximumSheetsPerSignature: 1,
    copies: 1,
    wastePercent: 12.5,
    packSize: 7,
    packPrice: 10.075,
    sheetPrice: 10.075,
  });
  assert.equal(plan.totalFoldedSheets, 8);
  assert.equal(plan.requiredParentSheets, 8);
  assert.equal(plan.wasteAllowanceSheets, 1);
  assert.equal(plan.plannedPaperSheets, 9);
  assert.equal(plan.packsRequired, 2);
  assert.equal(plan.paperConsumedCost, 90.68);
  assert.equal(plan.packsPurchasedCost, 20.15);

  const multipleCopies = planSignatures({
    pages: 8,
    mode: "balanced",
    preferredSheetsPerSignature: 1,
    minimumSheetsPerSignature: 1,
    maximumSheetsPerSignature: 1,
    copies: 3,
    extraSheets: 2,
    wastePercent: 12.5,
    packSize: 4,
    packPrice: 1.005,
    sheetPrice: 0.335,
  });
  assert.equal(multipleCopies.requiredParentSheets, 6);
  assert.equal(multipleCopies.wasteAllowanceSheets, 1);
  assert.equal(multipleCopies.plannedPaperSheets, 9);
  assert.equal(multipleCopies.packsRequired, 3);
  assert.equal(multipleCopies.paperConsumedCost, 3.02);
  assert.equal(multipleCopies.packsPurchasedCost, 3.02);

  const packUnitRate = planSignatures({
    pages: 70,
    mode: "balanced",
    preferredSheetsPerSignature: 1,
    minimumSheetsPerSignature: 1,
    maximumSheetsPerSignature: 1,
    extraSheets: 52,
    packSize: 50,
    packPrice: 10,
  });
  assert.equal(packUnitRate.plannedPaperSheets, 70);
  assert.equal(packUnitRate.paperConsumedCost, 14);
  assert.equal(packUnitRate.packsRequired, 2);
  assert.equal(packUnitRate.packsPurchasedCost, 20);

  const exactlyWholeWasteAllowance = planSignatures({
    pages: 96,
    mode: "balanced",
    preferredSheetsPerSignature: 1,
    minimumSheetsPerSignature: 1,
    maximumSheetsPerSignature: 1,
    wastePercent: 12.5,
  });
  assert.equal(exactlyWholeWasteAllowance.requiredParentSheets, 24);
  assert.equal(exactlyWholeWasteAllowance.wasteAllowanceSheets, 3);
  assert.equal(exactlyWholeWasteAllowance.packSize, null);
  assert.equal(exactlyWholeWasteAllowance.packsRequired, null);
  assert.equal(exactlyWholeWasteAllowance.paperConsumedCost, null);
});

test("currency rounding uses recognized minor units and custom labels stay label-only", () => {
  assert.deepEqual(resolveBookbindingCurrency(), { label: "", code: null, minorUnits: 2, kind: "blank" });
  assert.deepEqual(resolveBookbindingCurrency("  "), { label: "", code: null, minorUnits: 2, kind: "blank" });
  assert.deepEqual(resolveBookbindingCurrency("usd"), { label: "USD", code: "USD", minorUnits: 2, kind: "recognized-code" });
  assert.deepEqual(resolveBookbindingCurrency("KWD"), { label: "KWD", code: "KWD", minorUnits: 3, kind: "recognized-code" });
  assert.deepEqual(resolveBookbindingCurrency("JPY"), { label: "JPY", code: "JPY", minorUnits: 0, kind: "recognized-code" });
  assert.deepEqual(resolveBookbindingCurrency("$"), { label: "$", code: null, minorUnits: 2, kind: "custom-label" });
  assert.deepEqual(resolveBookbindingCurrency("XYZ"), { label: "XYZ", code: null, minorUnits: 2, kind: "custom-label" });

  const kwd = planSignatures({ pages: 4, mode: "fixed", preferredSheetsPerSignature: 1, sheetPrice: 0.004, currency: "KWD" });
  assert.equal(kwd.sheetPrice, 0.004);
  assert.equal(kwd.paperConsumedCost, 0.004);

  const usd = planSignatures({
    pages: 1_000,
    mode: "balanced",
    preferredSheetsPerSignature: 5,
    minimumSheetsPerSignature: 5,
    maximumSheetsPerSignature: 5,
    sheetPrice: 0.004,
    currency: "USD",
  });
  assert.equal(usd.totalFoldedSheets, 250);
  assert.equal(usd.paperConsumedCost, 1);
  assert.equal(usd.sheetPrice, 0.004);

  const jpyTie = planSignatures({ pages: 4, mode: "fixed", preferredSheetsPerSignature: 1, sheetPrice: 0.5, currency: "JPY" });
  assert.equal(jpyTie.paperConsumedCost, 1);

  const blank = planSignatures({ pages: 4, mode: "fixed", preferredSheetsPerSignature: 1, sheetPrice: 0.005 });
  const custom = planSignatures({ pages: 4, mode: "fixed", preferredSheetsPerSignature: 1, sheetPrice: 0.005, currency: "$" });
  const unknown = planSignatures({ pages: 4, mode: "fixed", preferredSheetsPerSignature: 1, sheetPrice: 0.005, currency: "XYZ" });
  assert.equal(blank.paperConsumedCost, 0.01);
  assert.equal(custom.paperConsumedCost, 0.01);
  assert.equal(unknown.paperConsumedCost, 0.01);
});

test("exact price text is validated and rounded once at the currency precision", () => {
  const schedule = calculateSignatureSchedule({ pages: 4, mode: "fixed", preferredSheetsPerSignature: 1 });
  for (const [sheetPrice, currency, copies, expected] of [
    ["1.00499999999999999", "USD", 1, "1.00"],
    ["1.005", "USD", 1, "1.01"],
    ["+.004", "USD", 250, "1.00"],
    [".004", "KWD", 1, "0.004"],
    ["0.5", "JPY", 1, "1"],
    ["-0.00", "USD", 1, "0.00"],
  ] as const) {
    const budget = calculateSignatureBudget(schedule, { sheetPrice, currency, copies });
    assert.equal(budget.valid, true);
    assert.equal(budget.sheetPriceText, sheetPrice);
    assert.notEqual(budget.paperConsumedMinorUnits, null);
    assert.equal(formatPaperCost(budget.paperConsumedMinorUnits!, budget.currency.minorUnits), expected);
  }
  assert.equal(calculateSignatureBudget(schedule, { sheetPrice: " " }).paperConsumedMinorUnits, null);
  const ceiling = calculateSignatureBudget(schedule, { sheetPrice: "1000000.000000000000000000000" });
  assert.equal(ceiling.valid, true);
  for (const sheetPrice of ["1e0", "1,000", "1.", ".", "1.2.3", "-.00000000000000001", "1000000.000000000000000000001", "." + "1".repeat(30)]) {
    const budget = calculateSignatureBudget(schedule, { sheetPrice, packSize: 2, packPrice: "3.005" });
    assert.ok(budget.budgetErrors.sheetPrice, sheetPrice);
    assert.equal(budget.sheetPriceText, null);
    assert.equal(budget.paperConsumedMinorUnits, null);
    assert.equal(budget.plannedPaperSheets, 1);
    assert.equal(budget.packsRequired, 1);
    assert.equal(budget.packsPurchasedMinorUnits, BigInt(301));
  }
  const fromPack = calculateSignatureBudget(schedule, { packSize: 2, packPrice: "3.005" });
  assert.equal(fromPack.paperConsumedMinorUnits, BigInt(150));
  assert.equal(fromPack.packsPurchasedMinorUnits, BigInt(301));
  assert.equal(fromPack.paperConsumedCostUnavailableReason, null);
  assert.equal(fromPack.packsPurchasedCostUnavailableReason, null);
});

test("ISO accounting minor units stay fixed when Intl.supportedValuesOf is absent", () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, "supportedValuesOf");
  const codes = ["usd", "jpy", "kwd", "iqd", "vnd", "clf", "xau", ""] as const;
  const withIntl = codes.map(resolveBookbindingCurrency);
  assert.deepEqual(withIntl.map(({ minorUnits }) => minorUnits), [2, 0, 3, 3, 0, 4, 2, 2]);
  assert.equal(withIntl[3].label, "IQD");
  assert.equal(withIntl[6].kind, "custom-label");
  try {
    Reflect.deleteProperty(Intl, "supportedValuesOf");
    assert.deepEqual(codes.map(resolveBookbindingCurrency), withIntl);
  } finally {
    if (descriptor) Object.defineProperty(Intl, "supportedValuesOf", descriptor);
  }
});

test("paper budgets use the inclusive trillion-unit ceiling at each supported precision", () => {
  const schedule = calculateSignatureSchedule({ pages: 4, mode: "fixed", preferredSheetsPerSignature: 1 });
  for (const [currency, digits] of [["VND", 0], ["USD", 2], ["KWD", 3], ["CLF", 4]] as const) {
    const factor = BigInt(10) ** BigInt(digits);
    const limit = BigInt(1_000_000_000_000) * factor;
    const atLimit = calculateSignatureBudget(schedule, { extraSheets: 999_999, sheetPrice: "1000000", currency });
    assert.equal(atLimit.paperConsumedMinorUnits, limit);
    const divisor = BigInt(1_000_001);
    const fractionScale = BigInt(10) ** BigInt(20);
    const justOver = (limit + BigInt(1)) * fractionScale / (divisor * factor);
    const rate = `${justOver / fractionScale}.${String(justOver % fractionScale).padStart(20, "0")}`;
    const above = calculateSignatureBudget(schedule, { extraSheets: 1_000_000, sheetPrice: rate, currency, packSize: 2, packPrice: "1" });
    assert.equal(above.paperConsumedMinorUnits, null);
    assert.match(above.budgetErrors.sheetPrice ?? "", /no more than 1,000,000,000,000/);
    assert.equal(above.plannedPaperSheets, 1_000_001);
    assert.equal(above.packsRequired, 500_001);
    assert.equal(above.packsPurchasedMinorUnits, BigInt(500_001) * factor);
  }
  const large = calculateSignatureBudget(schedule, { extraSheets: 999_999, sheetPrice: "999999.9999999999", currency: "CLF" });
  assert.equal(formatPaperCost(large.paperConsumedMinorUnits!, 4), "999,999,999,999.9999");
  const vnd = planSignatures({ pages: 400, mode: "fixed", preferredSheetsPerSignature: 1, copies: 1_001, sheetPrice: "10000", currency: "VND" });
  assert.equal(vnd.plannedPaperSheets, 100_100);
  assert.equal(formatPaperCost(vnd.paperConsumedMinorUnits!, 0), "1,001,000,000");
});

test("calculator routes preserve valid budget output and padding provenance through display and copy", async () => {
  const { act, createElement } = React;
  const dom = new JSDOM("<!doctype html><main></main>", { url: "https://example.test/tools/word-count-to-pages/" });
  const window = dom.window;
  const { document } = window;
  const globals = {
    React, window, document, navigator: window.navigator, history: window.history, location: window.location,
    addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window),
    dispatchEvent: window.dispatchEvent.bind(window), Event: window.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const calls: unknown[][] = [];
  Object.assign(window, { gtag: (...args: unknown[]) => calls.push(args) });
  let copied = "";
  let deny = false;
  Object.defineProperty(window.navigator, "clipboard", {
    value: { async writeText(text: string) { if (deny) throw new Error("Denied"); copied = text; } },
  });
  const { createRoot } = await import("react-dom/client");
  const { Route } = await import("wouter");
  const { seoRoutes } = await import("../client/src/lib/seo");
  const { WordCountToPages, BookbindingSignatureCalculator, BookSpineCalculator, BookCoverSizeCalculator } =
    await import("../client/src/pages/bookbinding-calculators");
  const root = createRoot(document.querySelector("main")!);
  const click = (selector: string, text: string) => act(async () => {
    const element = [...document.querySelectorAll<HTMLElement>(selector)].find((item) => item.textContent?.includes(text));
    assert.ok(element, text);
    element.click();
  });
  const field = async (label: string, value: string) => act(async () => {
    const labelElement = [...document.querySelectorAll("label")].find((item) => item.textContent === label);
    const input = labelElement?.control;
    assert.ok(input, label);
    const prototype = input instanceof window.HTMLSelectElement ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new window.Event(input instanceof window.HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
  const row = (name: string) => [...document.querySelectorAll("dt")].find((item) => item.textContent === name)?.nextElementSibling?.textContent;
  const copy = () => click("button", "Copy planning summary");
  try {
    await act(async () => root.render(createElement(React.Fragment, null,
      createElement(Route, { path: seoRoutes.wordCountToPages.path + "/", component: WordCountToPages }),
      createElement(Route, { path: seoRoutes.bookbindingSignatureCalculator.path + "/", component: BookbindingSignatureCalculator }),
      createElement(Route, { path: seoRoutes.bookSpineCalculator.path + "/", component: BookSpineCalculator }),
      createElement(Route, { path: seoRoutes.bookCoverSizeCalculator.path + "/", component: BookCoverSizeCalculator }),
    )));
    await field("Starting point", "known");
    await field("Actual typeset pages", "250");
    await click("a", "Plan signatures for 250 pages");
    assert.equal(row("Padded publication pages per copy"), "252");
    await field("Sheets per paper pack", "50");
    await field("Currency symbol or code", "usd");
    await field("Price per pack", "10.005");
    const price = [...document.querySelectorAll("label")].find((item) => item.textContent === "Cost per sheet")?.control;
    assert.equal(price?.getAttribute("maxlength"), null);
    await field("Cost per sheet", "1000000." + "0".repeat(29) + "1");
    assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /supports up to 29 decimal places/);
    assert.equal(row("Estimated cost of planned paper"), undefined);
    assert.equal(row("Estimated whole-pack purchase cost"), "USD 20.01");
    await field("Cost per sheet", ".335");
    assert.equal(row("Estimated cost of planned paper"), "USD 21.11");
    assert.equal(row("Estimated whole-pack purchase cost"), "USD 20.01");
    await copy();
    assert.match(copied, /Estimated cost of planned paper: USD 21\.11/);
    await field("Cost per sheet", "bad");
    assert.equal(row("Estimated cost of planned paper"), undefined);
    assert.equal(row("Estimated whole-pack purchase cost"), "USD 20.01");
    assert.equal(row("Total planned paper sheets"), "63");
    assert.ok(document.querySelector("table"));
    await copy();
    assert.doesNotMatch(copied, /21\.11|Cost per sheet:|Estimated cost of planned paper:|bad/);
    assert.match(copied, /Estimated whole-pack purchase cost: USD 20\.01/);
    await field("Cost per sheet", ".336");
    assert.equal(row("Estimated cost of planned paper"), "USD 21.17");
    await field("Price per pack", "bad");
    assert.equal(row("Estimated cost of planned paper"), "USD 21.17");
    assert.equal(row("Estimated whole-pack purchase cost"), undefined);
    await copy();
    assert.match(copied, /Estimated cost of planned paper: USD 21\.17/);
    assert.doesNotMatch(copied, /Price per pack:|Estimated whole-pack purchase cost:/);
    await click("a", "Estimate the spine for 252 padded pages");
    await field("Paper thickness per leaf (mm)", ".10");
    assert.equal(row("Physical leaves"), "126");
    assert.equal(row("Estimated spine design width"), "12.6 mm");
    assert.equal(row("Page count source"), "Known or typeset · padded by the signature planner");
    await field("Page count source", "estimated");
    assert.equal(row("Page count source"), "Estimated · padded by the signature planner");
    await field("Page count source", "unspecified");
    await field("Final publication pages", "0252");
    assert.equal(row("Page count source"), "Unspecified · padded by the signature planner");
    await copy();
    assert.match(copied, /Page count source: Unspecified · padded by the signature planner/);
    await field("Page count source", "estimated");
    await copy();
    assert.match(copied, /Page count source: Estimated · padded by the signature planner/);
    deny = true;
    await copy();
    const manual = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Planning summary"]')!;
    assert.equal(manual.value, copied);
    assert.equal(document.activeElement, manual);
    assert.equal(manual.selectionEnd, manual.value.length);
    await field("Measurement unit", "cm");
    assert.equal(row("Estimated spine design width"), "1.26 cm");
    await field("Final publication pages", "254");
    assert.equal(row("Page count source"), "Unspecified");
    assert.equal(row("Physical leaves"), "127");
    await click("a", "Use this estimated spine width");
    assert.equal(window.location.pathname, seoRoutes.bookCoverSizeCalculator.path + "/");
    assert.equal(row("Estimated spine width"), "12.7 mm");
    assert.equal(row("Flat trim dimensions"), "308.7 × 210 mm");
    assert.equal(window.location.search, "");
    assert.equal(window.location.hash, "");
    const handoffs = calls.filter(([, event]) => event === "bookbinding_related_calculator_opened");
    assert.equal(handoffs.length, 3);
    assert.doesNotMatch(JSON.stringify(calls), /250|252|12\.6|USD|padded/);

    await act(async () => window.history.pushState(null, "", seoRoutes.wordCountToPages.path + "/"));
    await field("Words-per-page assumption", "single");
    await field("Words per page", "250");
    await field("Total word count", "10000000");
    await click("a", "Plan signatures for 40,000 pages");
    await field("Signature method", "fixed");
    await field("Preferred sheets per signature", "128");
    assert.equal(row("Padded publication pages per copy"), "40,448");
    await click("a", "Estimate the spine for 40,448 padded pages");
    await field("Paper thickness per leaf (mm)", ".01");
    assert.equal(row("Physical leaves"), "20,224");
    assert.equal(row("Page count source"), "Estimated · padded by the signature planner");
    assert.equal(window.location.search, "");
    assert.equal(calls.filter(([, event]) => event === "bookbinding_related_calculator_opened").length, 5);
    await click("button", "Load worked example");
    assert.equal(row("Page count source"), "Known or typeset");
    assert.equal(row("Physical leaves"), "150");
  } finally {
    await act(async () => root.unmount());
    for (const key of Object.keys(globals)) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
    window.close();
  }
});

test("pack prices retain fractional rates, distinguish consumed and purchased cost, and report missing prices", () => {
  const partialPack = planSignatures({
    pages: 70,
    mode: "balanced",
    preferredSheetsPerSignature: 1,
    minimumSheetsPerSignature: 1,
    maximumSheetsPerSignature: 1,
    extraSheets: 52,
    packSize: 50,
    packPrice: 10.005,
    currency: "USD",
  });
  assert.equal(partialPack.plannedPaperSheets, 70);
  assert.equal(partialPack.packsRequired, 2);
  assert.equal(partialPack.paperConsumedCost, 14.01);
  assert.equal(partialPack.packsPurchasedCost, 20.01);
  assert.equal(partialPack.packPrice, 10.005);

  const noPackPrice = planSignatures({
    pages: 4,
    mode: "fixed",
    preferredSheetsPerSignature: 1,
    packSize: 50,
  });
  assert.equal(noPackPrice.valid, true);
  assert.equal(noPackPrice.packPriceMissing, true);
  assert.equal(noPackPrice.packsPurchasedCost, null);
  assert.equal(noPackPrice.paperConsumedCost, null);
  assert.equal(noPackPrice.paperConsumedCostUnavailableReason, "Enter a pack price or cost per sheet to estimate paper cost.");

  const sheetPriceTakesPrecedence = planSignatures({
    pages: 4,
    mode: "fixed",
    preferredSheetsPerSignature: 1,
    packSize: 50,
    sheetPrice: 0.004,
    currency: "KWD",
  });
  assert.equal(sheetPriceTakesPrecedence.paperConsumedCost, 0.004);
  assert.equal(sheetPriceTakesPrecedence.packsPurchasedCost, null);
  assert.equal(sheetPriceTakesPrecedence.packPriceMissing, true);
});

test("signature structure stays available when optional budget fields are invalid", () => {
  const schedule = calculateSignatureSchedule({ pages: 250, mode: "balanced", preferredSheetsPerSignature: 6 });
  assert.equal(schedule.totalFoldedSheets, 63);
  assert.equal(schedule.signatureCount, 11);
  assert.equal(schedule.signatureGroups.reduce((sum, group) => sum + group.signatureCount, 0), schedule.signatureCount);
  assert.equal(schedule.signatureGroups.reduce((sum, group) => sum + group.totalFoldedSheets, 0), schedule.totalFoldedSheets);
  assert.deepEqual(schedule.signatureGroups, [
    { sheetsPerSignature: 6, signatureCount: 8, totalFoldedSheets: 48 },
    { sheetsPerSignature: 5, signatureCount: 3, totalFoldedSheets: 15 },
  ]);

  const invalidBudget = calculateSignatureBudget(schedule, {
    copies: 0,
    extraSheets: -1,
    wastePercent: 101,
    packSize: 0,
    packPrice: -1,
    sheetPrice: Number.NaN,
  });
  assert.equal(invalidBudget.valid, false);
  assert.deepEqual(Object.keys(invalidBudget.budgetErrors).sort(), ["copies", "extraSheets", "packPrice", "packSize", "sheetPrice", "wastePercent"]);
  assert.equal(invalidBudget.requiredParentSheets, null);
  assert.equal(invalidBudget.plannedPaperSheets, null);
  assert.equal(invalidBudget.paperConsumedCost, null);
  assert.equal(invalidBudget.packsPurchasedCost, null);

  const combined = planSignatures({
    pages: 250,
    mode: "balanced",
    preferredSheetsPerSignature: 6,
    copies: 0,
    sheetPrice: -0.01,
  });
  assert.equal(combined.signatureCount, 11);
  assert.equal(combined.totalFoldedSheets, 63);
  assert.equal(combined.valid, false);
  assert.equal(combined.budgetErrors.copies !== undefined, true);
  assert.equal(combined.budgetErrors.sheetPrice !== undefined, true);
  assert.equal(combined.requiredParentSheets, null);
  assert.equal(combined.paperConsumedCost, null);
});

test("signature planning rejects invalid and excessive plans and unsafe currency totals", () => {
  assert.throws(() => planSignatures({ pages: 0, mode: "fixed", preferredSheetsPerSignature: 1 }), RangeError);
  assert.throws(() => planSignatures({ pages: MAX_SIGNATURE_PLANNING_PAGES + 1, mode: "fixed", preferredSheetsPerSignature: 1 }), RangeError);
  assert.throws(() => planSignatures({ pages: 10, mode: "bad" as never, preferredSheetsPerSignature: 1 }), RangeError);
  assert.throws(() => planSignatures({ pages: 10, mode: "fixed", preferredSheetsPerSignature: 0 }), RangeError);
  assert.throws(() => planSignatures({
    pages: 10,
    mode: "balanced",
    preferredSheetsPerSignature: 2,
    minimumSheetsPerSignature: 3,
    maximumSheetsPerSignature: 2,
  }), RangeError);
  const paddedToMinimum = planSignatures({
    pages: 4,
    mode: "balanced",
    preferredSheetsPerSignature: 2,
    minimumSheetsPerSignature: 2,
    maximumSheetsPerSignature: 2,
  });
  assert.equal(paddedToMinimum.minimumConstraintExtraSheets, 1);
  assert.equal(paddedToMinimum.minimumConstraintExtraBlankPages, 4);
  assert.equal(paddedToMinimum.blankPages, 4);
  const invalidCopies = planSignatures({
    pages: 10,
    mode: "fixed",
    preferredSheetsPerSignature: 1,
    copies: MAX_COPIES + 1,
  });
  assert.equal(invalidCopies.signatureCount, 3);
  assert.equal(invalidCopies.budgetErrors.copies !== undefined, true);
  assert.equal(invalidCopies.requiredParentSheets, null);
  const incompletePack = planSignatures({
    pages: 10,
    mode: "fixed",
    preferredSheetsPerSignature: 1,
    packPrice: 1,
  });
  assert.equal(incompletePack.signatureCount, 3);
  assert.equal(incompletePack.budgetErrors.packSize !== undefined, true);
  assert.equal(incompletePack.packsPurchasedCost, null);
  const oversizedCost = planSignatures({
    pages: MAX_SIGNATURE_PLANNING_PAGES,
    mode: "fixed",
    preferredSheetsPerSignature: 1,
    copies: MAX_COPIES,
    sheetPrice: 1_000_000,
  });
  assert.equal(oversizedCost.signatureCount, 10_000);
  assert.equal(oversizedCost.valid, false);
  assert.equal(oversizedCost.paperConsumedCost, null);
  assert.equal(oversizedCost.budgetErrors.sheetPrice !== undefined, true);
});

test("spine calculation supports leaf caliper and measured stack methods with binding allowances", () => {
  const directEstimate = calculateTextBlock({
    pages: 401,
    method: "caliper",
    caliperPerLeafMm: 0.1,
    allowances: { glueMm: 0.3, sewingMm: 0.4, endpaperMm: 0.2, otherMm: 0.1 },
  });
  assert.equal(directEstimate.pages, 401);
  assert.equal(directEstimate.leafCount, 201);
  assert.equal(directEstimate.caliperPerLeafMm, 0.1);
  assertClose(directEstimate.textBlockThicknessMm, 20.1);
  assertClose(directEstimate.allowanceMm, 1);
  assertClose(directEstimate.designSpineWidthMm, 21.1);
  const stackMeasured = calculateTextBlock({
    pages: 400,
    method: "stack",
    measuredStackSheets: 200,
    measuredStackThicknessMm: 28,
  });
  const directlyMeasured = calculateTextBlock({ pages: 400, method: "caliper", caliperPerLeafMm: 0.14 });
  assert.equal(stackMeasured.pages, directlyMeasured.pages);
  assert.equal(stackMeasured.leafCount, directlyMeasured.leafCount);
  assertClose(stackMeasured.caliperPerLeafMm, directlyMeasured.caliperPerLeafMm);
  assertClose(stackMeasured.textBlockThicknessMm, directlyMeasured.textBlockThicknessMm);
  assertClose(stackMeasured.allowanceMm, directlyMeasured.allowanceMm);
  assertClose(stackMeasured.designSpineWidthMm, directlyMeasured.designSpineWidthMm);
  assert.equal(stackMeasured.pages, 400);
  assert.equal(stackMeasured.leafCount, 200);
  assertClose(stackMeasured.textBlockThicknessMm, 28);
  assertClose(stackMeasured.designSpineWidthMm, 28);
  assert.equal(calculateTextBlock({ pages: 2, method: "caliper", caliperPerLeafMm: MIN_PAPER_CALIPER_MM }).textBlockThicknessMm, MIN_PAPER_CALIPER_MM);
  assert.equal(calculateTextBlock({ pages: 2, method: "caliper", caliperPerLeafMm: MAX_PAPER_CALIPER_MM }).textBlockThicknessMm, MAX_PAPER_CALIPER_MM);
});

test("spine calculation rejects unrealistic caliper, stack, allowance, and page inputs", () => {
  for (const caliperPerLeafMm of [0, MIN_PAPER_CALIPER_MM / 2, MAX_PAPER_CALIPER_MM + 0.001, Number.NaN]) {
    assert.throws(() => calculateTextBlock({ pages: 200, method: "caliper", caliperPerLeafMm }), RangeError);
  }
  assert.throws(() => calculateTextBlock({ pages: 200, method: "stack", measuredStackSheets: 0, measuredStackThicknessMm: 2 }), RangeError);
  assert.throws(() => calculateTextBlock({ pages: 200, method: "stack", measuredStackSheets: 10, measuredStackThicknessMm: 0.005 }), RangeError);
  assert.throws(() => calculateTextBlock({ pages: 200, method: "stack", measuredStackSheets: 10, measuredStackThicknessMm: 101 }), RangeError);
  assert.throws(() => calculateTextBlock({ pages: 200, method: "caliper", caliperPerLeafMm: 0.1, allowances: { glueMm: -0.1 } }), RangeError);
  assert.throws(() => calculateTextBlock({ pages: 200, method: "caliper", caliperPerLeafMm: 0.1, allowances: { otherMm: MAX_SPINE_WIDTH_MM } }), RangeError);
  assert.throws(() => calculateTextBlock({ pages: 10_001, method: "caliper", caliperPerLeafMm: 0.1 }), RangeError);
  assert.throws(() => calculateTextBlock({ pages: 200, method: "invalid" as never, caliperPerLeafMm: 0.1 }), RangeError);
});

test("softcover wrap geometry reports artwork, trim, panels, folds, and safe areas", () => {
  const wrap = calculateSoftcoverWrap({
    trimWidthMm: 150,
    trimHeightMm: 220,
    spineWidthMm: 20,
    bleedMm: 3,
    safeInsetMm: 5,
  });
  assert.equal(wrap.flatTrimWidthMm, 320);
  assert.equal(wrap.flatTrimHeightMm, 220);
  assert.equal(wrap.artworkWidthMm, 326);
  assert.equal(wrap.artworkHeightMm, 226);
  assert.deepEqual(wrap.trimBoundary, { xMm: 3, yMm: 3, widthMm: 320, heightMm: 220 });
  assert.deepEqual(wrap.backCover, { xMm: 3, yMm: 3, widthMm: 150, heightMm: 220 });
  assert.deepEqual(wrap.spine, { xMm: 153, yMm: 3, widthMm: 20, heightMm: 220 });
  assert.deepEqual(wrap.frontCover, { xMm: 173, yMm: 3, widthMm: 150, heightMm: 220 });
  assert.deepEqual(wrap.foldPositionsMm, [153, 173]);
  assert.deepEqual(wrap.safeArea, {
    backCover: { xMm: 8, yMm: 8, widthMm: 140, heightMm: 210 },
    frontCover: { xMm: 178, yMm: 8, widthMm: 140, heightMm: 210 },
  });
  assert.deepEqual(calculateSoftcoverWrap({ trimWidthMm: 148, trimHeightMm: 210, spineWidthMm: 0, bleedMm: 0 }).foldPositionsMm, [148, 148]);
});

test("softcover wrap rejects out-of-range dimensions and empty safe areas", () => {
  assert.throws(() => calculateSoftcoverWrap({ trimWidthMm: 29, trimHeightMm: 210, spineWidthMm: 10, bleedMm: 3 }), RangeError);
  assert.throws(() => calculateSoftcoverWrap({ trimWidthMm: 150, trimHeightMm: MAX_TRIM_DIMENSION_MM + 1, spineWidthMm: 10, bleedMm: 3 }), RangeError);
  assert.throws(() => calculateSoftcoverWrap({ trimWidthMm: 150, trimHeightMm: 220, spineWidthMm: -1, bleedMm: 3 }), RangeError);
  assert.throws(() => calculateSoftcoverWrap({ trimWidthMm: 150, trimHeightMm: 220, spineWidthMm: 501, bleedMm: 3 }), RangeError);
  assert.throws(() => calculateSoftcoverWrap({ trimWidthMm: 150, trimHeightMm: 220, spineWidthMm: 10, bleedMm: 101 }), RangeError);
  assert.throws(() => calculateSoftcoverWrap({ trimWidthMm: 150, trimHeightMm: 220, spineWidthMm: 10, bleedMm: 3, safeInsetMm: 75 }), RangeError);
});

test("fold offsets distinguish thin spines, explain below-precision gaps, and collapse zero-width folds", () => {
  const thin = calculateSoftcoverWrap({ trimWidthMm: 150, trimHeightMm: 220, spineWidthMm: 0.0001, bleedMm: 3 });
  assert.equal(formatFoldOffsets(thin, "mm"), "153 mm and 153.0001 mm");
  assert.equal(formatFoldOffsets(thin, "mm", "trim"), "150 mm and 150.0001 mm");
  assert.equal(formatFoldOffsets(thin, "in"), "6.023622 in and 6.023626 in");

  const extremelyThin = calculateSoftcoverWrap({ trimWidthMm: 150, trimHeightMm: 220, spineWidthMm: 1e-9, bleedMm: 3 });
  assert.equal(formatFoldOffsets(extremelyThin, "mm"), "153 mm and 153 mm. The fold separation is below the displayed precision of 0.000001 mm");

  const zero = calculateSoftcoverWrap({ trimWidthMm: 150, trimHeightMm: 220, spineWidthMm: 0, bleedMm: 3 });
  assert.equal(formatFoldOffsets(zero, "mm"), "153 mm");
});

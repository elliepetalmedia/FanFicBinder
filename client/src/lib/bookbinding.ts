import { calculateReading, formatNumber, MAX_WORD_COUNT } from "./readingCalculator";

export const MAX_PUBLICATION_PAGES = 10_000_000;
export const MAX_SIGNATURE_PLANNING_PAGES = 40_000;
export const MAX_SIGNATURE_COUNT = 10_000;
export const MAX_SIGNATURE_SHEETS = 128;
export const MAX_COPIES = 10_000;
export const MAX_EXTRA_SHEETS = 1_000_000;
export const MAX_PACK_SIZE = 1_000_000;
export const MAX_TRIM_DIMENSION_MM = 1_000;
export const MAX_SPINE_WIDTH_MM = 500;
export const MAX_BLEED_MM = 100;
export const MAX_SAFE_INSET_MM = 100;
export const MAX_MONEY_INPUT = 1_000_000;
export const MAX_MONEY_TOTAL = 1_000_000_000_000;
export const MIN_PAPER_CALIPER_MM = 0.001;
export const MAX_PAPER_CALIPER_MM = 10;

export const LENGTH_UNITS = ["mm", "cm", "in"] as const;
export type LengthUnit = (typeof LENGTH_UNITS)[number];

const MILLIMETERS_PER_UNIT: Record<LengthUnit, number> = { mm: 1, cm: 10, in: 25.4 };

export function convertLength(value: number, from: LengthUnit, to: LengthUnit): number {
  assertFiniteRange("Length", value, 0, Number.MAX_SAFE_INTEGER);
  if (!LENGTH_UNITS.includes(from) || !LENGTH_UNITS.includes(to)) throw new RangeError("Choose millimeters, centimeters, or inches.");
  return value * MILLIMETERS_PER_UNIT[from] / MILLIMETERS_PER_UNIT[to];
}

export function millimetersToUnit(valueMm: number, unit: LengthUnit): number {
  return convertLength(valueMm, "mm", unit);
}

export interface TrimSizePreset {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  source: "ISO 216" | "IngramSpark trim-size matrix" | "U.S. Letter paper size";
}

export const TRIM_SIZE_PRESETS: readonly TrimSizePreset[] = [
  { id: "a5", label: "A5 · 148 × 210 mm", widthMm: 148, heightMm: 210, source: "ISO 216" },
  { id: "a6", label: "A6 · 105 × 148 mm", widthMm: 105, heightMm: 148, source: "ISO 216" },
  { id: "half-letter", label: "Half Letter · 5.5 × 8.5 in", widthMm: 5.5 * 25.4, heightMm: 8.5 * 25.4, source: "IngramSpark trim-size matrix" },
  { id: "5x8", label: "5 × 8 in", widthMm: 5 * 25.4, heightMm: 8 * 25.4, source: "IngramSpark trim-size matrix" },
  { id: "5.5x8.5", label: "5.5 × 8.5 in", widthMm: 5.5 * 25.4, heightMm: 8.5 * 25.4, source: "IngramSpark trim-size matrix" },
  { id: "6x9", label: "6 × 9 in", widthMm: 6 * 25.4, heightMm: 9 * 25.4, source: "IngramSpark trim-size matrix" },
];

function assertFiniteRange(label: string, value: number, min: number, max: number): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${label} must be a finite number from ${formatNumber(min)} to ${formatNumber(max)}.`);
  }
}

function assertIntegerRange(label: string, value: number, min: number, max: number): void {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${label} must be a whole number from ${formatNumber(min)} to ${formatNumber(max)}.`);
  }
}

function assertAdditivePages(input: Pick<WordCountPageInput, "frontMatterPages" | "backMatterPages" | "additionalBlankPages">): number {
  const frontMatterPages = input.frontMatterPages ?? 0;
  const backMatterPages = input.backMatterPages ?? 0;
  const additionalBlankPages = input.additionalBlankPages ?? 0;
  assertIntegerRange("Front-matter pages", frontMatterPages, 0, MAX_PUBLICATION_PAGES);
  assertIntegerRange("Back-matter pages", backMatterPages, 0, MAX_PUBLICATION_PAGES);
  assertIntegerRange("Additional blank pages", additionalBlankPages, 0, MAX_PUBLICATION_PAGES);
  const additions = frontMatterPages + backMatterPages + additionalBlankPages;
  assertIntegerRange("Combined additional pages", additions, 0, MAX_PUBLICATION_PAGES);
  return additions;
}

function assertPageCount(pages: number, label = "Publication pages"): void {
  assertIntegerRange(label, pages, 1, MAX_PUBLICATION_PAGES);
}

function leafCountForPages(pages: number): number {
  return Math.ceil(pages / 2);
}

function wholePagesForWords(words: number, wordsPerPage: number): number {
  if (words === 0) return 0;
  const { numerator, denominator } = decimalRatio(wordsPerPage);
  const scaledWords = BigInt(words) * denominator;
  return Number((scaledWords + numerator - BigInt(1)) / numerator);
}

export interface WordCountPageInput {
  words: number;
  wordsPerPage: number;
  frontMatterPages?: number;
  backMatterPages?: number;
  additionalBlankPages?: number;
}

export interface PageCountEstimate {
  contentPages: number;
  publicationPages: number;
  leafCount: number;
}

export function calculateWordCountPages(input: WordCountPageInput): PageCountEstimate {
  assertIntegerRange("Word count", input.words, 0, MAX_WORD_COUNT);
  assertFiniteRange("Words per page", input.wordsPerPage, 1, 2_000);
  const additions = assertAdditivePages(input);
  const contentPages = wholePagesForWords(input.words, input.wordsPerPage);
  const publicationPages = contentPages + additions;
  assertIntegerRange("Publication pages", publicationPages, 0, MAX_PUBLICATION_PAGES);
  return { contentPages, publicationPages, leafCount: leafCountForPages(publicationPages) };
}

export interface PageCountRange {
  minimum: PageCountEstimate;
  maximum: PageCountEstimate;
  lowerWordsPerPage: number;
  upperWordsPerPage: number;
}

export interface WordCountPageRangeInput {
  words: number;
  lowerWordsPerPage?: number;
  upperWordsPerPage?: number;
  frontMatterPages?: number;
  backMatterPages?: number;
  additionalBlankPages?: number;
}

/** Uses the Reading Calculator's established 250–300 words-per-page estimates. */
export function calculateWordCountPageRange(input: WordCountPageRangeInput): PageCountRange {
  const lowerWordsPerPage = input.lowerWordsPerPage ?? 250;
  const upperWordsPerPage = input.upperWordsPerPage ?? 300;
  assertFiniteRange("Lower words per page", lowerWordsPerPage, 1, 2_000);
  assertFiniteRange("Upper words per page", upperWordsPerPage, 1, 2_000);
  if (lowerWordsPerPage > upperWordsPerPage) throw new RangeError("The lower words-per-page value must not exceed the upper value.");
  const additions = assertAdditivePages(input);
  const minimumContentPages = lowerWordsPerPage === 250 && upperWordsPerPage === 300
    ? calculateReading({ words: input.words, readingWpm: 250, dailyMinutes: 30 }).pagesMin
    : calculateWordCountPages({ words: input.words, wordsPerPage: upperWordsPerPage }).contentPages;
  const maximumContentPages = lowerWordsPerPage === 250 && upperWordsPerPage === 300
    ? calculateReading({ words: input.words, readingWpm: 250, dailyMinutes: 30 }).pagesMax
    : calculateWordCountPages({ words: input.words, wordsPerPage: lowerWordsPerPage }).contentPages;
  const minimum = minimumContentPages + additions;
  const maximum = maximumContentPages + additions;
  assertIntegerRange("Publication pages", maximum, 0, MAX_PUBLICATION_PAGES);
  return {
    minimum: { contentPages: minimumContentPages, publicationPages: minimum, leafCount: leafCountForPages(minimum) },
    maximum: { contentPages: maximumContentPages, publicationPages: maximum, leafCount: leafCountForPages(maximum) },
    lowerWordsPerPage,
    upperWordsPerPage,
  };
}

export interface KnownPageCount {
  publicationPages: number;
  leafCount: number;
}

export function calculateKnownPageCount(pages: number): KnownPageCount {
  assertPageCount(pages);
  return { publicationPages: pages, leafCount: leafCountForPages(pages) };
}

export type SignatureMode = "fixed" | "balanced";

export interface SignaturePlanInput {
  pages: number;
  mode: SignatureMode;
  preferredSheetsPerSignature: number;
  minimumSheetsPerSignature?: number;
  maximumSheetsPerSignature?: number;
  copies?: number;
  extraSheets?: number;
  wastePercent?: number;
  packSize?: number;
  packPrice?: number;
  sheetPrice?: number;
}

export interface SignatureScheduleRow {
  number: number;
  sheets: number;
  pageCapacity: number;
  readingPageStart: number;
  readingPageEnd: number;
  blankPages: number;
  cumulativeReadingPageEnd: number;
}

export interface SignaturePlan {
  publicationPages: number;
  mode: SignatureMode;
  signatures: SignatureScheduleRow[];
  signatureCount: number;
  totalFoldedSheets: number;
  totalPageCapacity: number;
  blankPages: number;
  minimumConstraintExtraSheets: number;
  minimumConstraintExtraBlankPages: number;
  requiredParentSheets: number;
  copies: number;
  extraSheets: number;
  wasteAllowanceSheets: number;
  plannedPaperSheets: number;
  packSize: number | null;
  packsRequired: number | null;
  paperConsumedCost: number | null;
  packsPurchasedCost: number | null;
}

function validateSignatureInput(input: SignaturePlanInput) {
  assertPageCount(input.pages, "Publication pages for signature planning");
  assertIntegerRange("Publication pages for signature planning", input.pages, 1, MAX_SIGNATURE_PLANNING_PAGES);
  if (input.mode !== "fixed" && input.mode !== "balanced") throw new RangeError("Choose fixed-size or balanced signatures.");
  assertIntegerRange("Preferred sheets per signature", input.preferredSheetsPerSignature, 1, MAX_SIGNATURE_SHEETS);
  const minimum = input.minimumSheetsPerSignature ?? 1;
  const maximum = input.maximumSheetsPerSignature ?? input.preferredSheetsPerSignature;
  assertIntegerRange("Minimum sheets per signature", minimum, 1, MAX_SIGNATURE_SHEETS);
  assertIntegerRange("Maximum sheets per signature", maximum, 1, MAX_SIGNATURE_SHEETS);
  if (minimum > maximum || input.preferredSheetsPerSignature < minimum || input.preferredSheetsPerSignature > maximum) {
    throw new RangeError("Choose minimum, preferred, and maximum signature sizes in ascending order.");
  }
  const copies = input.copies ?? 1;
  const extraSheets = input.extraSheets ?? 0;
  const wastePercent = input.wastePercent ?? 0;
  assertIntegerRange("Number of copies", copies, 1, MAX_COPIES);
  assertIntegerRange("Extra sheets", extraSheets, 0, MAX_EXTRA_SHEETS);
  assertFiniteRange("Waste allowance", wastePercent, 0, 100);
  if (input.packSize !== undefined) assertIntegerRange("Sheets per pack", input.packSize, 1, MAX_PACK_SIZE);
  if (input.packPrice !== undefined) assertFiniteRange("Price per pack", input.packPrice, 0, MAX_MONEY_INPUT);
  if (input.sheetPrice !== undefined) assertFiniteRange("Price per sheet", input.sheetPrice, 0, MAX_MONEY_INPUT);
  if (input.packPrice !== undefined && input.packSize === undefined) throw new RangeError("Enter the pack size to estimate the cost of whole packs.");
  return { minimum, maximum, copies, extraSheets, wastePercent };
}

function balancedSheetCounts(totalSheets: number, preferred: number, minimum: number, maximum: number): number[] {
  const minimumCount = Math.ceil(totalSheets / maximum);
  const maximumCount = Math.floor(totalSheets / minimum);
  if (minimumCount > maximumCount) throw new RangeError("These signature size limits cannot hold the required folded sheets.");
  const preferredCount = Math.round(totalSheets / preferred);
  const signatureCount = Math.min(maximumCount, Math.max(minimumCount, preferredCount));
  const baseSheets = Math.floor(totalSheets / signatureCount);
  const largerSignatures = totalSheets % signatureCount;
  const sheetCounts = Array.from({ length: signatureCount }, (_, index) => baseSheets + (index < largerSignatures ? 1 : 0));
  if (sheetCounts.some((sheets) => sheets < minimum || sheets > maximum)) {
    throw new RangeError("Could not create a valid balanced signature schedule for these limits.");
  }
  return sheetCounts;
}

function roundMoneyProduct(unitPrice: number, quantity: number, divisor = 1): number {
  if (!Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isSafeInteger(quantity) || quantity < 0 || !Number.isSafeInteger(divisor) || divisor < 1) {
    throw new RangeError(`Calculated paper cost must be no more than ${formatNumber(MAX_MONEY_TOTAL, 2)}.`);
  }
  const { numerator, denominator } = decimalRatio(unitPrice);
  const resultDenominator = denominator * BigInt(divisor);
  const centsNumerator = numerator * BigInt(quantity) * BigInt(100);
  const roundedCents = (centsNumerator + resultDenominator / BigInt(2)) / resultDenominator;
  if (roundedCents > BigInt(MAX_MONEY_TOTAL) * BigInt(100)) {
    throw new RangeError(`Calculated paper cost must be no more than ${formatNumber(MAX_MONEY_TOTAL, 2)}.`);
  }
  return Number(roundedCents) / 100;
}

function decimalRatio(value: number): { numerator: bigint; denominator: bigint } {
  const [mantissa, exponentText] = value.toString().toLowerCase().split("e");
  const exponent = exponentText ? Number(exponentText) : 0;
  const [whole, fraction = ""] = mantissa.split(".");
  const numerator = BigInt(`${whole}${fraction}`);
  const scale = fraction.length - exponent;
  return scale <= 0
    ? { numerator: numerator * powerOfTen(-scale), denominator: BigInt(1) }
    : { numerator, denominator: powerOfTen(scale) };
}

function powerOfTen(power: number): bigint {
  return BigInt(`1${"0".repeat(power)}`);
}

function ceilPercentOf(value: number, percent: number): number {
  const { numerator, denominator } = decimalRatio(percent);
  const scaledNumerator = BigInt(value) * numerator;
  const scaledDenominator = denominator * BigInt(100);
  return Number((scaledNumerator + scaledDenominator - BigInt(1)) / scaledDenominator);
}

function signatureSheetCounts(input: SignaturePlanInput, minimum: number, maximum: number): { sheetCounts: number[]; minimumConstraintExtraSheets: number } {
  const requiredSheets = Math.ceil(input.pages / 4);
  if (input.mode === "fixed") {
    const signatureCapacity = input.preferredSheetsPerSignature * 4;
    const count = Math.ceil(input.pages / signatureCapacity);
    if (count > MAX_SIGNATURE_COUNT) throw new RangeError(`This plan exceeds the ${formatNumber(MAX_SIGNATURE_COUNT)}-signature limit.`);
    return {
      sheetCounts: Array.from({ length: count }, () => input.preferredSheetsPerSignature),
      minimumConstraintExtraSheets: 0,
    };
  }

  for (let totalSheets = requiredSheets; totalSheets <= requiredSheets + maximum - 1; totalSheets += 1) {
    const minimumCount = Math.ceil(totalSheets / maximum);
    const maximumCount = Math.floor(totalSheets / minimum);
    if (minimumCount <= maximumCount) {
      const sheetCounts = balancedSheetCounts(totalSheets, input.preferredSheetsPerSignature, minimum, maximum);
      if (sheetCounts.length > MAX_SIGNATURE_COUNT) throw new RangeError(`This plan exceeds the ${formatNumber(MAX_SIGNATURE_COUNT)}-signature limit.`);
      return {
        sheetCounts,
        minimumConstraintExtraSheets: totalSheets - requiredSheets,
      };
    }
  }
  throw new RangeError("These signature size limits cannot produce a valid plan.");
}

export function planSignatures(input: SignaturePlanInput): SignaturePlan {
  const { minimum, maximum, copies, extraSheets, wastePercent } = validateSignatureInput(input);
  const { sheetCounts, minimumConstraintExtraSheets } = signatureSheetCounts(input, minimum, maximum);
  const totalFoldedSheets = sheetCounts.reduce((total, sheets) => total + sheets, 0);
  const totalPageCapacity = totalFoldedSheets * 4;
  const blankPages = totalPageCapacity - input.pages;
  const signatures: SignatureScheduleRow[] = [];
  let cumulativeCapacity = 0;
  let cumulativeReadingPageEnd = 0;
  sheetCounts.forEach((sheets, index) => {
    const pageCapacity = sheets * 4;
    const readingPageStart = Math.min(input.pages + 1, cumulativeCapacity + 1);
    cumulativeCapacity += pageCapacity;
    const readingPageEnd = Math.min(input.pages, cumulativeCapacity);
    const assignedPages = Math.max(0, readingPageEnd - readingPageStart + 1);
    const row = {
      number: index + 1,
      sheets,
      pageCapacity,
      readingPageStart,
      readingPageEnd: assignedPages ? readingPageEnd : 0,
      blankPages: pageCapacity - assignedPages,
      cumulativeReadingPageEnd: assignedPages ? readingPageEnd : cumulativeReadingPageEnd,
    };
    cumulativeReadingPageEnd = row.cumulativeReadingPageEnd;
    signatures.push(row);
  });

  const requiredParentSheets = totalFoldedSheets * copies;
  const wasteAllowanceSheets = ceilPercentOf(requiredParentSheets, wastePercent);
  const plannedPaperSheets = requiredParentSheets + extraSheets + wasteAllowanceSheets;
  const packSize = input.packSize ?? null;
  const packsRequired = packSize === null ? null : Math.ceil(plannedPaperSheets / packSize);
  return {
    publicationPages: input.pages,
    mode: input.mode,
    signatures,
    signatureCount: sheetCounts.length,
    totalFoldedSheets,
    totalPageCapacity,
    blankPages,
    minimumConstraintExtraSheets,
    minimumConstraintExtraBlankPages: minimumConstraintExtraSheets * 4,
    requiredParentSheets,
    copies,
    extraSheets,
    wasteAllowanceSheets,
    plannedPaperSheets,
    packSize,
    packsRequired,
    paperConsumedCost: input.sheetPrice !== undefined
      ? roundMoneyProduct(input.sheetPrice, plannedPaperSheets)
      : input.packPrice !== undefined && packSize !== null
        ? roundMoneyProduct(input.packPrice, plannedPaperSheets, packSize)
        : null,
    packsPurchasedCost: input.packPrice === undefined || packsRequired === null ? null : roundMoneyProduct(input.packPrice, packsRequired),
  };
}

export interface BindingAllowances {
  glueMm?: number;
  sewingMm?: number;
  endpaperMm?: number;
  otherMm?: number;
}

export type TextBlockInput = {
  pages: number;
  method: "caliper";
  caliperPerLeafMm: number;
  allowances?: BindingAllowances;
} | {
  pages: number;
  method: "stack";
  measuredStackSheets: number;
  measuredStackThicknessMm: number;
  allowances?: BindingAllowances;
};

export interface TextBlockEstimate {
  pages: number;
  leafCount: number;
  caliperPerLeafMm: number;
  textBlockThicknessMm: number;
  allowanceMm: number;
  designSpineWidthMm: number;
}

function sumAllowances(allowances: BindingAllowances = {}): number {
  const items = [
    ["Glue allowance", allowances.glueMm ?? 0],
    ["Sewing-swell allowance", allowances.sewingMm ?? 0],
    ["Endpaper allowance", allowances.endpaperMm ?? 0],
    ["Other binding allowance", allowances.otherMm ?? 0],
  ] as const;
  let total = 0;
  for (const [label, value] of items) {
    assertFiniteRange(label, value, 0, MAX_SPINE_WIDTH_MM);
    total += value;
  }
  assertFiniteRange("Combined binding allowance", total, 0, MAX_SPINE_WIDTH_MM);
  return total;
}

export function calculateTextBlock(input: TextBlockInput): TextBlockEstimate {
  if (input.method !== "caliper" && input.method !== "stack") throw new RangeError("Choose measured caliper or measured stack thickness.");
  assertPageCount(input.pages);
  const leaves = leafCountForPages(input.pages);
  const caliperPerLeafMm = input.method === "caliper"
    ? input.caliperPerLeafMm
    : (() => {
      assertIntegerRange("Measured paper sheets", input.measuredStackSheets, 1, MAX_PUBLICATION_PAGES);
      assertFiniteRange("Measured paper-stack thickness", input.measuredStackThicknessMm, MIN_PAPER_CALIPER_MM, MAX_SPINE_WIDTH_MM);
      return input.measuredStackThicknessMm / input.measuredStackSheets;
    })();
  assertFiniteRange("Paper caliper per leaf", caliperPerLeafMm, MIN_PAPER_CALIPER_MM, MAX_PAPER_CALIPER_MM);
  const textBlockThicknessMm = leaves * caliperPerLeafMm;
  assertFiniteRange("Text-block thickness", textBlockThicknessMm, MIN_PAPER_CALIPER_MM, MAX_SPINE_WIDTH_MM);
  const allowanceMm = sumAllowances(input.allowances);
  const designSpineWidthMm = textBlockThicknessMm + allowanceMm;
  assertFiniteRange("Design spine width", designSpineWidthMm, MIN_PAPER_CALIPER_MM, MAX_SPINE_WIDTH_MM);
  return { pages: input.pages, leafCount: leaves, caliperPerLeafMm, textBlockThicknessMm, allowanceMm, designSpineWidthMm };
}

export interface CoverPanelGeometry {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

export interface SoftcoverWrapGeometry {
  trimWidthMm: number;
  trimHeightMm: number;
  spineWidthMm: number;
  bleedMm: number;
  safeInsetMm: number;
  flatTrimWidthMm: number;
  flatTrimHeightMm: number;
  artworkWidthMm: number;
  artworkHeightMm: number;
  trimBoundary: CoverPanelGeometry;
  backCover: CoverPanelGeometry;
  spine: CoverPanelGeometry;
  frontCover: CoverPanelGeometry;
  foldPositionsMm: [number, number];
  safeArea: { backCover: CoverPanelGeometry; frontCover: CoverPanelGeometry };
}

export interface SoftcoverWrapInput {
  trimWidthMm: number;
  trimHeightMm: number;
  spineWidthMm: number;
  bleedMm: number;
  safeInsetMm?: number;
}

export function calculateSoftcoverWrap(input: SoftcoverWrapInput): SoftcoverWrapGeometry {
  assertFiniteRange("Trim width", input.trimWidthMm, 30, MAX_TRIM_DIMENSION_MM);
  assertFiniteRange("Trim height", input.trimHeightMm, 30, MAX_TRIM_DIMENSION_MM);
  assertFiniteRange("Spine width", input.spineWidthMm, 0, MAX_SPINE_WIDTH_MM);
  assertFiniteRange("Bleed per outer edge", input.bleedMm, 0, MAX_BLEED_MM);
  const safeInsetMm = input.safeInsetMm ?? 0;
  assertFiniteRange("Safe-area inset", safeInsetMm, 0, MAX_SAFE_INSET_MM);
  if (safeInsetMm * 2 >= Math.min(input.trimWidthMm, input.trimHeightMm)) {
    throw new RangeError("The safe-area inset must leave room inside each cover panel.");
  }
  const flatTrimWidthMm = input.trimWidthMm * 2 + input.spineWidthMm;
  const flatTrimHeightMm = input.trimHeightMm;
  const artworkWidthMm = flatTrimWidthMm + input.bleedMm * 2;
  const artworkHeightMm = flatTrimHeightMm + input.bleedMm * 2;
  const yMm = input.bleedMm;
  const backX = input.bleedMm;
  const spineX = backX + input.trimWidthMm;
  const frontX = spineX + input.spineWidthMm;
  const panel: (xMm: number) => CoverPanelGeometry = (xMm) => ({ xMm, yMm, widthMm: input.trimWidthMm, heightMm: input.trimHeightMm });
  return {
    trimWidthMm: input.trimWidthMm,
    trimHeightMm: input.trimHeightMm,
    spineWidthMm: input.spineWidthMm,
    bleedMm: input.bleedMm,
    safeInsetMm,
    flatTrimWidthMm,
    flatTrimHeightMm,
    artworkWidthMm,
    artworkHeightMm,
    trimBoundary: { xMm: input.bleedMm, yMm: input.bleedMm, widthMm: flatTrimWidthMm, heightMm: flatTrimHeightMm },
    backCover: panel(backX),
    spine: { xMm: spineX, yMm, widthMm: input.spineWidthMm, heightMm: input.trimHeightMm },
    frontCover: panel(frontX),
    foldPositionsMm: [spineX, frontX],
    safeArea: {
      backCover: { xMm: backX + safeInsetMm, yMm: yMm + safeInsetMm, widthMm: input.trimWidthMm - safeInsetMm * 2, heightMm: input.trimHeightMm - safeInsetMm * 2 },
      frontCover: { xMm: frontX + safeInsetMm, yMm: yMm + safeInsetMm, widthMm: input.trimWidthMm - safeInsetMm * 2, heightMm: input.trimHeightMm - safeInsetMm * 2 },
    },
  };
}

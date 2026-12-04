import { useEffect, useState, type ReactNode } from "react";
import { BookOpen, Layers3, Ruler, Scissors } from "lucide-react";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { Button } from "@/components/ui/button";
import { SoftcoverWrapDiagram } from "@/components/reading/SoftcoverWrapDiagram";
import {
  Advanced, CalculatorLayout, Choice, NextCalculator, NumberField, Results,
  controlClass, fieldValue, fieldsClass, range, tryPlan, useCalculatorActivity, whole,
  type PlanResult, type ResultRow,
} from "@/components/reading/BookbindingControls";
import { useSEO } from "@/hooks/useSEO";
import { seoRoutes, type SeoRoute } from "@/lib/seo";
import { MAX_WORD_COUNT, formatNumber, type NumericInputOptions } from "@/lib/readingCalculator";
import {
  calculateKnownPageCount, calculateSignatureBudget, calculateSignatureSchedule, calculateSoftcoverWrap, calculateTextBlock, calculateWordCountPageRange,
  calculateWordCountPages, convertLength, formatPaperCost, LENGTH_UNITS, MAX_BLEED_MM, MAX_COPIES, MAX_EXTRA_SHEETS, MAX_MONEY_INPUT,
  MAX_PACK_SIZE, MAX_PAPER_CALIPER_MM, MAX_PUBLICATION_PAGES, MAX_SAFE_INSET_MM, MAX_SIGNATURE_PLANNING_PAGES, MAX_SIGNATURE_SHEETS,
  MAX_SPINE_WIDTH_MM, MAX_TRIM_DIMENSION_MM, MIN_PAPER_CALIPER_MM, TRIM_SIZE_PRESETS,
} from "@/lib/bookbinding";
import { formatFoldOffsets } from "@/lib/bookbindingFormatting";
import { consumeBookbindingHandoff, storeBookbindingHandoff } from "@/lib/bookbindingHandoff";
import type { BookbindingCalculatorId } from "@/lib/bookbindingAnalytics";

const hub = seoRoutes.bookbindingCalculators;
const pages = seoRoutes.wordCountToPages;
const signature = seoRoutes.bookbindingSignatureCalculator;
const spine = seoRoutes.bookSpineCalculator;
const cover = seoRoutes.bookCoverSizeCalculator;
const steps = [
  { id: "pages", route: pages, icon: BookOpen, guide: "Start from a word count or the actual page count of your typeset book." },
  { id: "signature", route: signature, icon: Layers3, guide: "Group pages into folded signatures and budget paper for your copies." },
  { id: "spine", route: spine, icon: Ruler, guide: "Use the final page count and your paper’s measured thickness to estimate the spine." },
  { id: "cover", route: cover, icon: Scissors, guide: "Calculate the front, spine, back, and outer bleed of a flat softcover wrap." },
] as const;

function BookbindingPage({ route, calculator, children }: { route: SeoRoute; calculator: BookbindingCalculatorId; children: ReactNode }) {
  useSEO(route);
  return <PublicPageShell route={route} title={route.navLabel} eyebrow="Bookbinding Calculators" description={route.description}>
    {children}
    <PublicSection title="Continue planning your book">
      <ul className="grid gap-x-4 sm:grid-cols-2">
        <li><NextCalculator path={hub.path} calculator={calculator}>Bookbinding Calculators hub</NextCalculator></li>
        {steps.filter(({ id }) => id !== calculator).map((item) => <li key={item.id}>
          <NextCalculator path={item.route.path} calculator={calculator}>{item.route.navLabel}</NextCalculator>
        </li>)}
      </ul>
    </PublicSection>
  </PublicPageShell>;
}

export function BookbindingCalculators() {
  useSEO(hub);
  return <PublicPageShell route={hub} title={hub.navLabel} eyebrow="Print Planning" description={hub.description}>
    <PublicSection title="From word count to cover dimensions">
      <p>Start with what you know. If your book is already laid out, bring its actual page count directly to the signature planner. If you have a measured spine, go straight to the softcover calculator.</p>
      <ol className="grid gap-3 sm:grid-cols-2">
        {steps.map(({ id, route, icon: Icon, guide }) => <li key={id} className="min-w-0 rounded-xl border border-border bg-card p-4">
          <Icon aria-hidden="true" className="size-5 text-primary" />
          <h3 className="font-serif text-xl font-bold"><NextCalculator path={route.path} calculator="hub">{route.navLabel}</NextCalculator></h3>
          <p className="text-sm text-muted-foreground">{guide}</p>
        </li>)}
      </ol>
    </PublicSection>
    <PublicSection title="A worked fanbinding plan">
      <p>Suppose your typeset story has 250 publication pages. A balanced plan uses 63 folded sheets for 252 page positions, leaving 2 positions blank. At 0.10 mm per leaf, the padded 126-leaf block is about 12.6 mm thick before any binding allowance. Use the actual padded page count when those blanks will be bound into the book.</p>
      <p>For a 150 × 220 mm softcover with a measured 20 mm spine, the trimmed wrap is 320 × 220 mm. Add 3 mm of outer bleed for artwork measuring 326 × 226 mm.</p>
    </PublicSection>
    <PublicSection title="Pages, leaves, sheets, and signatures">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {[
          ["Printed page", "One side of a leaf. Publication page counts can include intentionally blank sides."],
          ["Leaf", "A physical piece of paper in the bound book with two sides."],
          ["Folded sheet", "One sheet folded in half makes two leaves and four finished page positions."],
          ["Signature", "A group of folded sheets gathered for binding."],
          ["Trim size", "The width and height of a finished page after cutting."],
          ["Text-block thickness", "The thickness of the page block before construction-specific allowances."],
          ["Spine width", "The design width of the spine for the chosen binding construction."],
          ["Grammage and caliper", "Grammage measures mass per area in gsm. Caliper measures thickness. Stocks with the same gsm can have different calipers."],
        ].map(([term, definition]) => <div key={term}><dt className="font-semibold">{term}</dt><dd className="text-sm text-muted-foreground">{definition}</dd></div>)}
      </dl>
    </PublicSection>
    <PublicSection title="Planning before you print">
      <p>Use the estimates to budget materials, then check the actual typeset page count, test-fold your paper, and measure a mock-up. Printer margins, grain direction, sewing swell, compression, and final trimming can affect the project.</p>
      <p>The tools calculate in your browser from the numbers you provide. You can copy a summary or send a selected planning value to the next calculator in this tab.</p>
      <NextCalculator path={seoRoutes.readingCalculator.path} calculator="hub">Estimate reading time and pace</NextCalculator>
    </PublicSection>
  </PublicPageShell>;
}

const count = (label: string, max: number, min = 1, optional = false): NumericInputOptions =>
  ({ label, min, max, optional, integer: true, thousands: true });
const decimal = (label: string, max: number, min = 0, optional = false): NumericInputOptions =>
  ({ label, min, max, optional });
const wordsInput = count("Total word count", MAX_WORD_COUNT, 0);
const frontInput = count("Front-matter pages", MAX_PUBLICATION_PAGES, 0, true);
const backInput = count("Back-matter pages", MAX_PUBLICATION_PAGES, 0, true);
const blankInput = count("Additional blank pages", MAX_PUBLICATION_PAGES, 0, true);
const densityInput = decimal("Words per page", 2000, 1);
const knownInput = count("Actual typeset pages", MAX_PUBLICATION_PAGES);
const pageDraft = { words: "", known: "", density: "275", lower: "250", upper: "300", front: "", back: "", blanks: "" };

export function WordCountToPages() {
  const [mode, setMode] = useState<"estimate" | "known">("estimate");
  const [density, setDensity] = useState<"range" | "single">("range");
  const [draft, setDraft] = useState(pageDraft);
  const output = tryPlan(() => {
    if (mode === "known") {
      const count = fieldValue(draft.known, knownInput)!;
      const result = calculateKnownPageCount(count);
      return {
        low: result.publicationPages, high: result.publicationPages,
        plan: {
          rows: [["Actual publication pages", whole(result.publicationPages)], ["Physical leaves", whole(result.leafCount)]],
          inputs: [["Actual typeset page count", whole(count)]],
          notes: ["This count should already include front matter, back matter, and any typeset blanks. An odd final page count still occupies a whole leaf."],
        } satisfies PlanResult,
      };
    }
    const words = fieldValue(draft.words, wordsInput)!;
    const frontMatterPages = fieldValue(draft.front, frontInput) ?? 0;
    const backMatterPages = fieldValue(draft.back, backInput) ?? 0;
    const additionalBlankPages = fieldValue(draft.blanks, blankInput) ?? 0;
    const base = { words, frontMatterPages, backMatterPages, additionalBlankPages };
    const lower = density === "single" ? fieldValue(draft.density, densityInput)! : fieldValue(draft.lower, { ...densityInput, label: "Lower words per page" })!;
    const upper = density === "single" ? lower : fieldValue(draft.upper, { ...densityInput, label: "Upper words per page" })!;
    const single = density === "single" ? calculateWordCountPages({ ...base, wordsPerPage: lower }) : null;
    const { minimum, maximum } = single ? { minimum: single, maximum: single }
      : calculateWordCountPageRange({ ...base, lowerWordsPerPage: lower, upperWordsPerPage: upper });
    return {
      low: minimum.publicationPages, high: maximum.publicationPages,
      plan: {
        rows: [
          ["Estimated publication pages", range(minimum.publicationPages, maximum.publicationPages)],
          ["Estimated content pages", range(minimum.contentPages, maximum.contentPages)],
          ["Estimated physical leaves", range(minimum.leafCount, maximum.leafCount)],
        ],
        inputs: [
          ["Word count", whole(words)], ["Words per page", lower === upper ? formatNumber(lower, 6) : `${formatNumber(lower, 6)}–${formatNumber(upper, 6)}`], ["Front-matter pages", whole(frontMatterPages)],
          ["Back-matter pages", whole(backMatterPages)], ["Additional blank pages", whole(additionalBlankPages)],
        ],
        notes: ["Content pages round up at each density. Front matter, back matter, and added blanks are then included. Leaves round up from half the total.",
          "Type, margins, chapter starts, illustrations, and dialogue affect pagination. Use the actual typeset count when available."],
      } satisfies PlanResult,
    };
  });
  const begin = useCalculatorActivity("pages", Boolean(output.value));
  function field(key: keyof typeof pageDraft, options: NumericInputOptions, hint?: string) {
    return <NumberField key={key} options={options} hint={hint} value={draft[key]} onChange={(value) => {
      begin();
      setDraft((previous) => ({ ...previous, [key]: value }));
    }} />;
  }
  const next = output.value ? Array.from(new Set([output.value.low, output.value.high])).filter((value) => value > 0 && value <= MAX_SIGNATURE_PLANNING_PAGES) : [];
  return <BookbindingPage route={pages} calculator="pages">
    <CalculatorLayout heading="Enter your page estimate" editor={<>
      <Choice label="Starting point" value={mode} onChange={(value) => { begin(); setMode(value === "known" ? "known" : "estimate"); }}>
        <option value="estimate">Estimate from word count</option><option value="known">Use actual typeset pages</option>
      </Choice>
      {mode === "known" ? field("known", knownInput, "Include all pages already in the layout, including blanks.") : <>
        {field("words", wordsInput, "Use the total words you plan to print.")}
        <Choice label="Words-per-page assumption" value={density} onChange={(value) => { begin(); setDensity(value === "single" ? "single" : "range"); }}>
          <option value="range">Estimate a range</option><option value="single">Use one value</option>
        </Choice>
        {density === "single" ? field("density", densityInput) : <div className={fieldsClass}>
          {field("lower", { ...densityInput, label: "Lower words per page" })}
          {field("upper", { ...densityInput, label: "Upper words per page" })}
        </div>}
        <Advanced title="Add front matter, back matter, or blanks">
          <div className={fieldsClass}>{field("front", frontInput)}{field("back", backInput)}{field("blanks", blankInput)}</div>
        </Advanced>
      </>}
      <Button type="button" variant="outline" className="min-h-11" onClick={() => {
        begin(); setMode("estimate"); setDensity("range"); setDraft({ ...pageDraft, words: "120000" });
      }}>Load worked example</Button>
    </>}>
      <Results title="Page and leaf count" path={pages.path} calculator="pages" plan={output.value?.plan ?? null}
        placeholder="Enter a word count or actual page count to see your results."
        error={(mode === "known" ? draft.known : draft.words).trim() ? output.error : ""}>
        {next.length > 0 && <ul>{next.map((publicationPages) => <li key={publicationPages}>
          <NextCalculator path={signature.path} calculator="pages" onActivate={() => storeBookbindingHandoff({
            destination: "signature", publicationPages, source: mode === "known" ? "known" : "estimated",
          })}>Plan signatures for {whole(publicationPages)} pages</NextCalculator>
        </li>)}</ul>}
      </Results>
    </CalculatorLayout>
    <PublicSection title="Estimate the physical length of a printed book">
      <p>Divide the word count by the assumed words per page and round up. Add material you plan to include separately, such as a title page or endnotes. Two page positions fit on one leaf, so a 401-page book occupies 201 leaves before signature padding.</p>
      <p>At 300 words per page, a 120,000-word fanfic takes about 400 content pages. At 250 words per page, it takes about 480. Use the lower words-per-page assumption for the longer estimate.</p>
      <NextCalculator path={seoRoutes.readingCalculator.path} calculator="pages">Estimate reading duration and daily pace</NextCalculator>
    </PublicSection>
  </BookbindingPage>;
}

const signatureDraft = { pages: "", preferred: "6", minimum: "", maximum: "", copies: "1",
  extra: "", waste: "", pack: "", packPrice: "", sheetPrice: "" };
const signatureFields = {
  pages: count("Publication pages", MAX_SIGNATURE_PLANNING_PAGES), preferred: count("Preferred sheets per signature", MAX_SIGNATURE_SHEETS),
  minimum: count("Minimum sheets per signature", MAX_SIGNATURE_SHEETS, 1, true), maximum: count("Maximum sheets per signature", MAX_SIGNATURE_SHEETS, 1, true),
  copies: count("Copies to print", MAX_COPIES), extra: count("Extra sheets for this job", MAX_EXTRA_SHEETS, 0, true),
  waste: decimal("Waste percentage", 100, 0, true), pack: count("Sheets per paper pack", MAX_PACK_SIZE, 1, true),
  packPrice: decimal("Price per pack", MAX_MONEY_INPUT, 0, true), sheetPrice: decimal("Cost per sheet", MAX_MONEY_INPUT, 0, true),
} as const;

function Schedule({ plan }: { plan: ReturnType<typeof calculateSignatureSchedule> }) {
  const pageSize = 16;
  const [offset, setOffset] = useState(0);
  const end = Math.min(offset + pageSize, plan.signatures.length);
  return <PublicSection title="Signature schedule">
    <p>This schedule follows reading order. Blank positions here are added at the end of the publication. Arrange pages for your printer or imposition software separately.</p>
    <div className="rounded-xl border border-border bg-card">
      <table className="w-full table-fixed text-left text-sm tabular-nums">
        <caption className="sr-only">Signature schedule from reading pages and folded sheets</caption>
        <thead className="border-b border-border text-muted-foreground">
          <tr><th scope="col" className="w-[22%] p-2 sm:p-3">Signature</th><th scope="col" className="w-[33%] p-2 sm:p-3">Reading pages</th>
            <th scope="col" className="p-2 sm:p-3">Folded sheets</th><th scope="col" className="p-2 sm:p-3">Added blanks</th></tr>
        </thead>
        <tbody className="divide-y divide-border">
          {plan.signatures.slice(offset, end).map((row) => <tr key={row.number}>
            <th scope="row" className="p-2 font-semibold sm:p-3">{whole(row.number)}</th>
            <td className="break-words p-2 sm:p-3">{row.readingPageEnd >= row.readingPageStart
              ? <>{range(row.readingPageStart, row.readingPageEnd)}<small className="block text-muted-foreground">{whole(row.readingPageEnd - row.readingPageStart + 1)} assigned</small></>
              : "None"}</td>
            <td className="p-2 sm:p-3">{row.sheets}<small className="block text-muted-foreground">{row.pageCapacity} page positions</small></td>
            <td className="p-2 sm:p-3">{whole(row.blankPages)}</td>
          </tr>)}
        </tbody>
      </table>
      {plan.signatures.length > pageSize && <div className="flex flex-wrap items-center gap-2 border-t border-border p-3">
        <p aria-live="polite" className="grow text-sm text-muted-foreground">Signatures {whole(offset + 1)}–{whole(end)} of {whole(plan.signatures.length)}</p>
        <Button type="button" variant="outline" disabled={offset === 0} onClick={() => setOffset(offset - pageSize)}>Previous</Button>
        <Button type="button" variant="outline" disabled={end === plan.signatures.length} onClick={() => setOffset(offset + pageSize)}>Next</Button>
      </div>}
    </div>
  </PublicSection>;
}

export function BookbindingSignatureCalculator() {
  const [mode, setMode] = useState<"balanced" | "fixed">("balanced");
  const [source, setSource] = useState<"known" | "estimated">("known");
  const [draft, setDraft] = useState(signatureDraft);
  const [currency, setCurrency] = useState("");
  const [transferred, setTransferred] = useState(false);
  useEffect(() => {
    const value = consumeBookbindingHandoff("signature");
    if (value?.destination === "signature") {
      setDraft((previous) => ({ ...previous, pages: String(value.publicationPages) }));
      setSource(value.source);
      setTransferred(true);
    }
  }, []);
  const read = (key: keyof typeof signatureFields) => fieldValue(draft[key], signatureFields[key]);
  const output = tryPlan(() => {
    const options = {
      pages: read("pages")!, mode, preferredSheetsPerSignature: read("preferred")!,
      minimumSheetsPerSignature: read("minimum"), maximumSheetsPerSignature: read("maximum"),
    };
    const result = calculateSignatureSchedule(options);
    const rows: ResultRow[] = [
      ["Padded publication pages per copy", whole(result.totalPageCapacity)],
      ["Signatures per copy", whole(result.signatureCount)],
      ["Folded sheets per copy", whole(result.totalFoldedSheets)],
      ["Added blank pages per copy", whole(result.blankPages)],
      ["Signature breakdown (count × sheets each)", result.signatureGroups.map(({ sheetsPerSignature, signatureCount }) =>
        `${whole(signatureCount)} × ${whole(sheetsPerSignature)}`).join(" · ")],
    ];
    const inputs: ResultRow[] = [
      [source === "estimated" ? "Estimated publication pages" : "Known publication pages", whole(result.publicationPages)],
      ["Signature method", mode === "fixed" ? "Fixed size" : "Balanced sizes"],
      ["Preferred folded sheets per signature", whole(options.preferredSheetsPerSignature)],
      ["Minimum / maximum sheets", `${options.minimumSheetsPerSignature ?? 1} / ${options.maximumSheetsPerSignature ?? options.preferredSheetsPerSignature}`],
    ];
    const notes = [
      "One parent sheet makes one folded sheet with four finished page positions. The schedule follows reading order.",
    ];
    if (mode === "fixed") notes.unshift(`Every signature contains ${whole(options.preferredSheetsPerSignature)} folded sheets, including the padded final signature.`);
    else if (result.minimumConstraintExtraBlankPages > 0) notes.unshift(`The selected minimum adds ${whole(result.minimumConstraintExtraBlankPages)} blank page positions beyond normal four-page rounding.`);
    const readBudget = (key: "copies" | "extra" | "waste" | "pack") => {
      const parsed = tryPlan(() => read(key));
      return parsed.error ? NaN : parsed.value ?? undefined;
    };
    const estimate = calculateSignatureBudget(result, {
      copies: readBudget("copies"), extraSheets: readBudget("extra"), wastePercent: readBudget("waste"), packSize: readBudget("pack"),
      packPrice: draft.packPrice, sheetPrice: draft.sheetPrice, currency,
    });
    const { label, minorUnits } = estimate.currency;
    const withCurrency = (value: string) => label ? `${label} ${value}` : value;
    const quantities = [
      ["Required parent sheets for all copies", estimate.requiredParentSheets],
      ["Extra sheets for the job", estimate.extraSheets],
      ["Percentage waste allowance", estimate.wasteAllowanceSheets],
      ["Total planned paper sheets", estimate.plannedPaperSheets],
      ["Whole packs to buy", estimate.packsRequired],
    ] as const;
    for (const [title, value] of quantities) if (value != null) rows.push([title, whole(value)]);
    if (estimate.paperConsumedMinorUnits !== null) {
      rows.push(["Estimated cost of planned paper", withCurrency(formatPaperCost(estimate.paperConsumedMinorUnits, minorUnits))]);
    }
    if (estimate.packsPurchasedMinorUnits !== null) {
      rows.push(["Estimated whole-pack purchase cost", withCurrency(formatPaperCost(estimate.packsPurchasedMinorUnits, minorUnits))]);
    }
    if (estimate.copies !== null) inputs.push(["Copies", whole(estimate.copies)]);
    if (estimate.wastePercent !== null) inputs.push(["Waste percentage", `${draft.waste.trim() || "0"}%`]);
    if (estimate.packSize !== null) inputs.push(["Sheets per pack", whole(estimate.packSize)]);
    if (estimate.packPriceText !== null) inputs.push(["Price per pack", withCurrency(estimate.packPriceText)]);
    if (estimate.sheetPriceText !== null) inputs.push(["Cost per sheet", withCurrency(estimate.sheetPriceText)]);
    notes.push("Job-level extras and percentage waste are added once. The percentage applies to required sheets for all copies and rounds up.",
      "Costs cover paper only. Planned-paper cost uses the entered sheet price or the cost per sheet derived from pack price.");
    if (estimate.paperConsumedCostUnavailableReason) notes.push(estimate.paperConsumedCostUnavailableReason);
    if (estimate.packsPurchasedCostUnavailableReason) notes.push(estimate.packsPurchasedCostUnavailableReason);
    return { result, estimate, plan: { rows, inputs, notes } satisfies PlanResult };
  });
  const begin = useCalculatorActivity("signature", Boolean(output.value), transferred);
  function field(key: keyof typeof signatureFields, hint?: string) {
    const budget = output.value?.estimate;
    const priceField = key === "packPrice" || key === "sheetPrice" ? key : null;
    const priceText = priceField === "packPrice" ? budget?.packPriceText : budget?.sheetPriceText;
    const error = priceField ? (priceText === null ? budget?.budgetErrors[priceField] ?? "" : "") : undefined;
    return <NumberField key={key} options={signatureFields[key]} hint={hint} error={error} value={draft[key]}
      maxLength={priceField ? null : undefined} onChange={(value) => {
      begin(); setDraft((previous) => ({ ...previous, [key]: value }));
      if (key === "pages") setTransferred(false);
    }} />;
  }
  return <BookbindingPage route={signature} calculator="signature">
    <CalculatorLayout heading="Plan the folded sheets" focusOnTransfer={transferred} editor={<>
      <div className={fieldsClass}>
        {field("pages", "Include front matter, back matter, and blanks already present.")}
        <Choice label="Page count source" value={source} onChange={(value) => { begin(); setSource(value === "estimated" ? "estimated" : "known"); setTransferred(false); }}>
          <option value="known">Known or typeset</option><option value="estimated">Estimated</option>
        </Choice>
      </div>
      {transferred && <p role="status" className="text-sm text-muted-foreground">Page count received from Word Count to Pages.</p>}
      <Choice label="Signature method" value={mode} onChange={(value) => { begin(); setMode(value === "fixed" ? "fixed" : "balanced"); }}>
        <option value="balanced">Balance whole folded sheets</option><option value="fixed">Keep every signature the same size</option>
      </Choice>
      <Choice label="Common signature presets" value={["4", "5", "6", "8"].includes(draft.preferred) ? draft.preferred : "custom"}
        onChange={(value) => { begin(); setDraft((previous) => ({ ...previous, preferred: value === "custom" ? "" : value })); }}>
        <option value="4">4 sheets · 16 pages</option><option value="5">5 sheets · 20 pages</option>
        <option value="6">6 sheets · 24 pages</option><option value="8">8 sheets · 32 pages</option><option value="custom">Custom sheet count</option>
      </Choice>
      {field("preferred")}
      {field("copies")}
      <Advanced title="Signature limits and paper budget">
        <div className={fieldsClass}>
          {field("minimum", "Defaults to 1.")}{field("maximum", "Defaults to the preferred size.")}
          {field("extra")}{field("waste", "Applied to required sheets before adding extras.")}
          {field("pack")}{field("packPrice")}{field("sheetPrice")}
          <div className="grid content-start gap-1.5">
            <label htmlFor="bookbinding-currency" className="text-sm font-medium">Currency symbol or code</label>
            <input id="bookbinding-currency" className={controlClass} autoComplete="off"
              aria-describedby="bookbinding-currency-hint" maxLength={8} value={currency}
              onChange={(event) => { begin(); setCurrency(event.target.value); }} placeholder="Optional" />
            <p id="bookbinding-currency-hint" className="text-sm text-muted-foreground">Supported ISO currency codes set the decimal places. Blank, custom, and unsupported labels use two. Changing the currency does not convert prices.</p>
          </div>
        </div>
      </Advanced>
      <Button type="button" variant="outline" className="min-h-11" onClick={() => {
        begin(); setTransferred(false); setSource("known"); setMode("balanced"); setDraft({ ...signatureDraft, pages: "250", extra: "7", pack: "50" });
      }}>Load worked example</Button>
    </>}>
      <Results path={signature.path} calculator="signature" title="Signature and paper plan" plan={output.value?.plan ?? null}
        error={draft.pages.trim() ? output.error : ""} placeholder="Enter a publication page count to plan signatures.">
        {output.value && !output.value.estimate.valid && <p role="alert" className="text-sm text-red-300">
          {Array.from(new Set(Object.values(output.value.estimate.budgetErrors))).join(" ")}
        </p>}
        {output.value && <NextCalculator path={spine.path} calculator="signature" onActivate={() => storeBookbindingHandoff({
          destination: "spine", paddedPublicationPages: output.value!.result.totalPageCapacity, source,
        })}>Estimate the spine for {whole(output.value.result.totalPageCapacity)} padded pages</NextCalculator>}
      </Results>
    </CalculatorLayout>
    {output.value && <Schedule key={[draft.pages, draft.preferred, draft.minimum, draft.maximum, mode].join("/")} plan={output.value.result} />}
    <PublicSection title="Fixed and balanced signatures">
      <p>At 250 publication pages, a balanced plan with a preferred size of six sheets uses 63 folded sheets, 252 page positions, and two added blanks. Fixed six-sheet signatures use 11 signatures, 66 folded sheets, and 264 page positions. The 14 added blank positions fill the final signature.</p>
      <p>These sheet counts assume duplex printing with a single fold. Leave room for printer margins and trimming, and test a folded sample before committing to the full paper order. The calculator supports up to 40,000 publication pages and 10,000 signatures per copy.</p>
    </PublicSection>
  </BookbindingPage>;
}

type LengthUnit = (typeof LENGTH_UNITS)[number];
type LengthDraft = { raw: string; unit: LengthUnit; sourceMm?: number };
const displayLength = (value: number) => value.toFixed(9).replace(/\.?0+$/, "");
const millimeters = (value: number | string = ""): LengthDraft => typeof value === "number"
  ? { raw: displayLength(value), unit: "mm", sourceMm: value }
  : { raw: value, unit: "mm" };

function readLength(draft: LengthDraft, label: string, optional = false) {
  if (draft.sourceMm !== undefined) return draft.sourceMm;
  const value = fieldValue(draft.raw, decimal(label, 1_000_000, 0, optional));
  return value === undefined ? undefined : convertLength(value, draft.unit, "mm");
}

function lengthText(value: number, unit: LengthUnit, precision = 3) {
  return `${formatNumber(convertLength(value, "mm", unit), precision)} ${unit}`;
}

function LengthField({ label, draft, unit, onChange, minimum, maximum, optional, hint }: {
  label: string; draft: LengthDraft; unit: LengthUnit; onChange: (value: LengthDraft) => void;
  minimum: number; maximum: number; optional?: boolean; hint?: string;
}) {
  const parsed = tryPlan(() => readLength(draft, label, optional));
  const outsideRange = parsed.value != null && (parsed.value < minimum || parsed.value > maximum);
  const error = parsed.error || (outsideRange ? `Enter a value from ${lengthText(minimum, unit, 6)} to ${lengthText(maximum, unit, 6)}.` : "");
  const converted = draft.unit === unit || parsed.value == null ? draft.raw
    : displayLength(convertLength(parsed.value, "mm", unit));
  return <NumberField options={decimal(`${label} (${unit})`, 1000000, 0, optional)} value={converted} hint={hint}
    error={error} onChange={(raw) => onChange({ raw, unit })} />;
}

function UnitChoice({ value, onChange }: { value: LengthUnit; onChange: (unit: LengthUnit) => void }) {
  const labels = { mm: "Millimeters (mm)", cm: "Centimeters (cm)", in: "Inches (in)" };
  return <Choice label="Measurement unit" value={value} onChange={(unit) => onChange(unit as LengthUnit)}>
    {LENGTH_UNITS.map((unit) => <option key={unit} value={unit}>{labels[unit]}</option>)}
  </Choice>;
}

const emptySpine = {
  caliper: millimeters(), stack: millimeters(), glue: millimeters(), sewing: millimeters(), endpapers: millimeters(), other: millimeters(),
};
const allowances = { glue: "Glue allowance", sewing: "Sewing swell allowance", endpapers: "Endpaper allowance", other: "Other allowance" } as const;
const spinePages = count("Final publication pages", MAX_PUBLICATION_PAGES);
const stackSheets = count("Sheets in the measured stack", MAX_PUBLICATION_PAGES);
const spinePageSources = { estimated: "Estimated", known: "Known or typeset", unspecified: "Unspecified" } as const;

export function BookSpineCalculator() {
  const [method, setMethod] = useState<"caliper" | "stack">("caliper");
  const [unit, setUnit] = useState<LengthUnit>("mm");
  const [pageCount, setPageCount] = useState("");
  const [stackCount, setStackCount] = useState("100");
  const [lengths, setLengths] = useState(emptySpine);
  const [paddedByPlanner, setPaddedByPlanner] = useState(false);
  const [pageSource, setPageSource] = useState<keyof typeof spinePageSources>("unspecified");
  useEffect(() => {
    const input = consumeBookbindingHandoff("spine");
    if (input?.destination === "spine") {
      setPageCount(String(input.paddedPublicationPages));
      setPageSource(input.source);
      setPaddedByPlanner(true);
    }
  }, []);
  const output = tryPlan(() => {
    const pages = fieldValue(pageCount, spinePages)!;
    const selectedAllowances = {
      glueMm: readLength(lengths.glue, allowances.glue, true),
      sewingMm: readLength(lengths.sewing, allowances.sewing, true),
      endpaperMm: readLength(lengths.endpapers, allowances.endpapers, true),
      otherMm: readLength(lengths.other, allowances.other, true),
    };
    const result = method === "stack"
      ? calculateTextBlock({ pages, method, measuredStackSheets: fieldValue(stackCount, stackSheets)!,
        measuredStackThicknessMm: readLength(lengths.stack, "Stack thickness")!, allowances: selectedAllowances })
      : calculateTextBlock({ pages, method, caliperPerLeafMm: readLength(lengths.caliper, "Paper thickness per leaf")!, allowances: selectedAllowances });
    const inputs: ResultRow[] = [
      [paddedByPlanner ? "Padded publication pages" : "Final publication pages", whole(pages)],
      ["Measurement method", method === "stack" ? "Measured paper stack" : "Paper caliper per leaf"],
      ["Glue allowance", lengthText(selectedAllowances.glueMm ?? 0, unit)], ["Sewing swell allowance", lengthText(selectedAllowances.sewingMm ?? 0, unit)],
      ["Endpaper allowance", lengthText(selectedAllowances.endpaperMm ?? 0, unit)], ["Other allowance", lengthText(selectedAllowances.otherMm ?? 0, unit)],
    ];
    if (method === "stack") inputs.push(["Measured sheets", whole(fieldValue(stackCount, stackSheets)!)],
      ["Measured stack thickness", lengthText(readLength(lengths.stack, "Stack thickness")!, unit)]);
    const plan: PlanResult = {
      inputs,
      rows: [
        ["Estimated spine design width", lengthText(result.designSpineWidthMm, unit)],
        ["Estimated uncompressed text block", lengthText(result.textBlockThicknessMm, unit)],
        ["Entered binding allowances", lengthText(result.allowanceMm, unit)],
        ["Physical leaves", whole(result.leafCount)],
        ["Page count source", `${spinePageSources[pageSource]}${paddedByPlanner ? " · padded by the signature planner" : ""}`],
        [method === "stack" ? "Estimated caliper per leaf" : "Entered caliper per leaf", lengthText(result.caliperPerLeafMm, unit, 6)],
      ],
      notes: ["The leaf count rounds up from half the final page count. Any added blanks physically bound into the book belong in that count.",
        "The estimate uses paper caliper and your stated allowances. Folded signatures, compression, sewing, glue, and construction can change actual dimensions. Verify with a mock-up or measurement."],
    };
    return { result, plan };
  });
  const begin = useCalculatorActivity("spine", Boolean(output.value), paddedByPlanner);
  function field(key: keyof typeof emptySpine, label: string, optional = false, hint?: string) {
    return <LengthField key={key} unit={unit} draft={lengths[key]} label={label} optional={optional} hint={hint}
      minimum={optional ? 0 : MIN_PAPER_CALIPER_MM} maximum={key === "caliper" ? MAX_PAPER_CALIPER_MM : MAX_SPINE_WIDTH_MM}
      onChange={(value) => { begin(); setLengths((previous) => ({ ...previous, [key]: value })); }} />;
  }
  return <BookbindingPage route={spine} calculator="spine">
    <CalculatorLayout heading="Measure your paper" focusOnTransfer={paddedByPlanner} editor={<>
      <NumberField options={spinePages} value={pageCount} onChange={(value) => {
        begin();
        setPageCount(value);
        const previous = tryPlan(() => fieldValue(pageCount, spinePages)).value;
        const next = tryPlan(() => fieldValue(value, spinePages)).value;
        if (previous !== next) {
          setPaddedByPlanner(false);
          setPageSource("unspecified");
        }
      }}
        hint="Count all pages that will be bound, including signature padding." />
      {paddedByPlanner && <p role="status" className="text-sm text-muted-foreground">Padded page count received from the signature planner.</p>}
      <Choice label="Page count source" value={pageSource} onChange={(value) => {
        begin(); setPageSource(value === "known" || value === "estimated" ? value : "unspecified");
      }}>
        <option value="unspecified">{spinePageSources.unspecified}</option>
        <option value="known">{spinePageSources.known}</option><option value="estimated">{spinePageSources.estimated}</option>
      </Choice>
      <Choice label="Paper measurement method" value={method} onChange={(value) => { begin(); setMethod(value === "stack" ? "stack" : "caliper"); }}>
        <option value="caliper">Thickness per leaf (caliper)</option><option value="stack">Measure a stack of sheets</option>
      </Choice>
      <UnitChoice value={unit} onChange={(value) => { begin(); setUnit(value); }} />
      {method === "caliper" ? field("caliper", "Paper thickness per leaf", false, "Enter a measured value or the paper maker’s stated caliper.") : <div className={fieldsClass}>
        <NumberField options={stackSheets} value={stackCount} hint="Count loose, flat sheets of the same stock."
          onChange={(value) => { begin(); setStackCount(value); }} />
        {field("stack", "Stack thickness")}
      </div>}
      <Advanced title="Add binding allowances">
        <p className="text-sm text-muted-foreground">Add only materials or changes outside your counted leaves. Include endpapers here only if their thickness is outside the page count.</p>
        <div className={fieldsClass}>
          {(Object.entries(allowances) as [keyof typeof allowances, string][]).map(([key, label]) => field(key, label, true))}
        </div>
      </Advanced>
      <Button type="button" variant="outline" className="min-h-11" onClick={() => {
        begin(); setPaddedByPlanner(false); setPageSource("known"); setUnit("mm"); setStackCount("100");
        setPageCount(method === "stack" ? "400" : "300");
        setLengths({ ...emptySpine, caliper: millimeters("0.10"), stack: millimeters(12) });
      }}>Load worked example</Button>
    </>}>
      <Results path={spine.path} calculator="spine" title="Text block and spine" plan={output.value?.plan ?? null}
        error={pageCount.trim() ? output.error : ""} placeholder="Enter final pages and a measured paper thickness.">
        {output.value &&
          <NextCalculator path={cover.path} calculator="spine" onActivate={() => storeBookbindingHandoff({
            destination: "cover", spineWidthMm: output.value!.result.designSpineWidthMm,
          })}>Use this estimated spine width in the cover calculator</NextCalculator>}
      </Results>
    </CalculatorLayout>
    <PublicSection title="Why use caliper instead of gsm?">
      <p>Grammage is the mass of paper per square meter. Caliper is its thickness. Paper with the same grammage can have different density, finish, and bulk, so measure your chosen stock.</p>
      <p>Measuring several sheets reduces the relative impact of small ruler or caliper errors. A 12 mm stack of 100 sheets averages 0.12 mm per leaf. At 400 final pages, that gives 200 leaves and a 24 mm estimated text block.</p>
      <p>With a caliper of 0.10 mm per leaf, 300 final pages give 150 leaves and a 15 mm uncompressed text block. Any allowances you enter are shown separately.</p>
    </PublicSection>
  </BookbindingPage>;
}

const initialWrap = { width: millimeters(148), height: millimeters(210), spine: millimeters(), bleed: millimeters(0), safe: millimeters() };
const wrapFields = {
  width: { label: "Trim width", minimum: 30, maximum: MAX_TRIM_DIMENSION_MM },
  height: { label: "Trim height", minimum: 30, maximum: MAX_TRIM_DIMENSION_MM },
  spine: { label: "Spine width", minimum: 0, maximum: MAX_SPINE_WIDTH_MM },
  bleed: { label: "Bleed per outer edge", minimum: 0, maximum: MAX_BLEED_MM },
  safe: { label: "Safe-area inset", minimum: 0, maximum: MAX_SAFE_INSET_MM, optional: true },
};

export function BookCoverSizeCalculator() {
  const [unit, setUnit] = useState<LengthUnit>("mm");
  const [preset, setPreset] = useState("a5");
  const [lengths, setLengths] = useState(initialWrap);
  const [transferred, setTransferred] = useState(false);
  useEffect(() => {
    const value = consumeBookbindingHandoff("cover");
    if (value?.destination === "cover") {
      setLengths((previous) => ({ ...previous, spine: millimeters(value.spineWidthMm) }));
      setTransferred(true);
    }
  }, []);
  const output = tryPlan(() => {
    const read = (key: keyof typeof wrapFields) => {
      const options = wrapFields[key];
      return readLength(lengths[key], options.label, key === "safe");
    };
    const wrap = calculateSoftcoverWrap({
      trimWidthMm: read("width")!, trimHeightMm: read("height")!, spineWidthMm: read("spine")!,
      bleedMm: read("bleed")!, safeInsetMm: read("safe"),
    });
    const length = (number: number) => lengthText(number, unit);
    const size = (width: number, height: number) => `${formatNumber(convertLength(width, "mm", unit), 3)} × ${length(height)}`;
    const positions = (origin: "artwork" | "trim") => formatFoldOffsets(wrap, unit, origin);
    const rows: ResultRow[] = [
      ["Artwork including outer bleed", size(wrap.artworkWidthMm, wrap.artworkHeightMm)],
      ["Flat trim dimensions", size(wrap.flatTrimWidthMm, wrap.flatTrimHeightMm)],
      ["Back cover", size(wrap.backCover.widthMm, wrap.backCover.heightMm)],
      ["Front cover", size(wrap.frontCover.widthMm, wrap.frontCover.heightMm)],
      [transferred ? "Estimated spine width" : "Entered spine width", length(wrap.spineWidthMm)],
      ["Fold offset from the artwork’s left edge", positions("artwork")],
      ["Fold offset from the trim’s left edge", positions("trim")],
    ];
    if (wrap.safeInsetMm > 0) rows.push(["Safe area on each cover face", size(wrap.safeArea.frontCover.widthMm, wrap.safeArea.frontCover.heightMm)]);
    const plan: PlanResult = {
      rows,
      inputs: [
        ["Finished page trim", size(wrap.trimWidthMm, wrap.trimHeightMm)], ["Spine entered", length(wrap.spineWidthMm)],
        ["Bleed per outer edge", length(wrap.bleedMm)], ["Safe inset per cover face", length(wrap.safeInsetMm)],
      ],
      notes: [
        "Dimensions are width × height. The flat softcover wrap runs back–spine–front, with bleed around the artwork perimeter.",
        wrap.safeInsetMm ? "The chosen safe inset applies inside the front and back cover panels. Check the printer’s requirements." : "Add a safe inset if your printer or design requires one.",
        "The diagram is schematic. Check actual dimensions, hinge or scoring requirements, and spine lettering clearance with your printer.",
      ],
    };
    return { wrap, plan };
  });
  const begin = useCalculatorActivity("cover", Boolean(output.value), transferred);
  function field(key: keyof typeof wrapFields, hint?: string) {
    const { label, minimum, maximum } = wrapFields[key];
    return <LengthField key={key} label={label} unit={unit} draft={lengths[key]} optional={key === "safe"} hint={hint}
      minimum={minimum} maximum={maximum} onChange={(value) => {
      begin(); setLengths((previous) => ({ ...previous, [key]: value }));
      if (key === "width" || key === "height") setPreset("custom");
      if (key === "spine") setTransferred(false);
    }} />;
  }
  return <BookbindingPage route={cover} calculator="cover">
    <CalculatorLayout heading="Enter the finished dimensions" focusOnTransfer={transferred} editor={<>
      <UnitChoice value={unit} onChange={(value) => { begin(); setUnit(value); }} />
      <Choice label="Finished trim preset" value={preset} onChange={(id) => {
        begin(); setPreset(id);
        const selected = TRIM_SIZE_PRESETS.find((item) => item.id === id);
        if (selected) setLengths((previous) => ({ ...previous, width: millimeters(selected.widthMm), height: millimeters(selected.heightMm) }));
      }}>
        {TRIM_SIZE_PRESETS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        <option value="custom">Custom dimensions</option>
      </Choice>
      <div className={fieldsClass}>{field("width")}{field("height")}</div>
      {field("spine", "Use your measured or estimated design spine width.")}
      {transferred && <p role="status" className="text-sm text-muted-foreground">Estimated spine width received from the spine calculator.</p>}
      {field("bleed", "Use the amount your printer specifies for each outside edge.")}
      <Advanced title="Set a face safe area">{field("safe", "Inset from each edge of each front and back panel, including the edges by the spine.")}</Advanced>
      <Button type="button" variant="outline" className="min-h-11" onClick={() => {
        begin(); setUnit("mm"); setPreset("custom"); setTransferred(false);
        setLengths({ width: millimeters(150), height: millimeters(220), spine: millimeters(20), bleed: millimeters(3), safe: millimeters(8) });
      }}>Load worked example</Button>
    </>}>
      <Results path={cover.path} calculator="cover" title="Softcover wrap dimensions" plan={output.value?.plan ?? null}
        error={lengths.spine.raw.trim() ? output.error : ""} placeholder="Enter a spine width to calculate the artwork size." />
    </CalculatorLayout>
    {output.value && <SoftcoverWrapDiagram wrap={output.value.wrap} unit={unit} />}
    <PublicSection title="Measure a flat front, spine, and back">
      <p>Add the widths of the two finished covers and the spine. The flat wrap is the same height as the finished page. Extend the artwork by the chosen bleed on the left, right, top, and bottom.</p>
      <p>For 150 × 220 mm trim, a 20 mm spine, and 3 mm of bleed, the flat trim is 320 × 220 mm and the artwork is 326 × 226 mm. The fold offsets from the artwork’s left edge are 153 mm and 173 mm.</p>
      <p>A5 and A6 presets describe finished page dimensions. Half Letter describes a nominal 5.5 × 8.5 inch finished size. A folded parent sheet may need trimming to reach your selected dimensions.</p>
    </PublicSection>
    <PublicSection title="Softcover geometry and hardcover construction">
      <p>This calculator covers a flat softcover wrap. Case-bound books need construction-specific measurements such as board sizes, squares, joint gaps, spine inlay, and turn-ins. Use measurements for your chosen binding system and check the printer’s specifications.</p>
    </PublicSection>
  </BookbindingPage>;
}

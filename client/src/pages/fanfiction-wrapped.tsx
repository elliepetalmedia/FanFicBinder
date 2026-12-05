import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PublicPageShell } from "@/components/public/PublicPageShell";
import { RecapGuide } from "@/components/reading/RecapGuide";
import { useSEO } from "@/hooks/useSEO";
import { seoRoutes } from "@/lib/seo";
import {
  buildRecap, buildRecapText, selectRecapStats, validateRecapText, EXAMPLE_RECAP_INPUTS,
  RECAP_CANONICAL_URL, type RecapInputs, type RecapPeriodInput,
} from "@/lib/fanfictionRecap";
import {
  renderRecapCard, canvasToPngBlob, getRecapPngFilename, getRecapContrastRatio, RECAP_THEMES, RECAP_FORMATS,
  type RecapThemeId, type RecapFormatId, type RecapCardModel,
} from "@/lib/recapCard";
import { getPreparedRecapFile, startRecapFileShare } from "@/lib/recapShare";
import { trackRecapEvent } from "@/lib/recapAnalytics";

const EMPTY_INPUTS: RecapInputs = {
  stories: "", words: "", fandoms: "", chapters: "", favoriteFandom: "", favoritePairing: "",
  favoriteTrope: "", longest: "", wpm: "250", completedWordsOnly: false,
};
const defaultStatOrder = ["stories", "words", "fandoms", "chapters", "novels", "readingTime", "longest"];
const fieldClass = "min-h-11 bg-background";
const selectClass = `${fieldClass} w-full rounded-md border border-input px-3 text-sm`;
const disclosureClass = "rounded-xl border border-border bg-card/50 p-4 sm:p-5";
const summaryClass = "min-h-11 cursor-pointer py-2 font-semibold marker:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary";

const numericFields = [
  ["stories", "Stories finished", "0–1,000,000. Count completed stories only."],
  ["words", "Total words read", "0–1,000,000,000. Commas and grouped spaces are accepted."],
  ["fandoms", "Fandoms explored", "0–1,000,000. Enter only a count you know."],
  ["chapters", "Chapters read", "0–1,000,000. Leave blank if unknown."],
  ["longest", "Longest completed story (words)", "Words in a story you finished during this period."],
] as const;
const favoriteFields = [
  ["favoriteFandom", "Favorite fandom"], ["favoritePairing", "Favorite relationship or pairing"], ["favoriteTrope", "Favorite trope"],
] as const;

export default function FanfictionWrapped() {
  useSEO(seoRoutes.fanfictionWrapped);
  const [personal, setPersonal] = useState<RecapInputs>(EMPTY_INPUTS);
  const [example, setExample] = useState(false);
  const [personalPeriod, setPersonalPeriod] = useState<RecapPeriodInput>({ kind: "annual", year: "", month: "", start: "", end: "" });
  const [examplePeriod, setExamplePeriod] = useState<RecapPeriodInput>({ kind: "annual", year: "", month: "", start: "", end: "" });
  const [headingInput, setHeadingInput] = useState("");
  const [personalSelection, setPersonalSelection] = useState<string[] | null>(null);
  const [exampleSelection, setExampleSelection] = useState<string[] | null>(null);
  const [theme, setTheme] = useState<RecapThemeId>("academia");
  const [accent, setAccent] = useState("");
  const [format, setFormat] = useState<RecapFormatId>("square");
  const [generated, setGenerated] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [validationAttempt, setValidationAttempt] = useState(0);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [renderedKey, setRenderedKey] = useState("");
  const [renderError, setRenderError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [manualCopy, setManualCopy] = useState(false);
  const [preparedShare, setPreparedShare] = useState<{ key: string; file: File } | null>(null);
  const [sharePreparationError, setSharePreparationError] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const validationSummaryRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const generateRequested = useRef(false);
  const actionPending = useRef(false);

  useEffect(() => {
    const today = new Date();
    const calendar = { year: String(today.getFullYear()), month: String(today.getMonth() + 1) };
    setPersonalPeriod((previous) => ({ ...previous, ...calendar }));
    setExamplePeriod((previous) => ({ ...previous, ...calendar }));
  }, []);

  const activeInputs = example ? EXAMPLE_RECAP_INPUTS : personal;
  const period = example ? examplePeriod : personalPeriod;
  const selection = example ? exampleSelection : personalSelection;
  const result = useMemo(() => buildRecap(activeInputs, period), [activeInputs, period]);
  const periodError = result.errors.period || result.errors.year || result.errors.month || result.errors.start || result.errors.end;
  const available = result.model?.stats ?? [];
  const defaultIds = defaultStatOrder.filter((id) => available.some((stat) => stat.id === id)).slice(0, 6);
  const selectedIds = (selection ?? (defaultIds.length ? defaultIds : available.slice(0, 1).map((stat) => stat.id)))
    .filter((id) => available.some((stat) => stat.id === id));
  const selectedStats = result.model && selectedIds.length > 0 && selectedIds.length <= 8 ? selectRecapStats(result.model, selectedIds) : [];
  const heading = example ? "A reading life in chapters" : headingInput.trim() || "My fanfiction reading recap";
  const headingError = validateRecapText(heading, "Recap heading", 80);
  const currentTheme = RECAP_THEMES.find((item) => item.id === theme)!;
  const accentError = accent && (getRecapContrastRatio(accent, currentTheme.background) < 4.5 || getRecapContrastRatio(accent, currentTheme.surface) < 4.5)
    ? "Choose an accent with more contrast, or restore the theme accent." : "";
  const card: RecapCardModel | null = result.model && selectedStats.length && !headingError && !accentError
    ? { heading, periodLabel: result.model.periodLabel, stats: selectedStats, example } : null;
  const cardKey = JSON.stringify({ card, theme, format, accent });
  const previewReady = generated && !!card && !renderError && renderedKey === cardKey;
  const shareText = card ? buildRecapText({ ...card, heading: example ? `Example — ${card.heading}` : card.heading, stats: [...card.stats] }) : "";
  const preparedShareFile = getPreparedRecapFile(preparedShare, cardKey);
  const sharePreparationStatus = previewReady && !preparedShareFile
    ? sharePreparationError === cardKey
      ? "The recap image could not be prepared for sharing. Use Download PNG or Copy text recap."
      : "Preparing image for sharing…"
    : "";
  useEffect(() => { if (validationAttempt > 0) validationSummaryRef.current?.focus(); }, [validationAttempt]);

  useEffect(() => {
    let current = true;
    setStatus("");
    setPreparedShare(null);
    setSharePreparationError("");
    if (!generated || !card || !canvasRef.current) return () => { current = false; };
    const canvas = canvasRef.current;
    try {
      renderRecapCard(canvas, card, theme, format, accent || undefined);
      setRenderedKey(cardKey);
      setRenderError("");
      void canvasToPngBlob(canvas).then((blob) => {
        if (current) setPreparedShare({ key: cardKey, file: new File([blob], getRecapPngFilename(format), { type: "image/png" }) });
      }).catch(() => {
        if (current) setSharePreparationError(cardKey);
      });
      if (generateRequested.current) {
        generateRequested.current = false;
        trackRecapEvent("fanfic_recap_generated");
      }
    } catch {
      setRenderedKey("");
      setRenderError("This card could not be rendered readably. Try fewer statistics or a shorter heading, or select the vertical format.");
      setSharePreparationError(cardKey);
      generateRequested.current = false;
    }
    // cardKey contains all text and styling; state-only feedback must not redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { current = false; };
  }, [cardKey, generated, attempt]);

  function markStarted() {
    if (!started.current) { started.current = true; trackRecapEvent("fanfic_recap_started"); }
  }
  function generate() {
    setTouched(Object.fromEntries([...Object.keys(activeInputs), "period", "heading"].map((key) => [key, true])));
    if (!card) { setValidationAttempt((previous) => previous + 1); return; }
    markStarted();
    generateRequested.current = true;
    setGenerated(true);
    setAttempt((previous) => previous + 1);
  }
  function toggleExample() {
    if (example) {
      setExample(false); setGenerated(false); generateRequested.current = false;
    } else {
      markStarted(); setExample(true); setExampleSelection(null); setGenerated(true);
      generateRequested.current = true; setAttempt((previous) => previous + 1);
    }
    setManualCopy(false); setStatus("");
  }
  function setPeriod(update: (previous: RecapPeriodInput) => RecapPeriodInput) {
    if (example) setExamplePeriod(update);
    else setPersonalPeriod(update);
  }
  function setSelection(value: string[] | null) {
    if (example) setExampleSelection(value);
    else setPersonalSelection(value);
  }
  function inputChanged(key: keyof RecapInputs, value: string | boolean) {
    setPersonal((previous) => ({ ...previous, [key]: value }));
  }
  function fieldError(key: string, value: string) {
    return touched[key] || value.trim() ? result.errors[key] : undefined;
  }
  async function performAction(action: "download" | "copy" | "share") {
    if ((action === "copy" ? !generated || !card : !previewReady) || !card || actionPending.current) return;
    actionPending.current = true; setBusy(true); setStatus("");
    try {
      if (action === "copy") {
        if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
        await navigator.clipboard.writeText(shareText);
        setManualCopy(false); setStatus("Text recap copied to clipboard."); trackRecapEvent("fanfic_recap_text_copied");
      } else if (action === "share") {
        if (!preparedShareFile) {
          setStatus("The recap image is still being prepared. Try sharing again when it is ready.");
          return;
        }
        const sharePromise = startRecapFileShare(navigator, preparedShareFile, {
          title: "Fanfiction reading recap",
          text: shareText,
          url: RECAP_CANONICAL_URL,
        });
        if (!sharePromise) {
          setStatus("Image sharing is unavailable on this browser. Use Download PNG or Copy text recap instead.");
          return;
        }
        await sharePromise;
        setStatus("Your device’s share operation completed. This does not confirm publication."); trackRecapEvent("fanfic_recap_share_completed");
      } else {
        if (!canvasRef.current) throw new Error("Canvas unavailable");
        const blob = await canvasToPngBlob(canvasRef.current);
        const filename = getRecapPngFilename(format);
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url; link.download = filename;
        try { document.body.appendChild(link); link.click(); setStatus("PNG download requested. Check your browser’s downloads; saving is controlled by your browser."); trackRecapEvent("fanfic_recap_image_downloaded"); }
        finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") setStatus("Sharing cancelled. Nothing was published by this tool.");
      else if (action === "copy") { setManualCopy(true); setStatus("Clipboard access is unavailable. Select and copy the text recap below manually."); }
      else setStatus("The image could not be exported or shared. Please try again, use another format, or copy the text recap.");
    } finally { actionPending.current = false; setBusy(false); }
  }

  return <PublicPageShell route={seoRoutes.fanfictionWrapped} eyebrow="Reading Tools" title="Fanfiction Wrapped & Reading Recap"
    description="A reading recap worth keeping. Enter the details you know, choose what to show, and make a card that feels like you. Free, ad-free, and browser-local.">
    <section aria-labelledby="recap-studio-heading" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="recap-studio-heading" className="text-2xl font-bold font-serif">Your recap studio</h2>
        <Button type="button" variant="outline" className="min-h-11" onClick={toggleExample} disabled={busy}>{example ? "Use my own stats" : "Try example data"}</Button>
      </div>
      {example && <p className="rounded-lg border border-primary/40 bg-primary/10 p-4 font-medium" role="status">Example mode: these are illustrative statistics, not your reading history. Example and personal drafts are separate. Choose “Use my own stats” to return to your draft.</p>}
      <p className="text-sm text-muted-foreground">Leave unknown statistics blank. Zero means zero. Your entries stay in this tab; no story names, URLs, accounts, or imports are required.</p>
      <div className="grid gap-8 lg:grid-cols-2 items-start">
        <div className="space-y-5 min-w-0">
          <fieldset className="space-y-4" disabled={busy} onBlur={() => setTouched((previous) => ({ ...previous, period: true }))}>
            <legend className="font-semibold mb-3">1. Choose your period</legend>
            <div className="space-y-2"><label htmlFor="recap-period" className="block text-sm font-medium">Recap period</label>
              <select id="recap-period" className={selectClass} value={period.kind} aria-describedby="recap-period-help" onChange={(event) => setPeriod((previous) => ({ ...previous, kind: event.target.value as RecapPeriodInput["kind"] }))}>
                <option value="annual">Calendar year</option><option value="monthly">Calendar month</option><option value="custom">Custom date range</option><option value="all-time">All time</option>
              </select>
            </div>
            {(period.kind === "annual" || period.kind === "monthly") && <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2"><label htmlFor="recap-year" className="block text-sm font-medium">Year</label><Input id="recap-year" className={fieldClass} value={period.year} inputMode="numeric" maxLength={4} onChange={(event) => setPeriod((previous) => ({ ...previous, year: event.target.value }))} aria-invalid={touched.period && !!result.errors.year} aria-describedby="recap-period-help" /></div>
              {period.kind === "monthly" && <div className="space-y-2"><label htmlFor="recap-month" className="block text-sm font-medium">Month</label><select id="recap-month" className={selectClass} value={period.month} onChange={(event) => setPeriod((previous) => ({ ...previous, month: event.target.value }))} aria-invalid={touched.period && !!result.errors.month} aria-describedby="recap-period-help">
                <option value="">Choose month</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2000, index, 1)))}</option>)}
              </select></div>}
            </div>}
            {period.kind === "custom" && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{(["start", "end"] as const).map((key) => <div key={key} className="space-y-2"><label htmlFor={`recap-${key}`} className="block text-sm font-medium">{key === "start" ? "Start date" : "End date"}</label><Input id={`recap-${key}`} type="date" className={`${fieldClass} min-w-0 max-w-full`} value={period[key]} onChange={(event) => setPeriod((previous) => ({ ...previous, [key]: event.target.value }))} aria-invalid={touched.period && !!result.errors[key]} aria-describedby="recap-period-help" /></div>)}</div>}
            <p id="recap-period-help" className={`text-sm ${touched.period && periodError ? "text-destructive" : "text-muted-foreground"}`}>
              {touched.period && periodError ? periodError : "The default year is set from your browser’s local calendar. Frequency averages use the full selected period, not only days elapsed."}
            </p>
          </fieldset>
          <fieldset className="space-y-4" disabled={example || busy}>
            <legend className="font-semibold mb-3">2. Enter the statistics you know</legend>
            <div className="grid gap-4 sm:grid-cols-2">{numericFields.map(([key, label, hint]) => <div key={key} className="space-y-2 min-w-0">
              <label htmlFor={`recap-${key}`} className="block text-sm font-medium">{label}</label>
              <Input id={`recap-${key}`} className={fieldClass} inputMode="numeric" autoComplete="off" maxLength={40} value={activeInputs[key]} onChange={(event) => inputChanged(key, event.target.value)} onBlur={() => setTouched((previous) => ({ ...previous, [key]: true }))} aria-invalid={!!fieldError(key, activeInputs[key])} aria-describedby={`recap-${key}-help`} />
              <p id={`recap-${key}-help`} className={`text-sm ${fieldError(key, activeInputs[key]) ? "text-destructive" : "text-muted-foreground"}`}>{fieldError(key, activeInputs[key]) || hint}</p>
            </div>)}</div>
            <details className={disclosureClass}><summary className={summaryClass}>Favorites, reading pace, and story averages</summary>
              <div className="space-y-4 mt-3">{favoriteFields.map(([key, label]) => <div key={key} className="space-y-2">
                <label htmlFor={`recap-${key}`} className="block text-sm font-medium">{label} (optional)</label>
                <Input id={`recap-${key}`} className={fieldClass} value={activeInputs[key]} maxLength={600} autoComplete="off" onChange={(event) => inputChanged(key, event.target.value)} aria-invalid={!!fieldError(key, activeInputs[key])} aria-describedby={`recap-${key}-help`} />
                <p id={`recap-${key}-help`} className={`text-sm ${fieldError(key, activeInputs[key]) ? "text-destructive" : "text-muted-foreground"}`}>{fieldError(key, activeInputs[key]) || "Up to 60 characters, including Unicode and emoji. You can omit this from the card."}</p>
              </div>)}
                <div className="space-y-2"><label htmlFor="recap-wpm" className="block text-sm font-medium">Reading speed assumption (WPM)</label><Input id="recap-wpm" className={fieldClass} inputMode="decimal" value={activeInputs.wpm} maxLength={20} onChange={(event) => inputChanged("wpm", event.target.value)} aria-invalid={!!fieldError("wpm", activeInputs.wpm)} aria-describedby="recap-wpm-help" /><p id="recap-wpm-help" className="text-sm text-muted-foreground">{fieldError("wpm", activeInputs.wpm) || "1–2,000 WPM; 250 is an illustrative starting pace, not measured reading activity."}</p></div>
                <label className="flex min-h-11 items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 accent-primary" checked={activeInputs.completedWordsOnly} onChange={(event) => inputChanged("completedWordsOnly", event.target.checked)} />The word total contains the full lengths of exactly the completed stories counted above, with no unfinished stories or partial-period reading. Only then calculate average completed-story length.</label>
              </div>
            </details>
          </fieldset>
          <fieldset className="space-y-4" disabled={busy}>
            <legend className="font-semibold mb-3">3. Make it yours</legend>
            <div className="space-y-2"><label htmlFor="recap-heading" className="block text-sm font-medium">Custom recap heading (optional)</label><Input id="recap-heading" className={fieldClass} value={example ? "A reading life in chapters" : headingInput} disabled={example} maxLength={800} autoComplete="off" onChange={(event) => setHeadingInput(event.target.value)} aria-invalid={!!headingError} aria-describedby="recap-heading-help" /><p id="recap-heading-help" className="text-sm text-muted-foreground">{headingError || "Up to 80 characters. Leave blank for “My fanfiction reading recap”."}</p></div>
            <div className="space-y-2"><label htmlFor="recap-theme" className="block text-sm font-medium">Visual theme</label><select id="recap-theme" className={selectClass} value={theme} onChange={(event) => { setTheme(event.target.value as RecapThemeId); setAccent(""); }}>{RECAP_THEMES.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><p className="text-sm text-muted-foreground">{currentTheme.description}</p></div>
            <div className="space-y-2"><label htmlFor="recap-accent" className="block text-sm font-medium">Accent color</label><div className="flex flex-wrap items-center gap-3"><input id="recap-accent" type="color" className="h-11 w-16 cursor-pointer rounded-md border border-input bg-background" value={accent || currentTheme.accent} onChange={(event) => setAccent(event.target.value)} aria-invalid={!!accentError} aria-describedby="recap-accent-help" /><Button type="button" variant="outline" className="min-h-11" onClick={() => setAccent("")} disabled={!accent}>Use theme accent</Button></div><p id="recap-accent-help" className={`text-sm ${accentError ? "text-destructive" : "text-muted-foreground"}`}>{accentError || "Accent colors must keep a contrast ratio of at least 4.5:1 against both card surfaces."}</p></div>
            <div className="space-y-2"><label htmlFor="recap-format" className="block text-sm font-medium">Image format</label><select id="recap-format" className={selectClass} value={format} onChange={(event) => setFormat(event.target.value as RecapFormatId)}>{(Object.keys(RECAP_FORMATS) as RecapFormatId[]).map((key) => <option key={key} value={key}>{RECAP_FORMATS[key].label}</option>)}</select></div>
            <fieldset className="space-y-2"><legend className="font-medium text-sm mb-2">Statistics to display ({selectedIds.length}/8)</legend>
              {available.length ? available.map((stat) => <label key={stat.id} className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={selectedIds.includes(stat.id)} disabled={!selectedIds.includes(stat.id) && selectedIds.length >= 8}
                onChange={(event) => setSelection(event.target.checked ? [...selectedIds, stat.id] : selectedIds.filter((id) => id !== stat.id))} />{stat.label}</label>) : <p className="text-sm text-muted-foreground">Available statistics appear after you enter valid information.</p>}
              {available.length > 0 && selectedIds.length === 0 && <p className="text-sm text-destructive">Choose at least one statistic for your recap.</p>}
              <p className="text-sm text-muted-foreground">Choose 1–8 statistics. Fewer statistics give larger text; the vertical format gives more space. Hidden fields are excluded from both image and text. Derived comparisons can reveal information about their source totals.</p>
            </fieldset>
          </fieldset>
          {validationAttempt > 0 && !card && <div ref={validationSummaryRef} tabIndex={-1} role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Recap not generated. Check the highlighted fields and period, use a readable heading and accent, and select 1–8 available statistics. Enter at least one statistic; reading speed alone is not reading history.</div>}
          <Button type="button" className="min-h-11 w-full sm:w-auto" onClick={generate} disabled={busy}>{generated ? "Regenerate recap" : "Generate recap"}</Button>
        </div>
        <div className="space-y-4 min-w-0">
          <h3 className="text-xl font-bold font-serif">Live card preview</h3>
          <p className="text-sm text-muted-foreground">After generating, valid edits update this same canvas before export. Review all visible information before sharing.</p>
          <figure className="space-y-4">
            <div className="rounded-xl border border-border bg-card p-2 sm:p-3">
              {generated && card ? <canvas ref={canvasRef} role="img" aria-label={`${example ? "Example " : ""}reading recap card; full text is below`} aria-describedby="recap-text-alternative" className={`w-full h-auto block rounded-lg ${previewReady ? "" : "invisible"}`} style={{ aspectRatio: `${RECAP_FORMATS[format].width}/${RECAP_FORMATS[format].height}` }} />
                : <div className="aspect-square flex flex-col justify-center items-center gap-4 px-6 text-center"><p className="font-serif text-2xl">A chapter of your reading life.</p><p className="text-sm text-muted-foreground max-w-xs">Add a statistic and generate your card, or try the clearly labeled example. Your personal history starts blank.</p></div>}
            </div>
            {renderError && <p role="status" className="text-sm text-destructive">{renderError}</p>}
            <figcaption id="recap-text-alternative" className="rounded-xl border border-border p-4 space-y-3">
              <p className="font-medium">Text alternative and exact copy preview</p>
              {generated && card ? <><p className="text-sm text-muted-foreground">{example ? "Example data. " : ""}Only these selected fields will be shared.</p><pre className="whitespace-pre-wrap break-words text-sm font-sans leading-relaxed">{shareText}</pre></> : <p className="text-sm text-muted-foreground">The selected recap text will appear here. No personal data is prerendered.</p>}
            </figcaption>
          </figure>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" disabled={!previewReady || busy} onClick={() => performAction("download")}>Download PNG</Button>
            <Button type="button" variant="outline" className="min-h-11" disabled={!generated || !card || busy} onClick={() => performAction("copy")}>Copy text recap</Button>
            <Button type="button" variant="outline" className="min-h-11" disabled={!previewReady || !preparedShareFile || busy} onClick={() => performAction("share")}>Share with device</Button>
          </div>
          <p role="status" aria-live="polite" className="min-h-6 text-sm">{busy ? "Preparing your recap…" : status || sharePreparationStatus}</p>
          {manualCopy && card && <div className="space-y-2"><label htmlFor="recap-manual-copy" className="block text-sm font-medium">Text recap for manual copying</label><textarea id="recap-manual-copy" readOnly value={shareText} onFocus={(event) => event.currentTarget.select()} rows={12} className="w-full rounded-md border border-input bg-background p-3 text-sm" /></div>}
          {generated && result.model && <ul className="text-sm text-muted-foreground list-disc pl-5 space-y-2">{result.model.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}</ul>}
          <p className="text-sm text-muted-foreground">PNG export uses system fonts on your device. Glyph appearance, especially emoji, can vary; check the preview before downloading. Each card includes a small FanFicBinder attribution.</p>
          <p className="text-sm">Need a reading plan? <Link href="/tools/reading-calculator/" onClick={() => trackRecapEvent("fanfic_recap_to_calculator")} className="text-primary underline underline-offset-4">Open the Reading Calculator</Link>. Nothing transfers automatically.</p>
        </div>
      </div>
    </section>
    <RecapGuide />
  </PublicPageShell>;
}

import { useEffect, useRef, useState } from "react";
import { BookOpen, FileArchive } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { useSEO } from "@/hooks/useSEO";
import { getCanonicalPath } from "@/lib/publicUrls";
import { seoRoutes } from "@/lib/seo";
import { tools } from "@/lib/tools";
import {
  calculateListening, calculateReading, DEFAULT_DAILY_MINUTES, DEFAULT_NARRATION_WPM, DEFAULT_READING_WPM,
  formatDuration, formatNumber, MAX_DAILY_MINUTES, MAX_READING_WPM, parseNumericInput,
} from "@/lib/readingCalculator";
import { EPUB_INSPECTOR_URL, formatEpubSize, formatInspectionSummary, type EpubInspection, type InspectionFact } from "@/lib/epubInspectionResult";

const route = seoRoutes.epubInspector;
const details = "rounded-xl border border-border bg-card/50 p-4 sm:p-5";
const emptyCopy = { title: false, metadata: false, structure: false, link: false };
type InspectorEvent = "epub_inspector_started" | "epub_inspection_completed" | "epub_inspection_partial"
  | "epub_inspection_failed" | "epub_inspection_summary_copied" | "epub_inspector_to_calculator";

function track(event: InspectorEvent) {
  try {
    (window as Window & { gtag?: (...args: unknown[]) => void }).gtag?.("event", event, {
      send_to: "G-JSR0ENQPEY", page_location: EPUB_INSPECTOR_URL, page_referrer: "",
    });
  } catch { /* Inspection works without analytics. */ }
}

function FactList({ facts }: { facts: readonly InspectionFact[] }) {
  return <dl className="grid gap-x-5 gap-y-3 [overflow-wrap:anywhere] sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)]">
    {facts.map(({ label, values }, index) => <div key={`${label}-${index}`} className="min-w-0 sm:contents">
      <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
      <dd dir="auto" className="min-w-0 whitespace-pre-wrap text-sm">
        {values.length ? values.map((value, i) => <span key={i} className="block">{value}</span>) : "Not specified in this EPUB."}
      </dd>
    </div>)}
  </dl>;
}

function ContentDocuments({ documents, wpm }: { documents: EpubInspection["documents"]; wpm: number | null }) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(40);
  return <details className={details} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer py-2 font-semibold">Content documents ({documents.length})</summary>
    {open && <>
      <p className="mb-3 text-sm text-muted-foreground">Documents follow the EPUB’s spine order. One document can contain several chapters or only part of a chapter.</p>
      <ol className="divide-y divide-border">
        {documents.slice(0, limit).map((document) => <li key={document.position} className="grid gap-1 py-3 [overflow-wrap:anywhere] sm:grid-cols-[3rem_minmax(0,1fr)]">
          <span className="text-sm text-muted-foreground">#{document.position}</span>
          <div><p className="font-medium" dir="auto">{document.title}</p>
            <p className="text-sm text-muted-foreground">{document.included && document.words !== null
              ? `${formatNumber(document.words, 0)} estimated words${wpm ? ` · ${formatDuration(document.words / wpm)}` : ""}`
              : "Excluded from word total"}{document.note ? ` · ${document.note}` : ""}</p></div>
        </li>)}
      </ol>
      {documents.length > limit && <Button type="button" variant="outline" className="min-h-11" onClick={() => setLimit(limit + 40)}>Show more documents</Button>}
    </>}
  </details>;
}

function CoverPreview({ cover, title }: { cover: EpubInspection["cover"]; title?: string }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!cover?.blob) return;
    const local = URL.createObjectURL(cover.blob);
    setSrc(local);
    return () => URL.revokeObjectURL(local);
  }, [cover?.blob]);
  return <div className="space-y-2">
    <div className="flex min-h-40 max-w-52 items-center justify-center overflow-hidden rounded-lg border border-border bg-background">
      {src && !failed
        ? <img className="block max-h-64 w-auto max-w-full object-contain" src={src} alt={title ? `Cover for ${title}` : "Embedded EPUB cover"} onError={() => setFailed(true)} />
        : <BookOpen aria-hidden="true" className="m-10 size-12 text-muted-foreground" />}
    </div>
    <p className="text-xs text-muted-foreground">
      {failed ? "This browser could not display the cover."
        : (cover ? [cover.note, cover.format, cover.width && cover.height ? `${cover.width} × ${cover.height} px` : null,
          cover.width && cover.height ? `${(cover.width / cover.height).toFixed(2)}:1` : null,
          cover.bytes !== undefined ? formatEpubSize(cover.bytes) : null].filter(Boolean).join(" · ")
          : "No supported cover declaration found.")}
    </p>
  </div>;
}

export default function EpubInspector() {
  useSEO(route);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [result, setResult] = useState<EpubInspection | null>(null);
  const [wpm, setWpm] = useState(String(DEFAULT_READING_WPM));
  const [daily, setDaily] = useState(String(DEFAULT_DAILY_MINUTES));
  const [listen, setListen] = useState(false);
  const [copyOptions, setCopyOptions] = useState(emptyCopy);
  const control = useRef<HTMLInputElement>(null);
  const copyPreview = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);
  const revision = useRef(0);
  useEffect(() => () => {
    revision.current++;
    request.current?.abort();
  }, []);

  function clear(focus = true) {
    revision.current++;
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setResult(null);
    setError("");
    setStatus("");
    setCopyStatus("");
    setFileName("");
    setCopyOptions(emptyCopy);
    setDragging(false);
    if (control.current) {
      control.current.value = "";
      if (focus) control.current.focus();
    }
  }

  async function inspect(files: FileList | readonly File[]) {
    const file = files[0];
    if (!file) return;
    clear(false);
    if (files.length !== 1) {
      setError("Choose one EPUB file at a time.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setFileName(file.name);
    setBusy(true);
    track("epub_inspector_started");
    try {
      const { inspectEpub } = await import("@/lib/epubInspector");
      if (controller.signal.aborted) return;
      const inspection = await inspectEpub(file, controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      setResult(inspection);
      track(inspection.partial ? "epub_inspection_partial" : "epub_inspection_completed");
      setStatus(inspection.partial ? "Partial inspection"
        : inspection.warnings.length ? "Inspection completed with warnings" : "Inspection completed");
    } catch (problem) {
      if (request.current !== controller || controller.signal.aborted) return;
      const { EpubInspectionError } = await import("@/lib/epubInspector").catch(() => ({ EpubInspectionError: null }));
      if (request.current !== controller || controller.signal.aborted) return;
      setError(EpubInspectionError && problem instanceof EpubInspectionError ? problem.message : "Unable to inspect this file. Try a supported EPUB.");
      track("epub_inspection_failed");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  const speed = parseNumericInput(wpm, { label: "Reading speed", min: 1, max: MAX_READING_WPM });
  const duration = parseNumericInput(daily, { label: "Minutes per day", min: 1, max: MAX_DAILY_MINUTES });
  const estimate = result?.words != null && speed.value !== null && duration.value !== null
    ? calculateReading({ words: result.words, readingWpm: speed.value, dailyMinutes: duration.value }) : null;
  const estimateItems = estimate ? [
    { label: "Estimated reading time", value: `${formatDuration(estimate.readingMinutes)} at ${formatNumber(estimate.readingWpm, 2)} WPM` },
    { label: "Estimated printed pages", value: `${formatNumber(estimate.pagesMin, 0)}–${formatNumber(estimate.pagesMax, 0)}` },
    { label: "Reference novels", value: formatNumber(estimate.novelEquivalents) },
    { label: "Estimated reading days", value: `${formatNumber(estimate.readingDays, 0)} at ${formatNumber(estimate.dailyMinutes, 2)} min/day` },
    ...(listen ? [{ label: `Estimated listening time at ${DEFAULT_NARRATION_WPM} WPM`, value: formatDuration(calculateListening(estimate.words, DEFAULT_NARRATION_WPM, 1)) }] : []),
  ] : [];
  const summary = result ? formatInspectionSummary(result, copyOptions,
    estimateItems.map(({ label, value }) => `${label}: ${value}`)) : "";

  async function copySummary() {
    const source = copyPreview.current;
    const current = revision.current;
    try {
      await navigator.clipboard.writeText(summary);
      if (revision.current !== current || !source?.isConnected) return;
      setCopyStatus("Inspection summary copied.");
      track("epub_inspection_summary_copied");
    } catch {
      if (revision.current !== current || !source?.isConnected) return;
      setCopyStatus("Clipboard access is unavailable. The summary is selected for manual copying.");
      source.focus();
      source.select();
    }
  }

  return <PublicPageShell route={route} title={route.navLabel} eyebrow="EPUB Tools"
    description="See what’s inside an EPUB and estimate how long it will take to read. Your EPUB is inspected on your device and is not uploaded.">
    <section aria-labelledby="epub-select-heading" className={`rounded-xl border-2 border-dashed p-5 sm:p-7 ${dragging ? "border-primary bg-primary/10" : "border-border bg-card/65"}`}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}
      onDrop={(event) => { event.preventDefault(); setDragging(false); void inspect(event.dataTransfer.files); }}>
      <div className="flex flex-wrap items-start gap-4">
        <div className="rounded-lg bg-primary/10 p-3"><FileArchive className="size-6 text-primary" aria-hidden="true" /></div>
        <div className="min-w-0 flex-1 space-y-2">
          <h2 id="epub-select-heading" className="font-serif text-xl font-bold">Select an EPUB</h2>
          <p id="epub-file-help" className="text-sm text-muted-foreground">Choose one file or drop it here. Inspection leaves the original file intact.</p>
          <div className="relative inline-flex">
            <input ref={control} id="epub-file" type="file" accept=".epub,application/epub+zip" aria-describedby="epub-file-help"
              className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0"
              onChange={(event) => { if (event.target.files) void inspect(Array.from(event.target.files)); }} />
            <label htmlFor="epub-file" className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground peer-hover:bg-primary/90 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
              Choose EPUB file
            </label>
          </div>
          {fileName && <p className="break-all text-sm text-muted-foreground" dir="auto">{fileName}</p>}
        </div>
      </div>
      {(busy || result || fileName) && <Button type="button" variant="outline" className="mt-4 min-h-11" onClick={() => {
        clear();
        setStatus(busy ? "Inspection cancelled." : "File cleared.");
      }}>{busy ? "Cancel inspection" : "Clear file"}</Button>}
      {error && <p role="alert" className="mt-4 rounded-md border border-red-400/50 p-3 text-sm text-red-200">{error}</p>}
      <p role="status" aria-live="polite" className={busy || status ? "mt-3 text-sm text-muted-foreground" : "sr-only"}>
        {busy ? "Inspecting EPUB locally…" : status}
      </p>
    </section>

    {result && <div key={revision.current} className="space-y-5" aria-label="Inspection results">
      <section className="rounded-xl border border-border bg-card p-5 sm:p-6" aria-labelledby="epub-result-heading">
        <div className="grid min-w-0 gap-5 sm:grid-cols-[minmax(8rem,10rem)_minmax(0,1fr)]">
          <div className="order-last sm:order-first"><CoverPreview cover={result.cover} title={result.titles[0]} /></div>
          <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
            <p className="text-sm text-muted-foreground">EPUB {result.version} · {formatEpubSize(result.fileBytes)}</p>
            <h2 id="epub-result-heading" className="font-serif text-2xl font-bold sm:text-3xl" dir="auto">{result.titles[0] ?? "Book title not specified"}</h2>
            <p className="text-sm text-muted-foreground" dir="auto">{result.creators.length ? result.creators.join(" · ") : "Creator not specified in this EPUB."}</p>
            <dl className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
              <div><dt className="text-sm text-muted-foreground">{result.partial ? "Partial estimated word count" : "Estimated word count"}</dt>
                <dd className="mt-1 text-2xl font-semibold">{result.words === null ? "Unavailable" : formatNumber(result.words, 0)}</dd></div>
              <div><dt className="text-sm text-muted-foreground">Estimated reading time</dt>
                <dd className="mt-1 text-2xl font-semibold">{estimate ? formatDuration(estimate.readingMinutes) : "Unavailable"}</dd></div>
            </dl>
            <p className="text-sm text-muted-foreground">{result.documents.filter((document) => document.included).length} counted content documents.
              {result.partial && " Estimates cover only the content successfully counted."}</p>
          </div>
        </div>
      </section>

      {result.warnings.length > 0 && <details className={details}>
        <summary className="cursor-pointer py-2 font-semibold">Inspection notes ({result.warnings.length})</summary>
        <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
          {result.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
        </ul>
      </details>}

      {result.words !== null && <section className={details} aria-labelledby="epub-estimates-heading">
        <h2 id="epub-estimates-heading" className="font-serif text-xl font-bold">Reading length</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><label htmlFor="epub-wpm" className="text-sm font-medium">Reading speed (words per minute)</label>
            <Input id="epub-wpm" className="min-h-11" inputMode="decimal" value={wpm} onChange={(event) => setWpm(event.target.value)} aria-invalid={!!speed.error} aria-describedby={speed.error ? "epub-wpm-error" : undefined} />
            {speed.error && <p id="epub-wpm-error" className="text-sm text-red-300">{speed.error}</p>}</div>
          <div className="space-y-1"><label htmlFor="epub-daily" className="text-sm font-medium">Daily reading (minutes)</label>
            <Input id="epub-daily" className="min-h-11" inputMode="decimal" value={daily} onChange={(event) => setDaily(event.target.value)} aria-invalid={!!duration.error} aria-describedby={duration.error ? "epub-daily-error" : undefined} />
            {duration.error && <p id="epub-daily-error" className="text-sm text-red-300">{duration.error}</p>}</div>
        </div>
        <label className="my-2 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={listen}
          onChange={(event) => setListen(event.target.checked)} /> Show listening estimate at {DEFAULT_NARRATION_WPM} WPM</label>
        <FactList facts={estimateItems.map(({ label, value }) => ({ label, values: [value] }))} />
        <p className="mt-3 text-sm text-muted-foreground">Printed pages use 250–300 words per page. A reference novel is 80,000 words. These estimates are independent of an e-reader’s pagination.</p>
      </section>}

      <details className={details}>
        <summary className="cursor-pointer py-2 font-semibold">Book metadata</summary>
        <p className="mb-3 text-sm text-muted-foreground">These values come from the EPUB’s package document.</p>
        <FactList facts={[{ label: "Titles", values: result.titles }, { label: "Creators", values: result.creators }, ...result.metadata]} />
        {result.extensions.length > 0 && <><h3 className="mb-2 mt-4 font-semibold">Recognized application metadata</h3><FactList facts={result.extensions} /></>}
        {result.unknownMetadata > 0 && <p className="mt-2 text-sm text-muted-foreground">{result.unknownMetadata} unrecognized metadata entries.</p>}
      </details>
      <ContentDocuments documents={result.documents} wpm={speed.value} />
      <details className={details}>
        <summary className="cursor-pointer py-2 font-semibold">File and structure</summary>
        <FactList facts={result.structure} />
      </details>
      <section className={details} aria-labelledby="epub-summary-heading">
        <h2 id="epub-summary-heading" className="font-serif text-xl font-bold">Copy inspection summary</h2>
        <div className="my-2 grid gap-x-3 sm:grid-cols-2">
          {([["title", "Include title and creators"], ["metadata", "Include additional metadata"], ["structure", "Include technical details"], ["link", "Include a link to this tool"]] as const).map(([field, label]) =>
            <label className="flex min-h-11 items-center gap-2 text-sm" key={field}><input type="checkbox" className="size-4 accent-primary"
              checked={copyOptions[field]} onChange={(event) => setCopyOptions({ ...copyOptions, [field]: event.target.checked })} />{label}</label>)}
        </div>
        <label htmlFor="epub-summary" className="block text-sm font-medium">Summary preview</label>
        <textarea id="epub-summary" ref={copyPreview} value={summary} readOnly dir="auto" rows={7}
          className="my-2 w-full rounded-md border border-input bg-background p-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" />
        <Button type="button" className="min-h-11" onClick={() => void copySummary()}>Copy summary</Button>
        <p role="status" className={copyStatus ? "mt-2 text-sm text-muted-foreground" : "sr-only"}>{copyStatus}</p>
      </section>
    </div>}

    <PublicSection title="How to count words in an EPUB">
      <p>Select a supported EPUB 2 or EPUB 3 file from your device. The inspector displays embedded book information and estimates how many words occur in its main reading order. Expand the content list for the count and inclusion status of each document.</p>
      <p>Different apps count contractions, numbers, hyphenated terms, and languages without spaces differently. This inspector uses language-aware word segmentation when available and falls back to Unicode letter and number groups. It excludes markup and recognized navigation, non-linear, and cover documents. Notes, front matter, and chapter headings can be part of the reading text.</p>
    </PublicSection>
    <PublicSection title="How long will this ebook take to read?">
      <p>The reading estimate starts at 250 words per minute and 30 reading minutes each day. The 250–300 words-per-page range gives a rough reading comparison. Ebook display pagination varies with font size, device, and layout. Use the <Link href={getCanonicalPath(seoRoutes.wordCountToPages.path)} className="text-primary underline">Word Count to Pages Calculator</Link> to plan a printed copy.</p>
      <p>Use the <Link href="/tools/reading-calculator/" className="text-primary underline" onClick={() => track("epub_inspector_to_calculator")}>Fanfiction Reading Calculator</Link> for more reading and listening plans.</p>
    </PublicSection>
    <PublicSection title="Supported files and privacy">
      <p>The inspector works with supported EPUB 2 and EPUB 3 files, including many fanfiction downloads and FanFicBinder exports. Image-only, protected, fixed-layout, damaged, or unusually large books may yield partial or unavailable results. There is no OCR or DRM removal. For conformance checking, use <a href="https://github.com/w3c/epubcheck" className="text-primary underline">EPUBCheck</a>.</p>
      <p>Your EPUB, cover, and metadata stay in this browser tab. Clear the file or leave the page to release it. The inspector displays embedded descriptions and sources as text without visiting their URLs. Deflated EPUBs require browser support for raw DEFLATE.</p>
      <p>Limits include a 64 MiB EPUB, up to 5,000 archive entries, and a 45-second inspection window. Oversized or unsupported parts can affect which results are available.</p>
      <p>To correct supported book details, use the <Link href="/tools/epub-metadata-editor/" className="text-primary underline">EPUB Metadata Editor</Link> to download a new copy with updated metadata.</p>
      <p>To replace or add an embedded cover, use the <Link href="/tools/epub-cover-changer/" className="text-primary underline">EPUB Cover Changer</Link>. It preserves the original EPUB and image files.</p>
      <p><Link href="/" className="text-primary underline">Create an EPUB with the converter</Link>{tools.some((tool) => tool.id === "fanfiction-wrapped") && <> or <Link href="/tools/fanfiction-wrapped/" className="text-primary underline">make a reading recap</Link></>}.</p>
    </PublicSection>
  </PublicPageShell>;
}

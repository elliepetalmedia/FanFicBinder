import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { ReadingCalculatorGuide } from "@/components/reading/ReadingCalculatorGuide";
import { useSEO } from "@/hooks/useSEO";
import { getCanonicalPath } from "@/lib/publicUrls";
import { seoRoutes } from "@/lib/seo";
import {
  DEFAULT_READING_WPM, DEFAULT_DAILY_MINUTES, DEFAULT_NARRATION_WPM, MAX_WORD_COUNT,
  parseNumericInput, calculateReading, calculateProgress, calculateDeadline,
  calculateListening, sumStoryWords, formatDuration, formatNumber, buildReadingSummary,
} from "@/lib/readingCalculator";
import { trackReadingCalculatorEvent, type ReadingCalculatorEvent } from "@/lib/readingCalculatorAnalytics";

const presets = [150, 200, 250, 300, 400];
const inputClass = "min-h-11 bg-background";
const disclosureClass = "rounded-xl border border-border bg-card/50 p-4 sm:p-5";
const summaryClass = "cursor-pointer min-h-11 py-2 font-semibold text-foreground marker:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary";

function NumericField({ id, label, value, error, hint, onChange, onBlur, decimal = false }: {
  id: string; label: string; value: string; error: string | null; hint?: string;
  onChange: (value: string) => void; onBlur: () => void; decimal?: boolean;
}) {
  return (
    <div className="space-y-2 min-w-0">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <Input id={id} type="text" inputMode={decimal ? "decimal" : "numeric"} autoComplete="off" maxLength={40}
        value={value} onChange={(event) => onChange(event.target.value)} onBlur={onBlur}
        aria-invalid={!!error} aria-describedby={`${id}-help`} className={inputClass} />
      <p id={`${id}-help`} className={`text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>
        {error || hint}
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="space-y-1"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="text-lg font-semibold tabular-nums break-words">{value}</dd></div>;
}

export default function ReadingCalculator() {
  useSEO(seoRoutes.readingCalculator);
  const [multiple, setMultiple] = useState(false);
  const [wordInput, setWordInput] = useState("");
  const [stories, setStories] = useState([{ id: 1, value: "" }, { id: 2, value: "" }]);
  const nextStoryId = useRef(3);
  const [chapterInput, setChapterInput] = useState("");
  const [speedInput, setSpeedInput] = useState(String(DEFAULT_READING_WPM));
  const [dailyInput, setDailyInput] = useState(String(DEFAULT_DAILY_MINUTES));
  const [progressMode, setProgressMode] = useState<"words" | "percent">("percent");
  const [progressInput, setProgressInput] = useState("0");
  const [deadlineInput, setDeadlineInput] = useState("");
  const [narrationInput, setNarrationInput] = useState(String(DEFAULT_NARRATION_WPM));
  const [playbackInput, setPlaybackInput] = useState("1");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const emitted = useRef(new Set<ReadingCalculatorEvent>());
  const [shareOptions, setShareOptions] = useState({ pages: true, novels: true, schedule: true, chapters: false, progress: false, deadline: false, listening: false });
  const [copyStatus, setCopyStatus] = useState("");
  const [manualCopy, setManualCopy] = useState(false);
  const [copying, setCopying] = useState(false);
  const copyPending = useRef(false);

  const wordsField = parseNumericInput(wordInput, { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true, thousands: true });
  const storyFields = stories.map((story) => parseNumericInput(story.value, { label: "Word count", min: 0, max: MAX_WORD_COUNT, integer: true, thousands: true }));
  let words = multiple ? null : wordsField.value;
  let collectionError: string | null = null;
  if (multiple && storyFields.every((field) => field.value !== null && !field.error)) {
    try { words = sumStoryWords(storyFields.map((field) => field.value!)); }
    catch { collectionError = `Combined word count must not exceed ${formatNumber(MAX_WORD_COUNT)}.`; }
  }
  const speed = parseNumericInput(speedInput, { label: "Reading speed", min: 1, max: 2000 });
  const daily = parseNumericInput(dailyInput, { label: "Daily reading time", min: 1, max: 1440 });
  const chapters = parseNumericInput(chapterInput, { label: "Chapter count", min: 1, max: words !== null && words > 0 ? Math.min(words, 1_000_000) : 1_000_000, integer: true, optional: true, thousands: true });
  const estimate = words !== null && speed.value !== null && daily.value !== null && (multiple || !chapters.error)
    ? calculateReading({ words, readingWpm: speed.value, dailyMinutes: daily.value, chapters: multiple ? undefined : chapters.value ?? undefined }) : null;
  const progressField = parseNumericInput(progressInput, { label: progressMode === "percent" ? "Percentage completed" : "Words read", min: 0, max: progressMode === "percent" ? 100 : words ?? MAX_WORD_COUNT, integer: progressMode === "words", thousands: progressMode === "words" });
  const progress = estimate && progressField.value !== null
    ? calculateProgress(estimate.words, estimate.readingWpm, estimate.dailyMinutes, { mode: progressMode, value: progressField.value }) : null;
  const deadlineField = parseNumericInput(deadlineInput, { label: "Days available", min: 1, max: 36500, integer: true });
  const deadline = estimate && progress && deadlineField.value !== null
    ? calculateDeadline({ remainingWords: progress.remainingWords, readingWpm: estimate.readingWpm, days: deadlineField.value, chapters: estimate.chapters ?? undefined, totalWords: estimate.words }) : null;
  const narration = parseNumericInput(narrationInput, { label: "Narration speed", min: 1, max: 2000 });
  const playback = parseNumericInput(playbackInput, { label: "Playback speed", min: 0.25, max: 4 });
  const listening = estimate && narration.value !== null && playback.value !== null
    ? calculateListening(estimate.words, narration.value, playback.value) : null;
  const shareReady = estimate && (!shareOptions.progress || progress) && (!shareOptions.deadline || deadline) && (!shareOptions.listening || listening !== null);
  const shareText = shareReady && estimate ? buildReadingSummary(estimate, {
    includePages: shareOptions.pages, includeNovelEquivalents: shareOptions.novels, includeSchedule: shareOptions.schedule,
    includeChapterAverages: shareOptions.chapters,
    progress: shareOptions.progress ? progress ?? undefined : undefined,
    deadline: shareOptions.deadline ? deadline ?? undefined : undefined,
    listeningMinutes: shareOptions.listening ? listening ?? undefined : undefined,
  }) : "";
  useEffect(() => { setCopyStatus(""); }, [shareText]);

  function trackOnce(event: ReadingCalculatorEvent) {
    if (!emitted.current.has(event)) {
      emitted.current.add(event);
      trackReadingCalculatorEvent(event);
    }
  }
  function blur(id: string, plan = false) {
    setTouched((previous) => ({ ...previous, [id]: true }));
    if (estimate && estimate.words > 0) trackOnce("reading_calculator_used");
    if (plan && deadline && estimate && estimate.words > 0) trackOnce("reading_plan_created");
  }
  function error(id: string, value: string, message: string | null) {
    return touched[id] || value.trim() ? message : null;
  }
  async function copySummary() {
    if (!shareText || copyPending.current) return;
    copyPending.current = true;
    setCopying(true);
    setCopyStatus("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(shareText);
      setCopyStatus("Reading summary copied to clipboard.");
      setManualCopy(false);
      trackReadingCalculatorEvent("reading_stats_copied");
    } catch {
      setCopyStatus("Copying is unavailable. Select and copy the summary below manually.");
      setManualCopy(true);
    } finally { copyPending.current = false; setCopying(false); }
  }

  return (
    <PublicPageShell route={seoRoutes.readingCalculator} eyebrow="Reading Tools" title="Fanfiction Reading Calculator"
      description="Turn a story’s word count into reading time, pages, and a plan that fits your day. No story URL, upload, or account needed.">
      <section aria-labelledby="calculator-heading" className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="calculator-heading" className="text-2xl font-bold font-serif">Plan your next read</h2>
          <div role="group" aria-label="Story mode" className="flex flex-wrap gap-2">
            <Button type="button" variant={!multiple ? "default" : "outline"} aria-pressed={!multiple} onClick={() => setMultiple(false)} className="min-h-11">Single story</Button>
            <Button type="button" variant={multiple ? "default" : "outline"} aria-pressed={multiple} onClick={() => setMultiple(true)} className="min-h-11">Multiple stories</Button>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">Enter numbers only. Calculations stay in this tab and update as you type; nothing is fetched or saved.</p>
        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-5">
            {multiple ? <fieldset className="space-y-3">
              <legend className="font-semibold mb-2">Story word counts</legend>
              <p className="text-sm text-muted-foreground">Up to 50 stories, with a combined limit of {formatNumber(MAX_WORD_COUNT)} words. Chapter averages are available in single-story mode.</p>
              {stories.map((story, index) => <div key={story.id} className="flex items-start gap-2">
                <div className="flex-1 min-w-0"><NumericField id={`story-${story.id}`} label={`Story ${index + 1} word count`} value={story.value}
                  onChange={(value) => setStories((previous) => previous.map((item) => item.id === story.id ? { ...item, value } : item))}
                  onBlur={() => blur(`story-${story.id}`)} error={error(`story-${story.id}`, story.value, storyFields[index].error)} /></div>
                <Button type="button" variant="outline" className="mt-7 min-h-11" disabled={stories.length === 1} aria-label={`Remove story ${index + 1}`}
                  onClick={() => setStories((previous) => previous.filter((item) => item.id !== story.id))}>Remove</Button>
              </div>)}
              <Button type="button" variant="outline" className="min-h-11" disabled={stories.length >= 50}
                onClick={() => setStories((previous) => [...previous, { id: nextStoryId.current++, value: "" }])}>Add story</Button>
              {collectionError && <p className="text-sm text-destructive">{collectionError}</p>}
            </fieldset> : <>
              <NumericField id="story-words" label="Story word count" value={wordInput} onChange={setWordInput} onBlur={() => blur("story-words")}
                error={error("story-words", wordInput, wordsField.error)} hint="For example, 120,000. Whole words from 0 to 1,000,000,000; commas or grouped spaces are accepted." />
              <NumericField id="story-chapters" label="Chapter count (optional)" value={chapterInput} onChange={setChapterInput} onBlur={() => blur("story-chapters")}
                error={error("story-chapters", chapterInput, chapters.error)} hint="Leave blank if unknown. Whole chapters from 1 to 1,000,000." />
            </>}
            <NumericField id="reading-speed" label="Reading speed (words per minute)" value={speedInput} onChange={setSpeedInput} onBlur={() => blur("reading-speed")}
              error={error("reading-speed", speedInput, speed.error)} decimal hint="Use your own pace, from 1 to 2,000 WPM. These presets are illustrative, not a speed test." />
            <div role="group" aria-label="Reading speed presets" className="flex flex-wrap gap-2">
              {presets.map((preset) => <Button key={preset} type="button" variant={speedInput === String(preset) ? "default" : "outline"}
                aria-pressed={speedInput === String(preset)} className="min-h-11" onClick={() => { setSpeedInput(String(preset)); if (estimate && estimate.words > 0) trackOnce("reading_calculator_used"); }}>{preset} WPM</Button>)}
            </div>
            <NumericField id="daily-minutes" label="Daily reading time (minutes)" value={dailyInput} onChange={setDailyInput} onBlur={() => blur("daily-minutes")}
              error={error("daily-minutes", dailyInput, daily.error)} decimal hint="From 1 to 1,440 minutes per day. Breaks and rereading can add time." />
          </div>
          <div className="rounded-xl border border-primary/30 bg-card p-5 sm:p-6 min-w-0 self-start space-y-5" aria-labelledby="estimates-heading">
            <h3 id="estimates-heading" className="text-xl font-serif font-bold">{multiple ? "Combined reading estimates" : "Full-story estimates"}</h3>
            {estimate ? <>
              <p className="text-3xl font-bold font-serif text-primary tabular-nums" data-testid="reading-duration">{formatDuration(estimate.readingMinutes)}</p>
              <p className="text-sm text-muted-foreground">Estimated reading time at {formatNumber(estimate.readingWpm)} WPM.</p>
              <dl className="grid gap-5 sm:grid-cols-2">
                <Stat label={multiple ? "Combined word count" : "Total word count"} value={formatNumber(estimate.words)} />
                <Stat label="Estimated printed pages" value={`${formatNumber(estimate.pagesMin)}–${formatNumber(estimate.pagesMax)}`} />
                <Stat label="Reference novel equivalents" value={formatNumber(estimate.novelEquivalents, 4)} />
                <Stat label={`Reading days at ${formatNumber(estimate.dailyMinutes)} min/day`} value={formatNumber(estimate.readingDays)} />
                {estimate.wordsPerChapter !== null && estimate.minutesPerChapter !== null && <>
                  <Stat label="Average words per chapter" value={formatNumber(estimate.wordsPerChapter, 2)} />
                  <Stat label="Average time per chapter" value={formatDuration(estimate.minutesPerChapter)} />
                </>}
              </dl>
              <p className="text-sm text-muted-foreground">The rough reading comparison assumes 250–300 words per page and 80,000 words per reference novel.</p>
            </> : <p className="text-muted-foreground min-h-32">Enter a valid word count and reading settings to see your estimates. In multiple-story mode, complete or remove every entry.</p>}
          </div>
        </div>
      </section>

      <section aria-labelledby="more-planning-heading" className="space-y-4">
        <h2 id="more-planning-heading" className="text-2xl font-bold font-serif">Progress, deadlines, and listening</h2>
        <details className={disclosureClass}>
          <summary className={summaryClass}>Reading progress</summary>
          <div className="mt-4 space-y-4">
            <label htmlFor="progress-mode" className="block text-sm font-medium">Measure progress by</label>
            <select id="progress-mode" value={progressMode} onChange={(event) => { setProgressMode(event.target.value as "words" | "percent"); setProgressInput("0"); }} className={`${inputClass} border border-input rounded-md px-3 w-full`}>
              <option value="percent">Percentage completed</option><option value="words">Words read</option>
            </select>
            <NumericField id="reading-progress" label={progressMode === "percent" ? "Percentage completed" : "Words read"} value={progressInput} onChange={setProgressInput} onBlur={() => blur("reading-progress")}
              decimal={progressMode === "percent"} error={error("reading-progress", progressInput, progressField.error)} hint={progressMode === "percent" ? "From 0 to 100%." : "Whole words, no more than the total word count."} />
            {progress ? <dl className="grid gap-4 sm:grid-cols-3">
              <Stat label="Remaining words" value={formatNumber(progress.remainingWords, 2)} />
              <Stat label="Remaining reading time" value={formatDuration(progress.remainingMinutes)} />
              <Stat label="Remaining reading days" value={formatNumber(progress.remainingDays)} />
            </dl> : <p className="text-sm text-muted-foreground">Enter valid story settings and progress to see what remains.</p>}
            {progress?.remainingWords === 0 && <p>{multiple ? "This reading list is complete." : "This story is complete."} No reading time remains.</p>}
          </div>
        </details>
        <details className={disclosureClass}>
          <summary className={summaryClass}>Reading deadline planner</summary>
          <div className="mt-4 space-y-4">
            <p className="text-sm text-muted-foreground">This plan uses remaining words from Reading progress (0% read by default). Enter a number of days, rather than a calendar date.</p>
            <NumericField id="deadline-days" label="Days available to finish" value={deadlineInput} onChange={setDeadlineInput} onBlur={() => blur("deadline-days", true)}
              error={error("deadline-days", deadlineInput, deadlineField.error)} hint="Whole days from 1 to 36,500. Zero or negative deadlines are not valid." />
            {deadline ? <>
              <dl className="grid gap-4 sm:grid-cols-3">
                <Stat label="Required words per day (average)" value={formatNumber(deadline.wordsPerDay, 2)} />
                <Stat label="Required reading time per day" value={formatDuration(deadline.minutesPerDay)} />
                {deadline.chaptersPerDay !== null && <Stat label="Approximate chapters per day" value={formatNumber(deadline.chaptersPerDay, 2)} />}
              </dl>
              <p className="text-sm text-muted-foreground">These are daily averages, not a rigid chapter schedule. Chapters may vary in length.</p>
              {deadline.minutesPerDay > 1440 && <p className="text-destructive">This target requires more than 24 hours of reading per day at your chosen pace. Allow more days.</p>}
              {deadline.remainingWords === 0 && <p>Already complete: no daily reading is required.</p>}
            </> : <p className="text-sm text-muted-foreground">A valid word count, reading speed, progress, and deadline are needed for a plan.</p>}
          </div>
        </details>
        <details className={disclosureClass}>
          <summary className={summaryClass}>Listening time</summary>
          <div className="mt-4 space-y-4">
            <p className="text-sm text-muted-foreground">Estimate the whole story or combined list. Narration pace is separate from your reading pace. This calculator does not generate audio.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumericField id="narration-speed" label="Narration speed (words per minute)" value={narrationInput} onChange={setNarrationInput} onBlur={() => blur("narration-speed")}
                decimal error={error("narration-speed", narrationInput, narration.error)} hint="Illustrative default: 150 WPM. Accepts 1–2,000 WPM." />
              <div className="space-y-2"><label htmlFor="playback-speed" className="block text-sm font-medium">Playback speed</label>
                <select id="playback-speed" value={playbackInput} onChange={(event) => setPlaybackInput(event.target.value)} onBlur={() => blur("playback-speed")} className={`${inputClass} border border-input rounded-md px-3 w-full`}>
                  {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3].map((value) => <option key={value} value={value}>{value.toFixed(2).replace(/0$/, "")}×</option>)}
                </select>
                <p className="text-sm text-muted-foreground">1× is the original narration pace.</p>
              </div>
            </div>
            {listening !== null ? <p className="text-lg font-semibold">Estimated listening duration: {formatDuration(listening)}</p> : <p className="text-sm text-muted-foreground">Enter valid story and narration settings for a listening estimate.</p>}
          </div>
        </details>
      </section>

      <PublicSection title="Share your reading stats">
        <p className="text-sm text-muted-foreground">Only the numbers you choose and the calculator link are included. No story names, source URLs, or private content are collected here.</p>
        <details className={disclosureClass}>
          <summary className={summaryClass}>Choose what to include</summary>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {([
              ["pages", "Estimated printed pages"], ["novels", "Reference novel equivalents"], ["schedule", "Daily reading schedule"],
              ["chapters", "Chapter averages (if known)"], ["progress", "Remaining progress"], ["deadline", "Deadline plan"], ["listening", "Listening duration"],
            ] as const).map(([key, label]) => <label key={key} className="min-h-11 flex items-center gap-3 text-sm">
              <input type="checkbox" checked={shareOptions[key]} onChange={(event) => { setShareOptions((previous) => ({ ...previous, [key]: event.target.checked })); setCopyStatus(""); }} className="h-4 w-4 accent-primary" />{label}
            </label>)}
          </div>
        </details>
        <Button type="button" className="min-h-11" onClick={copySummary} disabled={!shareText || copying}>{copying ? "Copying…" : "Copy reading summary"}</Button>
        {!shareText && <p className="text-sm text-muted-foreground">Complete the calculator and any selected optional estimates before copying.</p>}
        <p role="status" aria-live="polite" className="text-sm min-h-6">{copyStatus}</p>
        {manualCopy && shareText && <div className="space-y-2"><label htmlFor="manual-summary" className="block text-sm font-medium">Reading summary for manual copying</label>
          <textarea id="manual-summary" readOnly value={shareText} rows={12} className="w-full rounded-md border border-input bg-background p-3 text-sm" onFocus={(event) => event.currentTarget.select()} />
        </div>}
      </PublicSection>
      <PublicSection title="Take your next read offline">
        <p>Want to read your favorite fanfiction offline? <Link href="/" onClick={() => trackReadingCalculatorEvent("calculator_to_converter")} className="text-primary underline underline-offset-4">Create an EPUB or Reader Mode HTML file with FanFicBinder</Link>. You choose which chapters to add.</p>
        <p>Already have an EPUB? Update its library details with the <Link href="/tools/epub-metadata-editor/" className="text-primary underline underline-offset-4">EPUB Metadata Editor</Link>. Metadata edits leave chapter content unchanged.</p>
        <p className="text-sm text-muted-foreground">Calculator inputs are not saved or sent to analytics. See our <Link href="/privacy/" className="text-primary underline underline-offset-4">privacy policy</Link>.</p>
      </PublicSection>
      <ReadingCalculatorGuide />
      <PublicSection title="Plan a printed copy">
        <p>Use the <Link href={getCanonicalPath(seoRoutes.wordCountToPages.path)} className="text-primary underline underline-offset-4">Word Count to Pages Calculator</Link> for publication pages, front matter, and physical leaves. The <Link href={getCanonicalPath(seoRoutes.bookbindingCalculators.path)} className="text-primary underline underline-offset-4">bookbinding calculators</Link> also cover signatures, paper, spine width, and cover dimensions.</p>
      </PublicSection>
      <PublicSection title="Make a reading recap">
        <p>Turn your reading statistics into a personalized card with <Link href="/tools/fanfiction-wrapped/" className="text-primary underline underline-offset-4">Fanfiction Wrapped &amp; Reading Recap</Link>. Choose what to include; no statistics transfer automatically.</p>
      </PublicSection>
    </PublicPageShell>
  );
}

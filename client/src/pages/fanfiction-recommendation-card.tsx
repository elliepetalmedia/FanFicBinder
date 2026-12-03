import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { useSEO } from "@/hooks/useSEO";
import { seoRoutes } from "@/lib/seo";
import { tools } from "@/lib/tools";
import {
  EMPTY_RECOMMENDATION, EXAMPLE_RECOMMENDATIONS, buildRecommendation, getRecommendationCardContent,
  buildRecommendationText, RECOMMENDATION_FIELDS, RECOMMENDATION_CANONICAL_URL, RECOMMENDATION_LIMITS, RATING_OPTIONS, STATUS_OPTIONS, WARNING_OPTIONS, visibilityDefaults,
  type RecommendationInput, type RecommendationField,
} from "@/lib/recommendation";
import {
  RECOMMENDATION_TEMPLATES, RECOMMENDATION_FORMATS, RECOMMENDATION_PALETTES,
  renderRecommendationCard, recommendationCanvasToPngBlob, getRecommendationPngFilename,
} from "@/lib/recommendationCard";

const route = seoRoutes.recommendationCard;
const canonical = RECOMMENDATION_CANONICAL_URL;
const control = "min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const fieldLabels: Record<RecommendationField, string> = { author: "Author", fandom: "Fandoms", pairing: "Relationships", source: "Source or platform", url: "Original story URL", words: "Word count", chapters: "Chapter count", status: "Completion status", rating: "Content rating", warnings: "Content warnings", tags: "Tropes and tags", review: "Personal recommendation", personalRating: "Personal rating", estimates: "Reading estimates" };
const templatePalettes = { minimalist: "paper", academia: "midnight", romantic: "rose", editorial: "paper", readingRec: "ocean" } as const;
const disclosure = "rounded-lg border border-border bg-card/50 p-4";
type Action = "download" | "copy" | "shareImage" | "shareText";
type Event =
  | "recommendation_card_started" | "recommendation_card_generated"
  | "recommendation_card_image_downloaded" | "recommendation_text_copied"
  | "recommendation_share_completed" | "recommendation_to_converter";

function track(event: Event) {
  try {
    (window as Window & { gtag?: (...args: unknown[]) => void }).gtag?.("event", event, {
      send_to: "G-JSR0ENQPEY", page_location: canonical, page_referrer: "",
    });
  } catch {
    // A blocked analytics script has no effect on the editor.
  }
}

function Field({ name, label, error, children }: { name: string; label: string; error?: string; children: ReactNode }) {
  return <div className="min-w-0 space-y-1">
    <label htmlFor={`rec-${name}`} className="block text-sm font-medium">{label}</label>
    {children}
    {error && <p id={`rec-error-${name}`} className="text-sm text-red-300">{error}</p>}
  </div>;
}

export default function RecommendationCard() {
  useSEO(route);
  const [personal, setPersonal] = useState<RecommendationInput>(EMPTY_RECOMMENDATION);
  const [exampleIndex, setExampleIndex] = useState<number | null>(null);
  const [exampleDraft, setExampleDraft] = useState<RecommendationInput>(EMPTY_RECOMMENDATION);
  const [personalVisibility, setPersonalVisibility] = useState(visibilityDefaults);
  const [exampleVisibility, setExampleVisibility] = useState(visibilityDefaults);
  const [template, setTemplate] = useState<Parameters<typeof renderRecommendationCard>[2]>("minimalist");
  const [format, setFormat] = useState<Parameters<typeof renderRecommendationCard>[3]>("square");
  const [palette, setPalette] = useState<Parameters<typeof renderRecommendationCard>[4]>("paper");
  const [accent, setAccent] = useState("");
  const [style, setStyle] = useState<"plain" | "markdown">("plain");
  const [attempt, setAttempt] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [renderedKey, setRenderedKey] = useState("");
  const [exportFile, setExportFile] = useState<{ key: string; file: File } | null>(null);
  const [sharePreparationFailed, setSharePreparationFailed] = useState("");
  const [imageError, setImageError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textPreview = useRef<HTMLTextAreaElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const previewFeedback = useRef<HTMLParagraphElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const requested = useRef(false);

  const draft = exampleIndex === null ? personal : exampleDraft;
  const update = (change: Partial<RecommendationInput>) => {
    const setDraft = exampleIndex === null ? setPersonal : setExampleDraft;
    setDraft((previous) => ({ ...previous, ...change }));
    setStatus("");
  };
  const visibility = exampleIndex === null ? personalVisibility : exampleVisibility;
  const setVisibility = exampleIndex === null ? setPersonalVisibility : setExampleVisibility;
  const result = useMemo(() => buildRecommendation(
    draft.warningMode === "custom" ? draft : { ...draft, warnings: [] }, visibility,
  ), [draft, visibility]);
  const model = result.model;
  const content = useMemo(() => model ? { ...getRecommendationCardContent(model), example: exampleIndex !== null } : null, [model, exampleIndex]);
  const key = JSON.stringify([content, template, format, palette, accent]);
  const exampleLabel = exampleIndex === null ? "" : "Fictional example\n\n";
  const shareText = model ? exampleLabel + buildRecommendationText(model, style) : "";
  const accessibleText = model ? exampleLabel + buildRecommendationText(model, "plain") : "";
  const ready = !!content && key === renderedKey;
  const currentFile = exportFile?.key === key ? exportFile.file : null;
  const fileSharingAvailable = typeof navigator !== "undefined"
    && typeof navigator.share === "function" && typeof navigator.canShare === "function";
  const preparingShare = ready && fileSharingAvailable && !currentFile && sharePreparationFailed !== key;

  useEffect(() => {
    setStatus("");
    setImageError("");
    setExportFile(null);
    setSharePreparationFailed("");
    if (!content || !canvas.current) {
      setRenderedKey("");
      return;
    }
    let current = true;
    let encodeTimer: number | undefined;
    const element = canvas.current;
    try {
      renderRecommendationCard(element, content, template, format, palette, accent || undefined);
      setRenderedKey(key);
      if (requested.current) track("recommendation_card_generated");
      // Prepare the file before the share click so native sharing keeps user activation.
      if (fileSharingAvailable) {
        encodeTimer = window.setTimeout(() => {
          recommendationCanvasToPngBlob(element).then((blob) => {
            if (current) setExportFile({ key, file: new File([blob], getRecommendationPngFilename(format), { type: "image/png" }) });
          }).catch(() => {
            if (current) setSharePreparationFailed(key);
          });
        }, 150);
      }
    } catch (error) {
      setRenderedKey("");
      setImageError(error instanceof RangeError ? error.message : "The image preview is unavailable. You can still use the text recommendation.");
      if (requested.current) requestAnimationFrame(() => previewFeedback.current?.focus());
    }
    requested.current = false;
    return () => { current = false; window.clearTimeout(encodeTimer); };
  }, [content, template, format, palette, accent, key, attempt, fileSharingAvailable]);

  function markStarted() {
    if (!started.current) {
      started.current = true;
      track("recommendation_card_started");
    }
  }

  function generate() {
    setSubmitted(true);
    if (!content) {
      if (!draft.title.trim()) titleInput.current?.focus();
      else requestAnimationFrame(() => errorSummary.current?.focus());
      return;
    }
    markStarted();
    requested.current = true;
    setAttempt((count) => count + 1);
  }

  function chooseExample(index: number) {
    markStarted();
    setSubmitted(false);
    setStatus("");
    setExampleIndex(index);
    setExampleDraft(EXAMPLE_RECOMMENDATIONS[index]);
    setExampleVisibility({ ...visibilityDefaults(), source: false, chapters: false, personalRating: false });
    setAttempt((count) => count + 1);
    requested.current = true;
    requestAnimationFrame(() => titleInput.current?.focus());
  }

  function resetDesign() {
    setTemplate("minimalist");
    setFormat("square");
    setPalette("paper");
    setAccent("");
  }

  async function perform(action: Action) {
    if (pending.current || !model || ((action === "download" || action === "shareImage") && !ready)) return;
    markStarted();
    pending.current = true;
    setBusy(true);
    setStatus("");
    try {
      if (action === "copy") {
        if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
        await navigator.clipboard.writeText(shareText);
        track("recommendation_text_copied");
        setStatus("Recommendation copied.");
      } else if (action === "download") {
        if (!canvas.current) throw new Error("Canvas unavailable");
        const blob = currentFile ?? await recommendationCanvasToPngBlob(canvas.current);
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        try {
          anchor.href = url;
          anchor.download = getRecommendationPngFilename(format);
          document.body.appendChild(anchor);
          anchor.click();
          track("recommendation_card_image_downloaded");
          setStatus("PNG download requested. Check your browser’s downloads.");
        } finally {
          anchor.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
        }
      } else {
        if (!navigator.share) {
          setStatus("Device sharing is unavailable. Use Download PNG or Copy recommendation.");
          return;
        }
        const payload: ShareData = { title: "Fanfiction recommendation", text: shareText, url: canonical };
        if (action === "shareImage") {
          if (!navigator.canShare) {
            setStatus("This browser does not support file sharing. Use Download PNG or Copy recommendation.");
            return;
          }
          if (!currentFile) {
            setStatus("The share image could not be prepared. Try Download PNG or Copy recommendation.");
            return;
          }
          payload.files = [currentFile];
        }
        if (navigator.canShare && !navigator.canShare(payload)) {
          setStatus("This device cannot share this format. Use Download PNG or Copy recommendation.");
          return;
        }
        await navigator.share(payload);
        track("recommendation_share_completed");
        setStatus("Device share completed.");
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") setStatus("Sharing cancelled.");
      else if (action === "copy") {
        setStatus("Clipboard access failed. The recommendation text is selected for manual copying.");
        textPreview.current?.focus();
        textPreview.current?.select();
      } else setStatus("The operation failed. Try again, or copy the text recommendation.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const fieldError = (name: string) => (name !== "title" || submitted || draft.title) ? result.errors[name] : undefined;
  const fieldProps = (name: string) => ({
    id: `rec-${name}`,
    "aria-invalid": !!fieldError(name),
    "aria-describedby": fieldError(name) ? `rec-error-${name}` : undefined,
  });
  function input(name: "title" | "author" | "fandom" | "pairing" | "source" | "url" | "words" | "chapters" | "ratingCustom" | "personalRating", label: string, mode?: "numeric" | "url") {
    return <Field name={name} label={label} error={fieldError(name)}>
      <Input {...fieldProps(name)} ref={name === "title" ? titleInput : undefined} required={name === "title"} dir="auto"
        className="min-h-11" value={draft[name]} inputMode={mode} spellCheck={false} autoComplete="off"
        onChange={(event) => update({ [name]: event.target.value })} />
    </Field>;
  }

  return <PublicPageShell route={route} eyebrow="Reading Tools" title={route.navLabel}
    description="Create a card for a fic or web serial you recommend. Download the image or copy a text recommendation.">
    <div className="flex flex-wrap items-center gap-3">
      <a href="#recommendation-examples" className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4">Try a fictional example</a>
      {exampleIndex !== null && <Button type="button" variant="outline" className="min-h-11" onClick={() => { setExampleIndex(null); setSubmitted(false); }}>Return to my draft</Button>}
    </div>
    {exampleIndex !== null && <p role="status" className="rounded-md border border-primary/40 bg-card p-3 text-sm">Fictional example. Your personal draft is separate.</p>}
    <section id="recommendation-studio" aria-label="Recommendation studio" className="grid min-w-0 gap-8 lg:grid-cols-2 lg:items-start">
      <div className="min-w-0 space-y-5">
        <h2 className="text-xl font-bold font-serif">Story details</h2>
        {input("title", "Story title (required)")}
        {input("author", "Credited author or creator")}
        {input("url", "Original story URL", "url")}
        <p className="text-sm text-muted-foreground">Credit the creator and link to the original work when you can. Use HTTPS where possible. The tool checks the URL format without visiting the story.</p>

        <details className={disclosure}>
          <summary className="cursor-pointer py-2 font-medium">Fandom, length, and content labels</summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {input("fandom", "Fandoms")}
            {input("pairing", "Relationships or pairings")}
            {input("source", "Source or platform")}
            <Field name="status" label="Completion status">
              <select id="rec-status" className={control} value={draft.status} onChange={(event) => update({ status: event.target.value as RecommendationInput["status"] })}>
                <option value="">Unspecified</option>
                {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </Field>
            {input("words", "Word count", "numeric")}
            {input("chapters", "Chapter count", "numeric")}
            <Field name="rating" label="Content rating" error={fieldError("rating")}>
              <select {...fieldProps("rating")} className={control} value={draft.rating} onChange={(event) => update({ rating: event.target.value })}>
                <option value="">Unspecified</option>{RATING_OPTIONS.map((rating) => <option key={rating}>{rating}</option>)}<option value="custom">Custom rating</option>
              </select>
            </Field>
            {draft.rating === "custom" && input("ratingCustom", "Custom content rating")}
            <Field name="warningMode" label="Warning status" error={fieldError("warningMode")}>
              <select {...fieldProps("warningMode")} className={control} value={draft.warningMode}
                onChange={(event) => update({ warningMode: event.target.value as RecommendationInput["warningMode"] })}>
                <option value="unspecified">No warnings entered</option><option value="none">No warnings apply</option><option value="creator-chose-not-to-use">Creator chose not to use warnings</option><option value="unknown">Unknown warning status</option><option value="custom">List warnings</option>
              </select>
            </Field>
            {draft.warningMode === "custom" && <div className="sm:col-span-2">
              <Field name="warnings" label="Warnings (up to 8, one per line)" error={fieldError("warnings") || fieldError("warningCustom")}>
                <textarea {...fieldProps("warnings")} className={control} value={draft.warnings.join("\n")}
                  aria-invalid={!!(fieldError("warnings") || fieldError("warningCustom"))}
                  aria-describedby={fieldError("warnings") || fieldError("warningCustom") ? "rec-error-warnings" : undefined}
                  placeholder={WARNING_OPTIONS.slice(0, 2).join("\n")} rows={3} dir="auto" spellCheck={false}
                  onChange={(event) => update({ warnings: event.target.value.split("\n") })} />
              </Field>
            </div>}
          </div>
          <p className="mt-3 text-sm text-muted-foreground">Word counts can be up to 1 billion and chapter counts up to 1 million. Reading time uses 250 WPM, printed pages use 250–300 words per page, and a reference novel is 80,000 words.</p>
        </details>

        <details className={disclosure}>
          <summary className="cursor-pointer py-2 font-medium">Tags and personal recommendation</summary>
          <div className="mt-3 space-y-4">
            <Field name="tags" label={`Tropes and tags (up to ${RECOMMENDATION_LIMITS.tags}, one per line)`} error={fieldError("tags")}>
              <textarea {...fieldProps("tags")} className={control} value={draft.tags.join("\n")} rows={3}
                placeholder={"Slow burn\nFound family"} dir="auto" spellCheck={false}
                onChange={(event) => update({ tags: event.target.value.split("\n") })} />
            </Field>
            <Field name="review" label="Why I recommend it" error={fieldError("review")}>
              <textarea {...fieldProps("review")} className={control} value={draft.review} rows={4} placeholder={`Up to ${RECOMMENDATION_LIMITS.review} characters`} dir="auto" spellCheck={false}
                onChange={(event) => update({ review: event.target.value })} />
            </Field>
            {input("personalRating", "My personal rating (1–5)")}
          </div>
        </details>
        <details className={disclosure}>
          <summary className="cursor-pointer py-2 font-medium">Choose what to share</summary>
          <p className="mt-2 text-sm text-muted-foreground">The story title always appears. Select the original URL to include it. Reading estimates can reveal the approximate word count.</p>
          <div className="mt-3 grid gap-x-4 sm:grid-cols-2">
            {RECOMMENDATION_FIELDS.map((name) => {

              const available = !!model && (name === "warnings" || (name === "tags" ? model.tags.length > 0 : model[name] !== undefined));
              return <label key={name} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-primary" checked={visibility[name]} disabled={!available}
                  onChange={(event) => setVisibility({ ...visibility, [name]: event.target.checked })} />
                <span className={available ? undefined : "text-muted-foreground"}>{fieldLabels[name]}</span>
              </label>;
            })}
          </div>
        </details>
        {submitted && !model && <div className="rounded-md border border-red-400/60 p-3 text-sm text-red-300" role="alert" tabIndex={-1} ref={errorSummary}>
          <p className="font-semibold">Review these fields to generate a card.</p>
          <ul className="mt-1 list-disc pl-5">{Object.values(result.errors).map((error, index) => <li key={index}>{error}</li>)}</ul>
        </div>}
        <Button type="button" className="min-h-11" onClick={generate}>Generate card</Button>
      </div>

      <div className="min-w-0 space-y-4">
        <h2 className="text-xl font-bold font-serif">Card preview</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field name="template" label="Template">
            <select id="rec-template" className={control} value={template} onChange={(event) => {
              const next = event.target.value as typeof template;
              setTemplate(next);
              setPalette(templatePalettes[next]);
              setAccent("");
            }}>
              {RECOMMENDATION_TEMPLATES.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Field>
          <Field name="format" label="Image format">
            <select id="rec-format" className={control} value={format} onChange={(event) => setFormat(event.target.value as typeof format)}>
              {Object.entries(RECOMMENDATION_FORMATS).map(([id, item]) => <option key={id} value={id}>{id === "vertical" ? "Vertical story" : id === "portrait" ? "Portrait" : "Square"} · {item.width} × {item.height}</option>)}
            </select>
          </Field>
          <Field name="palette" label="Color palette">
            <select id="rec-palette" className={control} value={palette} onChange={(event) => setPalette(event.target.value as typeof palette)}>
              {RECOMMENDATION_PALETTES.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Field>
          <Field name="accent" label="Custom accent (optional)">
            <Input id="rec-accent" className="min-h-11" value={accent} onChange={(event) => setAccent(event.target.value)} placeholder="#A14B31" maxLength={7} spellCheck={false} />
          </Field>
        </div>
        <Button type="button" variant="outline" className="min-h-11" onClick={resetDesign}>Reset design</Button>
        <div className="overflow-hidden rounded-xl border border-border bg-card p-3">
          <canvas ref={canvas} className={ready ? "mx-auto block h-auto w-auto max-h-[34rem] max-w-full rounded object-contain" : "hidden"} role="img"
            aria-label="Recommendation card preview" aria-describedby={ready ? "rec-card-description" : undefined} />
          {ready && <p className="sr-only" id="rec-card-description">{accessibleText}</p>}
          {!ready && <p ref={previewFeedback} tabIndex={imageError ? -1 : undefined}
            className="px-4 py-10 text-center text-sm text-muted-foreground">
            {imageError || (draft.title.trim() && !model ? "Check the story details to update your preview." : "Enter a story title or load a fictional example to see a card here.")}
          </p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" disabled={!ready || busy} onClick={() => void perform("download")}>Download PNG</Button>
          <Button type="button" variant="outline" className="min-h-11" disabled={!ready || busy || preparingShare} onClick={() => void perform("shareImage")}>Share image</Button>
        </div>
        {content?.sourceUrl && <p className="break-words text-sm text-muted-foreground">The card includes the original URL as printed text. The text recommendation preserves the full link.</p>}
        <details className={disclosure} open={!!model}>
          <summary className="cursor-pointer py-2 font-medium">Text recommendation and image alternative</summary>
          <div className="mt-2 space-y-3">
            <Field name="text-style" label="Text format">
              <select id="rec-text-style" className={control} value={style} onChange={(event) => setStyle(event.target.value as typeof style)}>
                <option value="plain">Plain text</option><option value="markdown">Markdown</option>
              </select>
            </Field>
            <Field name="text-preview" label="Exact text to copy or share">
              <textarea id="rec-text-preview" ref={textPreview} className={control} rows={7} value={shareText} readOnly dir="auto" />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-11" disabled={!model || busy} onClick={() => void perform("copy")}>Copy recommendation</Button>
              <Button type="button" variant="outline" className="min-h-11" disabled={!model || busy} onClick={() => void perform("shareText")}>Share text</Button>
            </div>
          </div>
        </details>
        <p role="status" aria-live="polite" className="min-h-6 text-sm text-muted-foreground">{status}</p>
        
      </div>
    </section>

    <div id="recommendation-examples">
    <PublicSection title="Try a fictional recommendation">
      <p>Explore these made-up stories in a separate example draft. Your own story details stay available when you switch back.</p>
      <div className="flex flex-wrap gap-2">
        {EXAMPLE_RECOMMENDATIONS.map((example, index) => <Button type="button" key={example.title} variant="outline" className="min-h-11"
          aria-pressed={index === exampleIndex} onClick={() => chooseExample(index)}>{example.title}</Button>)}
        {exampleIndex !== null && <Button type="button" className="min-h-11" onClick={() => { setExampleIndex(null); setSubmitted(false); }}>Return to my draft</Button>}
      </div>
      {exampleIndex !== null && <p>Fictional example loaded. <a href="#recommendation-studio" className="text-primary underline">Return to the studio</a> to edit or compare templates.</p>}
    </PublicSection>

    </div>
    <PublicSection title="How to make a fanfic recommendation card">
      <p>Add a title and any details you want readers to see. Choose one of five designs, review the image and text, then download a square (1080 × 1080), portrait (1080 × 1350), or vertical story (1080 × 1920) PNG.</p>
      <p>Minimalist Literary puts the title and author first. Dark Academia uses ornamental framing, Romantic Fantasy adds botanical details, Fandom Editorial organizes richer metadata, and Reading Rec Card makes a quick recommendation easy to scan.</p>
      <p>Try a taller format or select fewer fields when a title, review, or URL needs more space. The text version remains available when the image cannot fit.</p>
      <p>Titles can be up to {RECOMMENDATION_LIMITS.title} characters and authors up to {RECOMMENDATION_LIMITS.author}. Each tag can have up to {RECOMMENDATION_LIMITS.tag} characters and each warning up to {RECOMMENDATION_LIMITS.warning}. Links can be up to {RECOMMENDATION_LIMITS.url.toLocaleString("en-US")} characters.</p>
    </PublicSection>
    <PublicSection title="Can I recommend an AO3 story or web serial?">
      <p>Yes. Enter the details yourself for an Archive of Our Own (AO3) story, a web serial, or a work from another platform. FanFicBinder is independent and does not retrieve or verify story information. Link to the original and credit the author using the name they publish under.</p>
      <p>Use the creator’s own rating and warnings when available. An empty warning field conveys no warning information. Your review and personal rating are labeled as your opinion.</p>
    </PublicSection>
    <PublicSection title="Can I share on Tumblr or Discord?">
      <p>Download the PNG to attach where images are supported, or copy a plain-text or Markdown recommendation. The full original work URL is included in the text only when selected. Device sharing uses your browser’s share sheet when supported.</p>
    </PublicSection>
    <PublicSection title="Do I need an account or artwork?">
      <p>The studio is free and works without an account or artwork. Each template uses original decoration and local system fonts. Story details and images stay in temporary browser memory. Refreshing or leaving clears your draft.</p>
      <p>Read the <Link href="/privacy/" className="text-primary underline">privacy policy</Link> for details on site analytics.</p>
    </PublicSection>
    <PublicSection title="More FanFicBinder tools">
      <ul className="list-disc space-y-2 pl-5">
        <li><Link href="/" className="text-primary underline" onClick={() => track("recommendation_to_converter")}>Want to read offline? Create an EPUB with FanFicBinder.</Link></li>
        <li><Link href="/tools/reading-calculator/" className="text-primary underline">Estimate reading or listening time with the Reading Calculator</Link></li>
        {tools.some((tool) => tool.id === "fanfiction-wrapped") && <li><Link href="/tools/fanfiction-wrapped/" className="text-primary underline">Make a Fanfiction Wrapped reading recap</Link></li>}
      </ul>
    </PublicSection>
  </PublicPageShell>;
}


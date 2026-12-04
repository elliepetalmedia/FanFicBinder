import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, Download, ImagePlus, Palette, Type } from "lucide-react";
import { Link } from "wouter";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { ToolLinks } from "@/components/public/ToolLinks";
import { Button } from "@/components/ui/button";
import { useSEO } from "@/hooks/useSEO";
import { decodeCoverImage, CoverImageError, type CoverImageFormat, type DecodedCoverImage } from "@/lib/coverImage";
import {
  COVER_STUDIO_SIZES, EMPTY_BOOK, OPTIONAL_TEXT, STUDIO_FONT_CHOICES, defaultStudioDesign,
  renderStudioCover, exportStudioCover, studioBookText, studioFieldError, STUDIO_FIELD_LIMIT,
  type BookDetails, type StudioDesign, type StudioSize,
} from "@/lib/coverStudio";
import { COVER_STUDIO_FAMILIES, COVER_TEMPLATES, type CoverStudioTemplate } from "@/lib/coverStudioTemplates";
import { trackCoverStudioEvent } from "@/lib/coverStudioAnalytics";
import { getCanonicalPath } from "@/lib/publicUrls";
import { seoRoutes } from "@/lib/seo";
import { tools } from "@/lib/tools";
import "./cover-studio.css";

const EpubCoverForm = lazy(() => import("@/components/reading/EpubCoverForm").then(({ EpubCoverForm }) => ({ default: EpubCoverForm })));
const route = seoRoutes.coverStudio;
const related = tools.filter(({ id }) => ["epub-cover-changer", "epub-metadata-editor", "fanfiction-recommendation-card", "converter"].includes(id));
const bookFields = {
  title: "Title", subtitle: "Subtitle", author: "Author or creator",
  series: "Series name", volume: "Volume or number", tagline: "Tagline",
} as const;
const labels = { subtitle: "Subtitle", author: "Author", series: "Series and volume", tagline: "Tagline" };

class EpubEditorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed
      ? <p role="alert" className="studio-warning">The EPUB editor could not open. You can still edit and download your cover image.</p>
      : this.props.children;
  }
}

function exampleBook(template: CoverStudioTemplate): BookDetails {
  return { ...EMPTY_BOOK, title: template.exampleTitle, author: "Avery Vale" };
}

function Field({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  return <div className="studio-field">
    <label htmlFor={`studio-${name}`}>{label}</label>
    {children}
  </div>;
}

function Range({ name, label, value, min, max, suffix = "%", onChange }: {
  name: string; label: string; value: number; min: number; max: number; suffix?: string; onChange: (value: number) => void;
}) {
  return <Field name={name} label={`${label} · ${value}${suffix}`}>
    <input id={`studio-${name}`} type="range" min={min} max={max} value={value} onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
  </Field>;
}

function BookField({ name, value, onChange }: {
  name: keyof BookDetails; value: string; onChange: (value: string) => void;
}) {
  const error = studioFieldError(value);
  const id = `studio-${name}`;
  const common = {
    id, dir: "auto", value, "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `studio-book-limit ${id}-error` : "studio-book-limit",
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.currentTarget.value),
  };
  return <Field name={name} label={bookFields[name]}>
    {name === "title" ? <textarea {...common} rows={2} /> : <input {...common} />}
    {error && <p id={`${id}-error`} className="studio-warning" aria-live="polite">{error}</p>}
  </Field>;
}

export default function CoverStudio() {
  useSEO(route);
  const [isExample, setIsExample] = useState(true);
  const [book, setBook] = useState<BookDetails>(EMPTY_BOOK);
  const [design, setDesign] = useState(defaultStudioDesign);
  const [size, setSize] = useState<StudioSize>("standard");
  const [format, setFormat] = useState<CoverImageFormat>("image/jpeg");
  const [artwork, setArtwork] = useState<DecodedCoverImage | null>(null);
  const [artworkPending, setArtworkPending] = useState(false);
  const [artworkError, setArtworkError] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [previewReady, setPreviewReady] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof exportStudioCover>> | null>(null);
  const [downloadUrl, setDownloadUrl] = useState("");
  const [generating, setGenerating] = useState(false);
  const [exportError, setExportError] = useState("");
  const [embed, setEmbed] = useState(false);
  const preview = useRef<HTMLCanvasElement>(null);
  const downloadLink = useRef<HTMLAnchorElement>(null);
  const studioHeading = useRef<HTMLHeadingElement>(null);
  const embedHeading = useRef<HTMLHeadingElement>(null);
  const activeImage = useRef<AbortController | null>(null);
  const activeExport = useRef<AbortController | null>(null);
  const decoded = useRef<DecodedCoverImage | null>(null);
  const started = useRef(false);
  const template = COVER_TEMPLATES.find(({ id }) => id === design.templateId) ?? COVER_TEMPLATES[0];
  const palette = template.palettes[design.palette];
  const displayedBook = isExample ? exampleBook(template) : book;
  const invalidBook = Object.values(book).some((value) => studioFieldError(value) !== null);
  const visible = studioBookText(invalidBook ? EMPTY_BOOK : displayedBook, design.hidden);
  const dimensions = COVER_STUDIO_SIZES[size];

  function start() {
    if (started.current) return;
    started.current = true;
    trackCoverStudioEvent("cover_studio_started");
  }

  function invalidate() {
    start();
    activeExport.current?.abort();
    activeExport.current = null;
    setGenerating(false);
    setResult(null);
    setExportError("");
    setEmbed(false);
  }

  function setOption<Key extends keyof StudioDesign>(key: Key, value: StudioDesign[Key]) {
    invalidate();
    setDesign((previous) => ({ ...previous, [key]: value }));
  }

  function chooseTemplate(next: CoverStudioTemplate) {
    if (next.id === design.templateId) return;
    invalidate();
    setDesign((previous) => ({ ...defaultStudioDesign(next.id), hidden: previous.hidden }));
  }

  function replaceBook(next: BookDetails) {
    invalidate();
    setBook(next);
    setIsExample(false);
  }

  function bookField(name: keyof BookDetails) {
    return <BookField name={name} value={book[name]} onChange={(value) => replaceBook({ ...book, [name]: value })} />;
  }

  function removeArtwork() {
    invalidate();
    activeImage.current?.abort();
    activeImage.current = null;
    decoded.current?.close();
    decoded.current = null;
    setArtwork(null);
    setArtworkPending(false);
    setArtworkError("");
  }

  async function uploadArtwork(file: File) {
    removeArtwork();
    const request = new AbortController();
    activeImage.current = request;
    setArtworkPending(true);
    try {
      const image = await decodeCoverImage(file, { signal: request.signal });
      if (request.signal.aborted) { image.close(); return; }
      decoded.current = image;
      setArtwork(image);
    } catch (error) {
      if (!request.signal.aborted) {
        setArtworkError(error instanceof CoverImageError ? error.message : "The selected image could not be opened.");
      }
    } finally {
      if (activeImage.current === request) {
        setArtworkPending(false);
        activeImage.current = null;
      }
    }
  }

  useEffect(() => {
    const target = preview.current;
    const frame = window.requestAnimationFrame(() => {
      if (!target) return;
      try {
        renderStudioCover(target, isExample ? exampleBook(template) : book, design, 520, artwork);
        setPreviewError("");
        setPreviewReady(true);
      } catch (error) {
        setPreviewReady(false);
        setPreviewError(error instanceof RangeError ? error.message : "The cover preview could not render in this browser.");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [book, design, artwork, isExample, template]);

  useEffect(() => {
    const target = preview.current;
    return () => {
      activeImage.current?.abort();
      activeExport.current?.abort();
      decoded.current?.close();
      if (target) { target.width = 0; target.height = 0; }
    };
  }, []);

  useEffect(() => {
    if (!result) { setDownloadUrl(""); return; }
    const url = URL.createObjectURL(result.file);
    setDownloadUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  useEffect(() => {
    if (embed) embedHeading.current?.focus();
  }, [embed]);

  useEffect(() => {
    if (downloadUrl && document.activeElement === document.body) downloadLink.current?.focus({ preventScroll: true });
  }, [downloadUrl]);

  async function generate() {
    if (invalidBook || artworkPending || activeExport.current) return;
    start();
    const request = new AbortController();
    activeExport.current = request;
    setGenerating(true);
    setExportError("");
    try {
      const output = await exportStudioCover(displayedBook, design, size, format, artwork, request.signal);
      if (request.signal.aborted) return;
      setResult(output);
      trackCoverStudioEvent("cover_studio_design_generated");
    } catch (error) {
      if (request.signal.aborted) return;
      setExportError(error instanceof RangeError || error instanceof CoverImageError ? error.message : "The cover could not be encoded in this browser.");
      trackCoverStudioEvent("cover_studio_export_failed");
    } finally {
      if (activeExport.current === request) {
        activeExport.current = null;
        setGenerating(false);
      }
    }
  }

  return <PublicPageShell route={route} title="Fanfiction & Ebook Cover Studio" eyebrow="Design Tools"
    description="Make an original book cover for your next read. Start with a template, make it yours, and save a PNG or JPEG right from your browser.">
    <section aria-labelledby="studio-heading" className="studio">
      <div className="studio-header">
        <h2 id="studio-heading" tabIndex={-1} ref={studioHeading} className="font-serif">Design your cover</h2>
        <p>Free · No account · Files stay on this device</p>
      </div>
      <div className="studio-columns">
        <div className="studio-editor">
          <div className="studio-panel">
            <Field name="template" label="Cover template">
              <select id="studio-template" value={template.id} onChange={(event) => {
                const next = COVER_TEMPLATES.find(({ id }) => id === event.currentTarget.value);
                if (next) chooseTemplate(next);
              }}>
                {COVER_STUDIO_FAMILIES.map((family) => <optgroup key={family.id} label={family.name}>
                  {COVER_TEMPLATES.filter((item) => item.family === family.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </optgroup>)}
              </select>
            </Field>
            <div className="studio-editor-actions">
              <a className="studio-link" href="#cover-templates">Browse templates</a>
              <a className="studio-link sm:hidden" href="#studio-preview-heading">Preview and export</a>
            </div>
          </div>

          <div className="studio-panel">
            <h3><BookOpen size={17} aria-hidden="true" /> Book details</h3>
            <p className="studio-help">{isExample ? "The preview shows a fictional cover until you enter book details." : "Credit the original author when designing a fanfiction cover."}</p>
            <p id="studio-book-limit" className="studio-help">Each field allows {STUDIO_FIELD_LIMIT} Unicode characters (code points), including spaces and line breaks. This applies to hidden text too.</p>
            {bookField("title")}
            {bookField("author")}
            <details className="studio-disclosure">
              <summary>Subtitle, series and tagline</summary>
              <div className="studio-disclosure-body">
                {bookField("subtitle")}
                <div className="studio-pair">
                  {bookField("series")}
                  {bookField("volume")}
                </div>
                {bookField("tagline")}
              </div>
            </details>
            <Button type="button" variant="outline" size="sm" onClick={() => replaceBook(EMPTY_BOOK)}>Clear book details</Button>
          </div>

          <details className="studio-panel studio-disclosure">
            <summary><Palette size={17} aria-hidden="true" /> Palette and composition</summary>
            <div className="studio-disclosure-body">
              <Field name="palette" label="Template palette">
                <select id="studio-palette" value={design.palette} onChange={(event) => {
                  invalidate();
                  const index = Number(event.currentTarget.value);
                  setDesign((previous) => ({ ...previous, palette: index, primary: undefined, accent: undefined, background: undefined }));
                }}>
                  {template.palettes.map((item, index) => <option key={item.id} value={index}>{item.name}</option>)}
                </select>
              </Field>
              <div className="studio-colors">
                {(["background", "primary", "accent"] as const).map((field) => <Field key={field} name={field} label={field === "primary" ? "Text" : field === "accent" ? "Accent" : "Background"}>
                  <input id={`studio-${field}`} type="color" value={design[field] ?? palette[field]} onChange={(event) => setOption(field, event.currentTarget.value)} />
                </Field>)}
              </div>
              <Field name="title-position" label="Title position">
                <select id="studio-title-position" value={design.titlePosition} onChange={(event) => setOption("titlePosition", event.currentTarget.value as StudioDesign["titlePosition"])}>
                  <option value="center">Centered in title area</option><option value="higher">Higher</option><option value="lower">Lower</option>
                </select>
              </Field>
              <label className="studio-check"><input type="checkbox" checked={design.showDecorations} onChange={(event) => setOption("showDecorations", event.currentTarget.checked)} /> Show ornamentation</label>
              <label className="studio-check"><input type="checkbox" checked={design.showFrame} onChange={(event) => setOption("showFrame", event.currentTarget.checked)} /> Show frame</label>
            </div>
          </details>

          <details className="studio-panel studio-disclosure">
            <summary><Type size={17} aria-hidden="true" /> Typography</summary>
            <div className="studio-disclosure-body">
              <div className="studio-pair">
                <Field name="font" label="Font pairing">
                  <select id="studio-font" value={design.font} onChange={(event) => setOption("font", event.currentTarget.value as StudioDesign["font"])}>
                    <option value="template">Template default</option>
                    {STUDIO_FONT_CHOICES.map(([id, value]) => <option key={id} value={id}>{value.label}</option>)}
                  </select>
                </Field>
                <Field name="alignment" label="Alignment">
                  <select id="studio-alignment" value={design.alignment} onChange={(event) => setOption("alignment", event.currentTarget.value as StudioDesign["alignment"])}>
                    <option value="template">Template default</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                  </select>
                </Field>
              </div>
              <Range name="title-size" label="Title size" min={70} max={120} value={design.titleScale} onChange={(value) => setOption("titleScale", value)} />
              <Range name="author-size" label="Author size" min={75} max={120} value={design.authorScale} onChange={(value) => setOption("authorScale", value)} />
              <Range name="tracking" label="Title letter spacing" min={0} max={5} suffix=" px" value={design.letterSpacing} onChange={(value) => setOption("letterSpacing", value)} />
              <fieldset className="studio-pair">
                <legend className="studio-help">Visible optional text</legend>
                {OPTIONAL_TEXT.map((field) => <label className="studio-check" key={field}>
                  <input type="checkbox" checked={!design.hidden.includes(field)} onChange={(event) => setOption("hidden", event.currentTarget.checked ? design.hidden.filter((item) => item !== field) : [...design.hidden, field])} />
                  {labels[field]}
                </label>)}
              </fieldset>
            </div>
          </details>

          <details className="studio-panel studio-disclosure">
            <summary><ImagePlus size={17} aria-hidden="true" /> Local artwork</summary>
            <div className="studio-disclosure-body">
              <p className="studio-help">Use a JPEG or PNG up to 8 MiB that you created, own, or have permission to use.</p>
              {template.imageBox ? <Field name="artwork" label="Select artwork">
                <input id="studio-artwork" type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void uploadArtwork(file);
                }} />
              </Field> : <p className="studio-help">This template uses drawn ornamentation. Choose a template marked “Supports artwork” in the gallery to place an image.</p>}
              {artworkPending && <p role="status" className="studio-help">Checking image…</p>}
              {artworkError && <p role="alert" className="studio-warning">{artworkError}</p>}
              {artwork && template.imageBox && <>
                <Field name="image-fit" label="Image placement">
                  <select id="studio-image-fit" value={design.fit} onChange={(event) => setOption("fit", event.currentTarget.value as StudioDesign["fit"])}>
                    <option value="fill">Fill area · crop edges</option><option value="fit">Fit whole image</option>
                  </select>
                </Field>
                {design.fit === "fill" && <div className="studio-pair">
                  <Range name="crop-x" label="Horizontal crop" min={0} max={100} value={design.cropX} onChange={(value) => setOption("cropX", value)} />
                  <Range name="crop-y" label="Vertical crop" min={0} max={100} value={design.cropY} onChange={(value) => setOption("cropY", value)} />
                </div>}
                <Range name="opacity" label="Artwork opacity" min={25} max={100} value={design.artworkOpacity} onChange={(value) => setOption("artworkOpacity", value)} />
              </>}
              {(artwork || artworkPending) && <Button type="button" variant="outline" size="sm" onClick={removeArtwork}>{artworkPending ? "Cancel image upload" : "Remove artwork"}</Button>}
            </div>
          </details>
          <div className="studio-editor-actions">
            <Button type="button" variant="outline" size="sm" onClick={() => { invalidate(); setDesign(defaultStudioDesign(template.id)); }}>Reset design settings</Button>
            <a className="studio-link" href="#studio-preview-heading">Go to preview and export</a>
          </div>
        </div>

        <section className="studio-proof" aria-labelledby="studio-preview-heading">
          <div className="studio-proof-meta">
            <h3 id="studio-preview-heading">Cover preview</h3>
            <span>{template.name}</span>
          </div>
          <figure aria-describedby="studio-preview-description">
            <div className="studio-mat">
              <div className="studio-sheet" style={{ backgroundColor: design.background ?? palette.background }}>
                <canvas ref={preview} width={520} height={780} role="img" aria-label="Designed book cover" hidden={!previewReady} />
                {!previewReady && <span aria-hidden="true" style={{ color: design.primary ?? palette.primary }}>{previewError ? "Preview unavailable" : visible.title || "Untitled"}</span>}
              </div>
            </div>
            <figcaption id="studio-preview-description">
              {isExample ? "Fictional example · " : ""}{[visible.title || "Untitled", visible.subtitle, visible.author, visible.series, visible.tagline].filter(Boolean).join(" · ")}
              <span className="sr-only">. {template.name} template, {palette.name} palette{design.background || design.primary || design.accent ? " with custom colors" : ""}{artwork && template.imageBox ? ", with uploaded artwork" : ""}.</span>
            </figcaption>
          </figure>
          {previewError && <p role="alert" className="studio-warning">{previewError}</p>}

          <div className="studio-output">
            <div className="studio-pair">
              <Field name="size" label="Output size">
                <select id="studio-size" value={size} onChange={(event) => { invalidate(); setSize(event.currentTarget.value as StudioSize); }}>
                  {Object.entries(COVER_STUDIO_SIZES).map(([id, item]) => <option key={id} value={id}>{item.width} × {item.height} px</option>)}
                </select>
              </Field>
              <Field name="format" label="File format">
                <select id="studio-format" value={format} onChange={(event) => { invalidate(); setFormat(event.currentTarget.value as CoverImageFormat); }}>
                  <option value="image/jpeg">JPEG</option><option value="image/png">PNG</option>
                </select>
              </Field>
            </div>
            {!result && <Button type="button" className="w-full" onClick={() => void generate()} disabled={invalidBook || generating || artworkPending || !previewReady || !!previewError}>
              <Download aria-hidden="true" /> {generating ? "Generating image…" : "Generate cover image"}
            </Button>}
            <div role="status" className="studio-help">
              {result ? `${result.width} × ${result.height} px · ${result.format === "image/png" ? "PNG" : "JPEG"} · ${result.bytes.toLocaleString()} bytes` :
                generating ? `Encoding your ${dimensions.width} × ${dimensions.height} cover locally.` : ""}
            </div>
            {result && downloadUrl && <div className="studio-output-actions">
              <Button asChild><a ref={downloadLink} href={downloadUrl} download={result.file.name} onClick={() => trackCoverStudioEvent("cover_studio_image_download_requested")}><Download aria-hidden="true" /> Download image</a></Button>
              <Button type="button" variant="outline" onClick={() => {
                if (embed) embedHeading.current?.focus();
                else setEmbed(true);
              }}>Use in an EPUB</Button>
            </div>}
            {exportError && <p className="studio-warning" role="alert">{exportError}</p>}
          </div>
        </section>
      </div>
    </section>

    {embed && result && <section className="studio-panel" aria-labelledby="studio-embed-heading">
      <h2 id="studio-embed-heading" tabIndex={-1} ref={embedHeading} className="font-serif text-2xl font-bold">Add this cover to an EPUB</h2>
      <p>Select a book, review its existing cover and the proposed changes, then generate a new EPUB. Editing the cover design clears this review.</p>
      <EpubEditorBoundary>
        <Suspense fallback={<p role="status">Loading EPUB cover tools…</p>}>
          <EpubCoverForm initialImage={result.file} analyticsContext="cover-studio" />
        </Suspense>
      </EpubEditorBoundary>
    </section>}

    <section id="cover-templates" aria-labelledby="studio-templates-heading" className="space-y-4">
      <h2 id="studio-templates-heading" className="font-serif text-2xl font-bold">Book cover templates</h2>
      <p>Every example uses fictional book details. Choose any template to apply its design to the information you entered.</p>
      <div className="studio-gallery">
        {COVER_STUDIO_FAMILIES.map((family) => <section key={family.id} className="studio-family" aria-label={family.name}>
          <h3 className="font-serif">{family.name}</h3>
          <div className="studio-gallery-pair">
            {COVER_TEMPLATES.filter((item) => item.family === family.id).map((item) => <button key={item.id} type="button" className="studio-template"
              aria-pressed={item.id === template.id} onClick={() => {
                chooseTemplate(item);
                studioHeading.current?.focus();
              }}>
              <img className="studio-sample" src={`/cover-studio/${item.id}.webp`} width={240} height={360}
                loading="lazy" decoding="async" alt={`Fictional cover for ${item.exampleTitle}`} />
              <strong>{item.name}</strong>
              <span>{item.description}</span>
              {item.imageBox && <small>Supports artwork</small>}
            </button>)}
          </div>
        </section>)}
      </div>
    </section>

    <PublicSection title="Make a fanfiction or ebook cover">
      <ol className="list-decimal space-y-2 ps-5">
        <li>Choose a template and enter the story title. Add the original author, series, volume, subtitle, or tagline as appropriate.</li>
        <li>Adjust colors, typography, and ornamentation. Some templates let you frame your own artwork.</li>
        <li>Check the cover preview, choose a size and format, then generate and download the image.</li>
      </ol>
      <p>For matching series covers, keep the same design and change the title and volume. Generate each cover before moving on to the next one.</p>
      <p>FanFicBinder is independent of Archive of Our Own (AO3). You can enter details from your AO3 downloads by hand.</p>
    </PublicSection>
    <PublicSection title="Cover sizes and file formats">
      <p>All covers are 2:3 portrait. Choose 800 × 1200, 1200 × 1800, or 1600 × 2400 pixels. JPEG is a practical choice for ebook libraries. PNG keeps linework and type lossless. Both formats use an opaque background.</p>
      <p>Artwork uploads are limited to 8 MiB and checked for dimensions, decoded size, and supported JPEG or PNG content. The studio draws the final cover from pixels, leaving the uploaded image and its metadata in the original file.</p>
    </PublicSection>
    <PublicSection title="Put your new cover in an EPUB">
      <p>Use your generated image as the library cover of a supported EPUB 2 or EPUB 3. When the book has a safely linked interior cover, review whether it will also update. For some books, only the library cover can be changed.</p>
      <p>The cover text is artwork. The book’s embedded title, author, and identifier are preserved. If a book has an unsupported structure, you can still download the finished image.</p>
    </PublicSection>
    <PublicSection title="Your cover stays on your device">
      <p>Design text, artwork, and EPUB files are processed in this browser and held for the current editing session. Save each cover before closing the page. The original image and EPUB are preserved.</p>
    </PublicSection>
    <PublicSection title="More FanFicBinder tools">
      <ToolLinks tools={related} />
      <Link className="studio-link" href={getCanonicalPath(seoRoutes.tools.path)}>All FanFicBinder tools</Link>
    </PublicSection>
  </PublicPageShell>;
}

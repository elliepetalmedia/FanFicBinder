import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Download, FileArchive, ImagePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trackCoverStudioEvent } from "@/lib/coverStudioAnalytics";
import { trackEpubCoverEvent, type EpubCoverEvent } from "@/lib/epubCoverAnalytics";
import { installUnsavedChangesNavigationGuard } from "@/lib/unsavedChangesNavigation";
import type { CoverSettingsOptions, DecodedCoverImage, PreparedCoverImage } from "@/lib/coverImage";
import type { CoverBook, CoverBookReview } from "@/lib/epubCoverSession";

const defaultSettings: CoverSettingsOptions = {
  aspect: "2:3", resolution: "standard", fit: "fit", cropX: 0.5, cropY: 0.5,
  format: "image/jpeg", background: "#ffffff", allowUpscaling: false,
};
const selectStyle = "block min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function localError(problem: unknown, fallback: string) {
  return problem instanceof Error && ["EpubInspectionError", "EpubPackageError", "EpubCoverError", "CoverImageError"].includes(problem.name)
    ? problem.message : fallback;
}

function useCoverUrl(blob?: Blob) {
  const [link, setLink] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) {
      setLink(undefined);
      return;
    }
    const url = URL.createObjectURL(blob);
    setLink({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return link && link.blob === blob ? link.url : undefined;
}

function CoverPanel({ title, blob, empty, children, busy }: {
  title: string; blob?: Blob; empty: string; children?: ReactNode; busy?: boolean;
}) {
  const url = useCoverUrl(blob);
  return <div className="min-w-0 space-y-2">
    <h4 className="font-semibold">{title}</h4>
    <div aria-busy={busy} className="flex min-h-36 items-center justify-center overflow-hidden rounded-lg border border-border bg-background p-3 sm:min-h-60">
      {url ? <img src={url} alt={title} className="h-36 w-full object-contain sm:h-60" />
        : <p className="max-w-48 text-center text-sm text-muted-foreground">{empty}</p>}
    </div>
    {children}
  </div>;
}

function metrics(width?: number, height?: number, format?: string, bytes?: number) {
  return [format?.replace(/^image\//, "").toUpperCase(), width && height ? `${width} × ${height} px` : undefined,
    bytes !== undefined ? `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1024)} KiB` : undefined]
    .filter(Boolean).join(" · ");
}

interface EpubCoverFormProps {
  initialImage?: File;
  analyticsContext?: "cover-studio";
}

type StudioImageValidation = { file: File } & (
  { status: "validating" | "failed" } | { status: "ready"; output: PreparedCoverImage }
);
type StudioImageCandidate = Extract<StudioImageValidation, { status: "validating" | "failed" }>;

export function EpubCoverForm({ initialImage, analyticsContext }: EpubCoverFormProps = {}) {
  const [book, setBook] = useState<CoverBook>();
  const [image, setImage] = useState<DecodedCoverImage>();
  const [studioImage, setStudioImage] = useState<StudioImageValidation>();
  const [studioCandidate, setStudioCandidate] = useState<StudioImageCandidate>();
  const [settings, setSettings] = useState(defaultSettings);
  const [preview, setPreview] = useState<{ image: DecodedCoverImage; settings: CoverSettingsOptions; output: PreparedCoverImage }>();
  const [libraryOnly, setLibraryOnly] = useState(false);
  const [review, setReview] = useState<CoverBookReview>();
  const [generated, setGenerated] = useState<{ blob: Blob; filename: string }>();
  const [busy, setBusy] = useState<"book" | "image" | "review" | "export">();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [downloadRequested, setDownloadRequested] = useState(false);
  const [rejectedBookSelection, setRejectedBookSelection] = useState(false);
  const [inspectingName, setInspectingName] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [dragTarget, setDragTarget] = useState<"book" | "image">();
  const request = useRef<AbortController | undefined>(undefined);
  const bitmap = useRef<DecodedCoverImage | undefined>(undefined);
  const renderQueue = useRef(Promise.resolve());
  const bookControl = useRef<HTMLInputElement>(null);
  const imageControl = useRef<HTMLInputElement>(null);
  const bookPicker = useRef<HTMLButtonElement>(null);
  const workHeading = useRef<HTMLHeadingElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const errorNotice = useRef<HTMLParagraphElement>(null);
  const downloadUrl = useRef<{ url: string; timer: ReturnType<typeof setTimeout> } | undefined>(undefined);
  const latestInitialImage = useRef(initialImage);
  latestInitialImage.current = initialImage;
  const studioValidation = initialImage
    ? studioCandidate?.file === initialImage ? studioCandidate
      : studioImage?.file === initialImage ? studioImage : undefined
    : undefined;
  const approvedOutput = studioImage?.status === "ready" ? studioImage.output : undefined;
  const output = approvedOutput ?? (image && preview?.image === image && preview.settings === settings ? preview.output : undefined);
  const dirty = busy === "image" || (!downloadRequested && Boolean(image || approvedOutput || review || generated));
  const editingLocked = busy === "review" || busy === "export";
  const archiveLocked = busy === "export";

  function releaseDownload() {
    if (!downloadUrl.current) return;
    clearTimeout(downloadUrl.current.timer);
    URL.revokeObjectURL(downloadUrl.current.url);
    downloadUrl.current = undefined;
  }

  function track(event: EpubCoverEvent) {
    if (!analyticsContext) {
      trackEpubCoverEvent(event);
    } else if (event === "epub_cover_export_generated") {
      trackCoverStudioEvent("cover_studio_epub_export_generated");
    } else if (event === "epub_cover_download_requested") {
      trackCoverStudioEvent("cover_studio_epub_download_requested");
    } else if (event === "epub_cover_export_failed") {
      trackCoverStudioEvent("cover_studio_export_failed");
    }
  }

  useEffect(() => () => {
    request.current?.abort();
    request.current = undefined;
    bitmap.current?.close();
    bitmap.current = undefined;
    releaseDownload();
  }, []);
  useEffect(() => { if (book) workHeading.current?.focus(); }, [book]);
  useEffect(() => { if (review) reviewHeading.current?.focus(); }, [review]);
  useEffect(() => { if (error) errorNotice.current?.focus(); }, [error]);
  useEffect(() => {
    if (!dirty) return;
    const removeNavigationGuard = installUnsavedChangesNavigationGuard(
      () => dirty,
      () => window.confirm("You have an unsaved cover change. Leave this page and discard it?"),
    );
    function preventLoss(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", preventLoss);
    return () => {
      removeNavigationGuard();
      window.removeEventListener("beforeunload", preventLoss);
    };
  }, [dirty]);

  useEffect(() => {
    if (!image || !book || approvedOutput) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      renderQueue.current = renderQueue.current.then(async () => {
        try {
          if (controller.signal.aborted || bitmap.current !== image) return;
          const { createCoverSettings, renderCoverImage } = await import("@/lib/coverImage");
          controller.signal.throwIfAborted();
          const dimensions = createCoverSettings(image, {
            ...settings, background: settings.format === "image/jpeg" ? settings.background ?? "#ffffff" : settings.background,
            existingAspectRatio: book.original?.aspect,
          });
          const rendered = await renderCoverImage(image, dimensions, { signal: controller.signal });
          if (!controller.signal.aborted) setPreview({ image, settings, output: rendered });
        } catch (problem) {
          if (!controller.signal.aborted) setPreviewError(localError(problem, "Unable to render these cover settings."));
        }
      });
    }, 160);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [approvedOutput, book, image, settings]);

  function discardExport() {
    setReview(undefined);
    setGenerated(undefined);
    setDownloadRequested(false);
    releaseDownload();
  }

  function resetPicture() {
    bitmap.current?.close();
    bitmap.current = undefined;
    setImage(undefined);
    setStudioImage(undefined);
    setStudioCandidate(undefined);
    setSettings(defaultSettings);
    setPreview(undefined);
    setPreviewError("");
    setLibraryOnly(false);
    discardExport();
  }

  function clearBook(focus = true) {
    request.current?.abort();
    request.current = undefined;
    resetPicture();
    setBook(undefined);
    setRejectedBookSelection(false);
    setInspectingName("");
    setBusy(undefined);
    setStatus("");
    setError("");
    if (focus) requestAnimationFrame(() => bookPicker.current?.focus());
  }

  async function chooseBook(file: File) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy("book");
    setInspectingName(file.name);
    setRejectedBookSelection(false);
    setStatus("Inspecting the EPUB cover…");
    setError("");
    track("epub_cover_changer_started");
    try {
      const { openCoverBook } = await import("@/lib/epubCoverSession");
      const opened = await openCoverBook(file, controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      resetPicture();
      setBook(opened);
      setStatus("EPUB cover inspection complete.");
    } catch (problem) {
      if (request.current !== controller || controller.signal.aborted) return;
      setStatus("");
      setError(localError(problem, "Unable to open this EPUB for cover editing."));
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        setBusy(undefined);
        setInspectingName("");
      }
    }
  }

  async function chooseImage(file: File, preserveBytes = false) {
    if (!book?.discovery.supported || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    if (preserveBytes) setStudioCandidate({ file, status: "validating" });
    setBusy("image");
    setStatus("Checking and decoding the replacement image…");
    setError("");
    try {
      const { decodeCoverImage } = await import("@/lib/coverImage");
      controller.signal.throwIfAborted();
      const decoded = await decodeCoverImage(file, { signal: controller.signal });
      if (request.current !== controller || controller.signal.aborted || (preserveBytes && latestInitialImage.current !== file)) {
        decoded.close();
        return;
      }
      resetPicture();
      if (preserveBytes) {
        const output = Object.freeze({ blob: file, width: decoded.width, height: decoded.height, format: decoded.format, bytes: file.size });
        decoded.close();
        setStudioImage({ file, status: "ready", output });
      } else {
        bitmap.current = decoded;
        setImage(decoded);
      }
      setStatus(preserveBytes ? "Studio cover ready for review." : "Replacement image ready to adjust.");
      if (!preserveBytes) track("epub_cover_image_selected");
    } catch (problem) {
      if (request.current !== controller || controller.signal.aborted) return;
      if (preserveBytes && latestInitialImage.current !== file) return;
      if (preserveBytes) setStudioCandidate({ file, status: "failed" });
      setStatus("");
      setError(localError(problem, "Choose a supported, non-animated JPEG or PNG image."));
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        setBusy(undefined);
      }
    }
  }

  useEffect(() => {
    if (!initialImage || !book?.discovery.supported || busy || request.current) return;
    if (studioValidation) return;
    void chooseImage(initialImage, true);
  }, [initialImage, book, busy, studioValidation]);

  function acceptFiles(files: FileList | null, target: "book" | "image") {
    if (!files?.length || archiveLocked || (target === "image" && busy)) return;
    if (files.length !== 1) {
      if (target === "image") {
        setError("Choose one replacement image at a time.");
      } else {
        setRejectedBookSelection(true);
      }
      return;
    }
    if (target === "book") void chooseBook(files[0]);
    else void chooseImage(files[0]);
  }

  function dropHandlers(target: "book" | "image") {
    return {
      onDragOver(event: DragEvent<HTMLDivElement>) {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          if (!(target === "book" ? archiveLocked : editingLocked || Boolean(busy))) setDragTarget(target);
        }
      },
      onDragLeave(event: DragEvent<HTMLDivElement>) {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragTarget(undefined);
      },
      onDrop(event: DragEvent<HTMLDivElement>) {
        event.preventDefault();
        setDragTarget(undefined);
        acceptFiles(event.dataTransfer.files, target);
      },
    };
  }

  function update<K extends keyof CoverSettingsOptions>(key: K, value: CoverSettingsOptions[K]) {
    setStudioImage(undefined);
    discardExport();
    setError("");
    setStatus("");
    setPreviewError("");
    setPreview(undefined);
    setSettings((current) => ({ ...current, [key]: value }));
  }

  async function reviewChange() {
    if (!book || !output || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy("review");
    setError("");
    try {
      const { reviewCoverBook } = await import("@/lib/epubCoverSession");
      controller.signal.throwIfAborted();
      const proposed = await reviewCoverBook(book, output, libraryOnly, controller.signal);
      if (request.current === controller && !controller.signal.aborted) setReview(proposed);
    } catch (problem) {
      if (request.current === controller && !controller.signal.aborted) setError(localError(problem, "Unable to confirm a safe cover change for this EPUB."));
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        setBusy(undefined);
      }
    }
  }

  async function generate() {
    if (!book || !review || !output || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy("export");
    setStatus("Packing and verifying the new EPUB…");
    setError("");
    try {
      const { exportCoverBook, coverDownloadName } = await import("@/lib/epubCoverSession");
      const blob = await exportCoverBook(book, review, controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      setGenerated({ blob, filename: coverDownloadName(book.file.name) });
      setStatus("Verified EPUB ready to download.");
      track("epub_cover_export_generated");
    } catch (problem) {
      if (request.current !== controller || controller.signal.aborted) return;
      setStatus("");
      setError(localError(problem, "Unable to produce a verified EPUB with this cover."));
      track("epub_cover_export_failed");
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        setBusy(undefined);
      }
    }
  }

  function cancelExport() {
    request.current?.abort();
    request.current = undefined;
    setBusy(undefined);
    setStatus("Export cancelled. The cover preview is ready to review.");
    reviewHeading.current?.focus();
  }

  function cancelBookInspection() {
    request.current?.abort();
    request.current = undefined;
    setBusy(undefined);
    setInspectingName("");
    setStatus("EPUB inspection cancelled.");
    setError("");
  }

  function download() {
    if (!generated) return;
    try {
      releaseDownload();
      const url = URL.createObjectURL(generated.blob);
      downloadUrl.current = { url, timer: setTimeout(releaseDownload, 30_000) };
      const link = document.createElement("a");
      link.href = url;
      link.download = generated.filename;
      link.click();
      setDownloadRequested(true);
      setStatus("Download requested. Check your browser’s downloads.");
      track("epub_cover_download_requested");
    } catch {
      releaseDownload();
      setError("The browser could not start the download. Try again.");
    }
  }

  const notice = error && <p ref={errorNotice} tabIndex={-1} role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</p>;
  return <div className="space-y-5">
    <div {...dropHandlers("book")} className={`space-y-3 rounded-lg border border-dashed p-4 ${dragTarget === "book" ? "border-primary bg-primary/10" : "border-border bg-background/60"}`}>
      <input ref={bookControl} id="cover-epub-file" type="file" accept=".epub,application/epub+zip" hidden disabled={archiveLocked}
        onChange={(event) => { acceptFiles(event.currentTarget.files, "book"); event.currentTarget.value = ""; }} />
      <div className="flex flex-wrap gap-2">
        <Button ref={bookPicker} type="button" variant="outline" className="min-h-11" onClick={() => bookControl.current?.click()} disabled={archiveLocked} aria-describedby="cover-epub-hint">
          <FileArchive aria-hidden="true" /> Choose EPUB file
        </Button>
        {(book || busy === "book") && <Button type="button" variant="ghost" className="min-h-11" onClick={busy === "book" ? cancelBookInspection : () => clearBook()} disabled={archiveLocked}>{busy === "book" ? "Cancel reading" : "Clear EPUB"}</Button>}
      </div>
      <p id="cover-epub-hint" className="text-sm text-muted-foreground">Choose or drop one EPUB up to 64 MiB.</p>
      {book && <p dir="auto" className="text-sm [overflow-wrap:anywhere]">{book.file.name}</p>}
      <p role="status" className={rejectedBookSelection ? "text-sm text-muted-foreground [overflow-wrap:anywhere]" : "sr-only"}>
        {rejectedBookSelection && <>
          Choose one EPUB at a time. No new book was opened.{" "}
          {book ? <>Active EPUB: <bdi>{book.file.name}</bdi>.{" "}
            {busy === "review" ? "Its cover review is still in progress."
              : generated ? "Its updated EPUB is still available to download."
              : review ? "Its cover change is ready for your review." : "Its cover editing session is still active."}
          </> : inspectingName ? <>Still inspecting <bdi>{inspectingName}</bdi>.</> : "No EPUB is selected."}
        </>}
      </p>
    </div>
    <p role="status" className={status ? "text-sm text-muted-foreground" : "sr-only"}>{status}</p>
    {notice}
    {initialImage && book?.discovery.supported && studioValidation?.status === "failed" && !busy && <Button type="button" variant="outline" className="min-h-11" onClick={() => void chooseImage(initialImage, true)}>Retry cover validation</Button>}

    {book && <section className="space-y-5" aria-labelledby="cover-work-heading">
      <h3 ref={workHeading} tabIndex={-1} id="cover-work-heading" className="font-serif text-xl font-bold focus:outline-none">Cover artwork</h3>
      <p className="text-sm text-muted-foreground">{book.interiorDescription}</p>
      {!book.discovery.supported && <ul className="list-disc space-y-1 rounded-lg border border-border bg-background p-3 ps-7 text-sm text-muted-foreground">
        {book.discovery.reasons.map((reason) => <li key={reason}>{reason}</li>)}
      </ul>}
      {book.discovery.supported && !initialImage && <div {...dropHandlers("image")} className={`space-y-3 rounded-lg border border-dashed p-4 ${dragTarget === "image" ? "border-primary bg-primary/10" : "border-border bg-background/60"}`}>
        <input ref={imageControl} id="cover-image-file" type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" hidden disabled={Boolean(busy)}
          onChange={(event) => { acceptFiles(event.currentTarget.files, "image"); event.currentTarget.value = ""; }} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={image ? "outline" : "default"} className="min-h-11" disabled={Boolean(busy)} onClick={() => imageControl.current?.click()} aria-describedby="cover-pick-image-hint">
            <ImagePlus aria-hidden="true" /> {image ? "Choose another image" : "Choose cover image"}
          </Button>
          {image && <Button type="button" variant="ghost" className="min-h-11" disabled={Boolean(busy)} onClick={() => { resetPicture(); setError(""); setStatus("Replacement image cleared."); }}>Clear image</Button>}
        </div>
        <p id="cover-pick-image-hint" className="text-sm text-muted-foreground">Choose or drop a JPEG or PNG up to 8 MiB. Use artwork you own or have permission to use.</p>
        {image && <p className="text-sm text-muted-foreground">Selected image {metrics(image.width, image.height, image.format, image.sourceBytes)}</p>}
      </div>}
      <div className="grid grid-cols-2 gap-3 sm:gap-5">
        <CoverPanel title="Current embedded cover" blob={book.original?.blob} empty={book.original?.note || "No recognized embedded cover"}>
          {book.original && <p className="text-sm text-muted-foreground">{metrics(book.original.width, book.original.height, book.original.format, book.original.bytes)}
            {book.original.aspect ? ` · ${book.original.aspect.toFixed(2)}:1` : ""}</p>}
        </CoverPanel>
        <CoverPanel title="Replacement preview" blob={output?.blob} busy={Boolean(image && !output && !previewError)}
          empty={initialImage ? "The studio cover will appear here after it is checked." : image ? previewError || "Preparing preview…" : "Choose an image to preview the new cover."}>
          {output && <p className="text-sm text-muted-foreground">{metrics(output.width, output.height, output.format, output.blob.size)}
            {!initialImage && ` · ${settings.fit === "fill" ? "Fill" : "Fit"}`}
            {!initialImage && settings.format === "image/png" && settings.background === null ? " · Transparent background" : ""}</p>}
        </CoverPanel>
      </div>

      {image && !initialImage && <fieldset className="min-w-0 space-y-4" disabled={Boolean(busy)}>
        <legend className="font-semibold">Adjust the replacement cover</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="cover-aspect" className="text-sm font-medium">Aspect ratio</label>
            <select id="cover-aspect" className={selectStyle} value={settings.aspect} onChange={(event) => update("aspect", event.target.value as CoverSettingsOptions["aspect"])}>
              <option value="2:3">2:3 portrait</option><option value="original">Original image</option>
              {book.original?.aspect && <option value="existing">Current cover</option>}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="cover-fit" className="text-sm font-medium">Image fit</label>
            <select id="cover-fit" className={selectStyle} value={settings.fit} onChange={(event) => update("fit", event.target.value as CoverSettingsOptions["fit"])}>
              <option value="fit">Fit entire image</option><option value="fill">Fill and crop</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="cover-resolution" className="text-sm font-medium">Output resolution</label>
            <select id="cover-resolution" className={selectStyle} value={settings.resolution} onChange={(event) => update("resolution", event.target.value as CoverSettingsOptions["resolution"])}>
              <option value="small">Up to 1,200 px on the long edge</option><option value="standard">Up to 1,800 px on the long edge</option><option value="high">Up to 2,400 px on the long edge</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="cover-format" className="text-sm font-medium">Output format</label>
            <select id="cover-format" className={selectStyle} value={settings.format} onChange={(event) => update("format", event.target.value as CoverSettingsOptions["format"])}>
              <option value="image/jpeg">JPEG</option><option value="image/png">PNG</option>
            </select>
          </div>
          {settings.fit === "fill" && (["cropX", "cropY"] as const).map((key) => <div key={key} className="space-y-1">
            <label htmlFor={`cover-${key}`} className="text-sm font-medium">{key === "cropX" ? "Horizontal crop position" : "Vertical crop position"} · {Math.round((settings[key] ?? 0.5) * 100)}%</label>
            <input id={`cover-${key}`} type="range" className="block min-h-11 w-full accent-primary" min="0" max="100" step="1" value={Math.round((settings[key] ?? 0.5) * 100)}
              onChange={(event) => update(key, Number(event.target.value) / 100)} />
          </div>)}
          <div className="space-y-1">
            <label htmlFor="cover-background" className="text-sm font-medium">Background color</label>
            <Input id="cover-background" type="color" className="h-11 w-20 p-1" value={settings.background ?? "#ffffff"}
              disabled={settings.format === "image/png" && settings.background === null} onChange={(event) => update("background", event.target.value)} />
            {settings.format === "image/png" && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary"
              checked={settings.background === null} onChange={(event) => update("background", event.target.checked ? null : "#ffffff")} /> Transparent background</label>}
          </div>
          <div className="space-y-1">
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4 accent-primary" checked={settings.allowUpscaling}
              onChange={(event) => update("allowUpscaling", event.target.checked)} /> Allow enlarging the image</label>
            {settings.allowUpscaling && <p className="text-sm text-muted-foreground">Enlarging increases pixel dimensions. Fine details may still look soft.</p>}
          </div>
        </div>
      </fieldset>}
      {(image || approvedOutput) && <fieldset className="min-w-0 space-y-3" disabled={Boolean(busy)} aria-label="Review options">
        {book.requiresLibraryOnly && <label className="flex items-start gap-2 rounded-lg border border-border bg-background p-3 text-sm">
          <input className="mt-1 size-4 shrink-0 accent-primary" type="checkbox" checked={libraryOnly} onChange={(event) => { discardExport(); setLibraryOnly(event.target.checked); }} />
          <span>Change the embedded cover only. The existing interior cover can still appear when reading the book.</span>
        </label>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" disabled={!output || Boolean(review) || (book.requiresLibraryOnly && !libraryOnly)} onClick={() => void reviewChange()}>Review cover change</Button>
          {!initialImage && <Button type="button" variant="outline" className="min-h-11" onClick={() => { discardExport(); setSettings({ ...defaultSettings }); setPreview(undefined); setError(""); setPreviewError(""); setStatus("Image adjustments reset."); }}>Reset adjustments</Button>}
        </div>
      </fieldset>}
      {previewError && <p role="alert" className="text-sm text-destructive">{previewError}</p>}
      {review && <section aria-labelledby="cover-review-heading" className="space-y-3 rounded-lg border border-border bg-background/70 p-4">
        <h3 ref={reviewHeading} tabIndex={-1} id="cover-review-heading" className="font-serif text-xl font-bold focus:outline-none">Review cover change</h3>
        <dl className="space-y-2 text-sm">
          {review.summary.map(({ label, detail }) => <div key={label}><dt className="font-semibold">{label}</dt><dd className="text-muted-foreground">{detail}</dd></div>)}
        </dl>
        <div className="flex flex-wrap gap-2">
          {generated ? <Button type="button" className="min-h-11" onClick={download}><Download aria-hidden="true" /> Download updated EPUB</Button>
            : <Button type="button" className="min-h-11" onClick={() => void generate()} disabled={Boolean(busy)}>{busy === "export" ? "Generating EPUB…" : "Generate updated EPUB"}</Button>}
          {busy === "export" && <Button type="button" variant="outline" className="min-h-11" onClick={cancelExport}>Cancel export</Button>}
        </div>
      </section>}
    </section>}
  </div>;
}

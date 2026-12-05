import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Download, FileArchive } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { trackEpubMetadataEvent } from "@/lib/epubMetadataAnalytics";
import { installUnsavedChangesNavigationGuard } from "@/lib/unsavedChangesNavigation";
import type { EpubMetadataField, EpubMetadataPatch } from "@/lib/epubMetadata";
import type { MetadataBook, MetadataPreview } from "@/lib/epubMetadataSession";

const labels: Record<EpubMetadataField, string> = {
  title: "Book title", authors: "Authors", description: "Description", language: "Primary language",
  subjects: "Subjects and tags", publisher: "Publisher", publicationDate: "Publication date",
  seriesName: "Series name", seriesPosition: "Series position",
};
const hints: Partial<Record<EpubMetadataField, string>> = {
  language: "Use a language tag such as en, pt-BR, or zh-Hant.",
  publicationDate: "You can enter a year, year and month, or a full date such as 2024-03-15.",
  seriesPosition: "Enter a number such as 2 or 2.5.",
};
type ListField = "authors" | "subjects";
type TextField = Exclude<EpubMetadataField, ListField>;
type PendingAction = { file: File } | { clear: true };

function valuesList(values: string | string[]) {
  return (Array.isArray(values) ? values.join(" · ") : values) || "Empty";
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && ["EpubInspectionError", "EpubPackageError", "EpubMetadataError"].includes(error.name)
    ? error.message : fallback;
}

export function EpubMetadataForm() {
  const [book, setBook] = useState<MetadataBook | null>(null);
  const [patch, setPatch] = useState<EpubMetadataPatch>({});
  const [preview, setPreview] = useState<MetadataPreview | null>(null);
  const [generated, setGenerated] = useState<{ blob: Blob; filename: string } | null>(null);
  const [busy, setBusy] = useState<"open" | "review" | "export" | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLHeadingElement>(null);
  const review = useRef<HTMLHeadingElement>(null);
  const errorNotice = useRef<HTMLParagraphElement>(null);
  const confirmation = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const request = useRef<AbortController | null>(null);
  const downloadUrl = useRef<{ url: string; timeout: ReturnType<typeof setTimeout> } | null>(null);
  const dirty = !saved && Object.keys(patch).length > 0;
  const locked = Boolean(pending) || busy === "review" || busy === "export";

  function releaseDownload() {
    if (!downloadUrl.current) return;
    clearTimeout(downloadUrl.current.timeout);
    URL.revokeObjectURL(downloadUrl.current.url);
    downloadUrl.current = null;
  }

  useEffect(() => () => {
    request.current?.abort();
    releaseDownload();
  }, []);
  useEffect(() => { if (book) editor.current?.focus(); }, [book]);
  useEffect(() => { if (preview?.changes.length) review.current?.focus(); }, [preview]);
  useEffect(() => { if (pending) confirmation.current?.focus(); }, [pending]);
  useEffect(() => { if (error) errorNotice.current?.focus(); }, [error]);
  useEffect(() => {
    if (!dirty) return;
    const removeNavigationGuard = installUnsavedChangesNavigationGuard(
      () => dirty,
      () => window.confirm("You have unsaved metadata changes. Leave this page and discard them?"),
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

  function resetDraft() {
    setPatch({});
    setPreview(null);
    setGenerated(null);
    setSaved(false);
    setError("");
    releaseDownload();
  }

  function clearFile(focus = true) {
    request.current?.abort();
    request.current = null;
    setBook(null);
    setPending(null);
    setBusy(null);
    setStatus("");
    resetDraft();
    if (input.current) {
      input.current.value = "";
      if (focus) requestAnimationFrame(() => picker.current?.focus());
    }
  }

  async function openFile(file: File) {
    clearFile(false);
    const controller = new AbortController();
    request.current = controller;
    setBusy("open");
    setStatus("Reading EPUB metadata…");
    trackEpubMetadataEvent("epub_metadata_editor_started");
    try {
      const { openMetadataBook } = await import("@/lib/epubMetadataSession");
      controller.signal.throwIfAborted();
      const opened = await openMetadataBook(file, controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      setBook(opened);
      setStatus("Metadata ready to edit.");
    } catch (problem) {
      if (request.current !== controller || controller.signal.aborted) return;
      setError(errorMessage(problem, "Unable to open this EPUB. Try another compatible EPUB file."));
      setStatus("");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(null);
      }
    }
  }

  function ask(action: PendingAction) {
    if (!dirty) {
      if ("file" in action) void openFile(action.file);
      else clearFile();
      return;
    }
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPending(action);
  }

  function selectFiles(files: FileList | null) {
    if (!files?.length) return;
    if (files.length !== 1) {
      setError("Choose one EPUB file at a time.");
      return;
    }
    ask({ file: files[0] });
  }

  function select(event: ChangeEvent<HTMLInputElement>) {
    selectFiles(event.currentTarget.files);
    event.currentTarget.value = "";
  }

  function drop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragging(false);
    if (!locked) selectFiles(event.dataTransfer.files);
  }

  function update<Field extends EpubMetadataField>(field: Field, value: EpubMetadataPatch[Field]) {
    setPatch((current) => {
      const next = { ...current };
      if (value === undefined || JSON.stringify(value) === JSON.stringify(book?.original[field])) delete next[field];
      else next[field] = value;
      return next;
    });
    setPreview(null);
    setGenerated(null);
    setSaved(false);
    setStatus("");
    setError("");
    releaseDownload();
  }

  async function reviewChanges() {
    if (!book || !dirty || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy("review");
    setError("");
    try {
      const { previewMetadataBook } = await import("@/lib/epubMetadataSession");
      if (request.current !== controller || controller.signal.aborted) return;
      const proposed = previewMetadataBook(book, patch);
      if (proposed.changes.length) {
        setPreview(proposed);
        setStatus("Changes ready to review.");
      } else {
        resetDraft();
        setStatus("No effective changes. Use your original EPUB.");
      }
    } catch (problem) {
      if (request.current === controller) setError(errorMessage(problem, "These changes could not be previewed."));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(null);
      }
    }
  }

  async function generate() {
    if (!book || !preview?.changes.length || request.current || pending) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy("export");
    setStatus("Generating and checking the edited EPUB…");
    setError("");
    try {
      const { exportMetadataBook, metadataDownloadName } = await import("@/lib/epubMetadataSession");
      controller.signal.throwIfAborted();
      const blob = await exportMetadataBook(book, patch, preview, controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      setGenerated({ blob, filename: metadataDownloadName(book.file.name) });
      setStatus("Checked EPUB ready to download.");
      trackEpubMetadataEvent("epub_metadata_edit_applied");
      trackEpubMetadataEvent("epub_metadata_export_generated");
    } catch (problem) {
      if (request.current !== controller || controller.signal.aborted) return;
      setStatus("");
      setError(errorMessage(problem, "Unable to generate a verified EPUB. Your original file is still available on your device."));
      trackEpubMetadataEvent("epub_metadata_export_failed");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(null);
      }
    }
  }

  function cancelExport() {
    request.current?.abort();
    request.current = null;
    setBusy(null);
    setStatus("Export cancelled. Your edits are still available to review.");
    review.current?.focus();
  }

  function download() {
    if (!generated) return;
    try {
      releaseDownload();
      const url = URL.createObjectURL(generated.blob);
      downloadUrl.current = { url, timeout: setTimeout(releaseDownload, 30_000) };
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = generated.filename;
      anchor.click();
      trackEpubMetadataEvent("epub_metadata_export_download_requested");
      setSaved(true);
      setStatus("Download requested. Check your browser’s downloads.");
    } catch {
      releaseDownload();
      setError("The browser could not start the download. Try requesting it again.");
    }
  }

  function textField(field: TextField) {
    if (!book) return null;
    const value = patch[field] ?? book.original[field];
    const id = `epub-edit-${field}`;
    const readOnly = !book.original.editable[field];
    const hint = field === "description" && book.original.descriptionHasMarkup
      ? "Editing this description replaces its rich formatting with plain text." : hints[field];
    const props = {
      id, value, readOnly, dir: "auto", autoComplete: "off", maxLength: field === "description" ? 20_000 : 1_024,
      "aria-describedby": hint ? `${id}-hint` : undefined,
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update(field, event.target.value),
    };
    return <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <label className="font-medium" htmlFor={id}>{labels[field]}</label>
        {patch[field] !== undefined ? <Button type="button" size="sm" variant="ghost" onClick={() => update(field, undefined)} aria-label={`Reset ${labels[field]}`}>Reset</Button> : null}
      </div>
      {field === "description" ? <Textarea {...props} rows={4} /> : <Input {...props} className="min-h-11" />}
      {readOnly && <p className="text-xs text-muted-foreground">Read-only for this EPUB.</p>}
      {hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
    </div>;
  }

  function listField(field: ListField) {
    if (!book) return null;
    const values = patch[field] ?? book.original[field];
    const editable = book.original.editable[field];
    const singular = field === "authors" ? "author" : "subject";
    return <fieldset className="min-w-0 space-y-2">
      <legend className="font-medium">{labels[field]}</legend>
      {field === "authors" && <p className="text-sm text-muted-foreground">Correcting a displayed creator name leaves authorship and ownership rights unchanged.</p>}
      {!editable && <p className="text-sm text-muted-foreground">Read-only for this EPUB.</p>}
      {values.slice(0, 200).map((value, index) => <div key={index} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        <Input value={value} dir="auto" aria-label={`${singular[0].toUpperCase()}${singular.slice(1)} ${index + 1}`} readOnly={!editable}
          autoComplete="off" maxLength={1024} className="min-h-11 flex-1" onChange={(event) => {
            const next = [...values];
            next[index] = event.target.value;
            update(field, next);
          }} />
        {editable && <Button type="button" variant="outline" className="min-h-11" aria-label={`Remove ${singular} ${index + 1}`}
          onClick={() => update(field, values.filter((_, i) => i !== index))}>Remove</Button>}
      </div>)}
      {values.length > 200 && <p className="text-sm text-muted-foreground">Showing the first 200 entries.</p>}
      {editable && <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-11" disabled={values.length >= 200} onClick={() => update(field, [...values, ""])}>Add {singular}</Button>
        {patch[field] !== undefined && <Button type="button" variant="ghost" aria-label={`Reset ${labels[field]}`} onClick={() => update(field, undefined)}>Reset</Button>}
      </div>}
    </fieldset>;
  }

  const notice = error && <p ref={errorNotice} tabIndex={-1} role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</p>;
  return <div className="space-y-5">
    <div className={`rounded-xl border border-dashed p-4 sm:p-5 ${dragging ? "border-primary bg-primary/10" : "border-border bg-background/60"}`}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }} onDrop={drop}>
      <div className="flex items-start gap-3">
        <FileArchive className="mt-1 hidden size-6 shrink-0 text-primary sm:block" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-2">
          <input ref={input} id="metadata-file" type="file" accept=".epub,application/epub+zip" hidden onChange={select} disabled={locked} />
          <Button ref={picker} type="button" variant="outline" className="min-h-11" disabled={locked}
            aria-describedby={book ? "metadata-file-hint metadata-current-file" : "metadata-file-hint"} onClick={() => input.current?.click()}>
            Choose EPUB file
          </Button>
          <p id="metadata-file-hint" className="text-sm text-muted-foreground">Choose or drop one EPUB up to 64 MiB.</p>
          {book && <p id="metadata-current-file" className="text-sm [overflow-wrap:anywhere]" dir="auto">{book.file.name}</p>}
          {(book || busy === "open") && <Button type="button" variant="outline" className="min-h-11"
            disabled={locked} onClick={() => ask({ clear: true })}>{book ? "Clear file" : "Cancel reading"}</Button>}
        </div>
      </div>
    </div>
    {pending && <div role="group" aria-labelledby="replace-epub-heading" className="space-y-3 rounded-lg border border-border bg-background p-4">
      <p id="replace-epub-heading" className="font-medium">Discard the current edits?</p>
      <p className="text-sm text-muted-foreground">Download the current changes before replacing or clearing this EPUB if you want to keep them.</p>
      <div className="flex flex-wrap gap-2">
        <Button ref={confirmation} type="button" variant="outline" onClick={() => {
          setPending(null);
          requestAnimationFrame(() => returnFocus.current?.focus());
        }}>Keep editing</Button>
        <Button type="button" variant="destructive" onClick={() => {
          if ("file" in pending) void openFile(pending.file);
          else clearFile();
        }}>{"file" in pending ? "Discard and open EPUB" : "Discard and clear file"}</Button>
      </div>
    </div>}
    <div role="status" aria-live="polite" className={status ? "text-sm text-muted-foreground" : "sr-only"}>{status}</div>
    {!book && notice}

    {book && <section aria-labelledby="edit-book-heading" className="space-y-5">
      <h3 ref={editor} tabIndex={-1} id="edit-book-heading" className="font-serif text-xl font-bold focus:outline-none">Current book metadata</h3>
      {book.original.displayTitle !== book.original.title && (
        <p className="text-sm text-muted-foreground">Reading systems display <span dir="auto">“{book.original.displayTitle}”</span> as the package title.</p>
      )}
      {book.original.limitations.length > 0 && <ul aria-label="Editing limitations" className="list-disc space-y-1 rounded-lg bg-muted/50 py-3 pe-3 ps-8 text-sm text-muted-foreground">
        {book.original.limitations.map((limitation, i) => <li key={i}>{limitation}</li>)}
      </ul>}
      <fieldset disabled={locked} className="min-w-0 space-y-5">
        {textField("title")}
        {listField("authors")}
        {textField("description")}
        {listField("subjects")}
        <details className="rounded-lg border border-border px-4 py-2">
          <summary className="cursor-pointer py-2 font-semibold">Advanced metadata</summary>
          <div className="grid gap-4 py-3 sm:grid-cols-2">
            {textField("language")}
            {textField("publisher")}
            {textField("publicationDate")}
            <div className="grid min-w-0 gap-4 sm:col-span-2 sm:grid-cols-2">
              {textField("seriesName")}
              {textField("seriesPosition")}
            </div>
          </div>
        </details>
        <details className="rounded-lg border border-border px-4 py-2">
          <summary className="cursor-pointer py-2 font-semibold">Read-only publication information</summary>
          <dl className="grid gap-3 py-3 text-sm [overflow-wrap:anywhere] sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)]">
            {[
              ["EPUB version", book.structure.version], ["Package document", book.packagePath],
              ["Unique identifier", book.structure.identifier], ["Identifiers", book.structure.technical.identifiers],
              ["Titles", book.structure.technical.titles], ["Creators", book.structure.technical.creators], ["Languages", book.structure.technical.languages],
              ["Collections", book.structure.technical.collections], ["Package modified", book.structure.technical.modified],
              ["Rights and licensing", book.structure.technical.rights], ["Source provenance", book.structure.technical.sources],
              ["Manifest identifiers", book.structure.technical.manifestIds], ["Spine entries", String(book.structure.technical.spineCount)],
              ["Navigation document", book.structure.technical.navigation], ["Container protections", "No signature, encryption, or rights-management declaration found."],
            ].map(([label, value], i) => <div key={i} className="min-w-0 sm:contents">
              <dt className="font-medium text-muted-foreground">{label}</dt>
              <dd dir="auto" className="whitespace-pre-wrap">{Array.isArray(value)
                ? (value.slice(0, 50).join("\n") || "Unspecified") + (value.length > 50 ? `\n${value.length - 50} more` : "")
                : value || "Unspecified"}</dd>
            </div>)}
          </dl>
        </details>
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" disabled={!dirty || Boolean(preview)} onClick={() => void reviewChanges()}>Review changes</Button>
          <Button type="button" variant="outline" className="min-h-11" disabled={!Object.keys(patch).length} onClick={() => {
            resetDraft();
            setStatus("Original metadata restored in the editor.");
            editor.current?.focus();
          }}>Reset all fields</Button>
        </div>
      </fieldset>
      {!preview && notice}
      {preview && <section aria-labelledby="metadata-review-heading" className="space-y-3 rounded-lg border border-border bg-background/70 p-4">
        <h3 ref={review} tabIndex={-1} id="metadata-review-heading" className="font-serif text-xl font-bold focus:outline-none">Review pending changes</h3>
        <dl className="space-y-3 [overflow-wrap:anywhere]">
          {preview.changes.map(({ field, before, after, cleared }) => <div key={field}>
            <dt className="font-medium">{labels[field]}</dt>
            <dd className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2 sm:gap-3">
              <span><span className="text-muted-foreground">Current </span><bdi className="whitespace-pre-wrap">{valuesList(before)}</bdi></span>
              <span><span className="text-muted-foreground">Updated </span><bdi className="whitespace-pre-wrap">{cleared ? "Cleared" : valuesList(after)}</bdi></span>
            </dd>
          </div>)}
        </dl>
        {book.original.version.startsWith("3.") && <p className="text-sm text-muted-foreground">Export updates the package modification timestamp.</p>}
        <p className="text-sm text-muted-foreground">The edited copy keeps the existing book resources, including chapters, cover artwork, styles, fonts, and navigation.</p>
        {notice}
        {generated ? <Button type="button" className="min-h-11" onClick={download} disabled={Boolean(pending)}><Download aria-hidden="true" /> Download updated EPUB</Button>
          : <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" onClick={() => void generate()} disabled={busy === "export" || Boolean(pending)}>{busy === "export" ? "Generating EPUB…" : "Generate updated EPUB"}</Button>
            {busy === "export" && <Button type="button" variant="outline" className="min-h-11" onClick={cancelExport}>Cancel export</Button>}
          </div>}
      </section>}
    </section>}
  </div>;
}

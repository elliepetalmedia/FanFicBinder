import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useToast } from "@/hooks/use-toast";
import { useCoverImage } from "@/hooks/useCoverImage";
import {
  countChapterWordsAsync,
  bookLanguage,
  normalizeLanguageTag,
  plainTextToChapterContent,
  type Chapter,
} from "@/lib/chapter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Link } from "wouter";
import { Download, Plus, Link as LinkIcon, FileText, Loader2, X, Settings, Check } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { useSEO } from "@/hooks/useSEO";
import { seoRoutes } from "@/lib/seo";
import { BinderQueue } from "@/components/home/BinderQueue";
import { MetadataPanel } from "@/components/home/MetadataPanel";
import { SeoArticle } from "@/components/home/SeoArticle";
import { SiteFooter } from "@/components/home/SiteFooter";
import { SiteHeader } from "@/components/home/SiteHeader";
import { ToolkitSection } from "@/components/home/ToolkitSection";
import { consumeConverterHandoff } from "@/lib/converterHandoff";
import {
  BINDER_DEFAULTS,
  type PersistedSequence,
  type PersistedWorkImport,
} from "@/lib/persistence/binderStore";
import { useBinderAutosave, type BinderRestoreResult } from "@/hooks/useBinderAutosave";
import { trackBinderAction } from "@/lib/binderAnalytics";
import { binderExportFilename } from "@/lib/exporters/filename";
import { getAo3ChapterId, insertAo3Chapter, skippedAo3Chapters } from "@/lib/importer/ao3Queue";
import { hasDuplicateChapterSource } from "@/lib/chapterIdentity";
import { isAo3WorkUrl } from "@/lib/sources/ao3";
import { ProxyFetchError } from "@/lib/fetch/proxyContract";
import { getAutomatedFetchRestriction } from "@shared/automated-source-policy";
import type { ChapterRef, WorkManifest } from "@/lib/sources/types";

interface ImportOperation {
  kind: "chapter" | "sequence" | "detection" | "work";
  url: string;
  controller: AbortController;
}

function countMissingChapters(run: PersistedWorkImport, chapters: Chapter[]) {
  const skipped = skippedAo3Chapters(chapters, run.manifest, run.removedChapterIds);
  return run.manifest.chapters.filter(({ id }) => !skipped.has(id)).length;
}

function savedRetryNotice(deadline: string): string {
  const time = new Date(Number(deadline));
  return Number.isFinite(time.getTime())
    ? "Resume at or after " + new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(time) + "."
    : "The source asked for a wait that cannot be displayed. Try resuming later.";
}

function detectionRetryNotice(deadline: string): string {
  const time = new Date(Number(deadline));
  return Number.isFinite(time.getTime())
    ? "Retry detection at or after " + new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" }).format(time) + " (local time)."
    : "The source asked for a wait that cannot be displayed. Try detecting again later.";
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Try manual entry.";
}

function isLikelyValidUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export default function Home({ active = true }: { active?: boolean }) {
  useSEO(seoRoutes.home, active);

  const { toast } = useToast();
  const {
    coverImage,
    coverPreview,
    coverMimeType,
    coverMetadataStripped,
    isCoverProcessing,
    unavailableCover,
    handleCoverUpload,
    handleRemoveCover,
    restoreCoverImage,
  } = useCoverImage((error) => {
    toast({
      title: error.title,
      description: error.description,
      variant: "destructive",
    });
  });
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [urlInput, setUrlInput] = useState("");
  const [isExporting, setIsExporting] = useState(false);
  const [toolStatus, setToolStatus] = useState<string | null>(null);

  // Manual Entry State
  const [manualTitle, setManualTitle] = useState("");
  const [manualContent, setManualContent] = useState("");
  const [isManualDialogOpen, setIsManualDialogOpen] = useState(false);
  const [isCountingManual, setIsCountingManual] = useState(false);
  const [entryTab, setEntryTab] = useState("url");
  const manualTabRef = useRef<HTMLButtonElement>(null);
  const [manualViewport, setManualViewport] = useState<CSSProperties>();
  const hasUnsubmittedManualEntry = manualTitle.length > 0 || manualContent.length > 0;
  const manualCountRequest = useRef(0);

  // Metadata State
  const [bookTitle, setBookTitle] = useState<string>(BINDER_DEFAULTS.bookTitle);
  const [authorName, setAuthorName] = useState<string>(BINDER_DEFAULTS.authorName);

  // Formatting State
  const [font, setFont] = useState<string>(BINDER_DEFAULTS.font);
  const [spacing, setSpacing] = useState<string>(BINDER_DEFAULTS.spacing);
  const [dropCaps, setDropCaps] = useState<boolean>(BINDER_DEFAULTS.dropCaps);
  const [outputFormat, setOutputFormat] = useState<"epub" | "reader">(BINDER_DEFAULTS.outputFormat);

  const [isMultiChapter, setIsMultiChapter] = useState(false);
  const [operation, setOperation] = useState<ImportOperation | null>(null);
  const activeOperation = useRef<ImportOperation | null>(null);
  const [importStatus, setImportStatus] = useState("");
  const [ao3Manifest, setAo3Manifest] = useState<WorkManifest | null>(null);
  const [ao3DetectionError, setAo3DetectionError] = useState<{ url: string; message: string; retryAfterAt?: string } | null>(null);
  const [resumableImport, setResumableImport] = useState<PersistedWorkImport | null>(null);
  const pendingWork = useRef<PersistedWorkImport | null>(null);
  const [sequence, setSequence] = useState<PersistedSequence | null>(null);
  const [authors, setAuthors] = useState<string[] | undefined>();
  const [language, setLanguage] = useState("");
  const queue = useRef<Chapter[]>([]);
  const exportActive = useRef(false);
  const trimmedUrlInput = urlInput.trim();
  const isAo3Url = isAo3WorkUrl(trimmedUrlInput);

  function replaceChapters(next: Chapter[]) {
    queue.current = next;
    setChapters(next);
  }

  function rememberWork(run: PersistedWorkImport | null) {
    pendingWork.current = run;
    setResumableImport(run);
  }

  function addChapter(chapter: Chapter, manifest?: WorkManifest): boolean {
    const previous = queue.current;
    if (!manifest && hasDuplicateChapterSource(chapter.sourceUrl, previous)) return false;
    const next = manifest ? insertAo3Chapter(previous, chapter, manifest) : [...previous, chapter];
    if (next === previous) return false;
    replaceChapters(next);
    trackBinderAction("binder_chapter_added");
    return true;
  }

  const draft = useMemo(() => ({
    bookTitle, authorName, authors, language, font, spacing, dropCaps, outputFormat,
    coverImage: unavailableCover?.data ?? coverImage,
    coverMimeType: unavailableCover?.mimeType ?? coverMimeType,
    coverMetadataStripped: unavailableCover ? unavailableCover.metadataStripped : coverMetadataStripped,
    chapters, ao3Import: resumableImport, sequence,
  }), [bookTitle, authorName, authors, language, font, spacing, dropCaps, outputFormat,
    coverImage, coverMimeType, coverMetadataStripped, unavailableCover, chapters, resumableImport, sequence]);
  const [prepared, setPrepared] = useState<{
    draft: typeof draft; blob: Blob; filename: string; requested?: boolean;
  } | null>(null);
  const currentDraft = useRef(draft);
  const readyExport = prepared?.draft === draft ? prepared : null;
  useLayoutEffect(() => {
    currentDraft.current = draft;
    if (prepared && prepared.draft !== draft) setPrepared(null);
  }, [draft, prepared]);

  const autosave = useBinderAutosave(draft, async (snapshot, isActive, coreAlreadyRestored) => {
    if (!coreAlreadyRestored) {
      const restoredChapters: Chapter[] = [];
      for (const chapter of snapshot.chapters) {
        if (!isActive()) return;
        restoredChapters.push({ ...chapter, wordCount: await countChapterWordsAsync(chapter.content, chapter.language) });
      }
      if (!isActive()) return;
      replaceChapters(restoredChapters);
      setBookTitle(snapshot.bookTitle);
      setAuthorName(snapshot.authorName);
      setAuthors(snapshot.authors);
      setLanguage(snapshot.language ?? "");
      setFont(snapshot.font);
      setSpacing(snapshot.spacing);
      setDropCaps(snapshot.dropCaps);
      setOutputFormat(snapshot.outputFormat);
      const pending = snapshot.ao3Import;
      rememberWork(pending && countMissingChapters(pending, restoredChapters) > 0 ? pending : null);
      setSequence(snapshot.sequence ?? null);
      if (snapshot.cover && isActive()) {
        await restoreCoverImage(snapshot.cover.data, snapshot.cover.metadataStripped === true, snapshot.cover.mimeType);
      }
      if (!isActive()) return;
    }

    const pending = snapshot.ao3Import;
    const sequenceDeadline = snapshot.sequence?.retryAfterAt;
    if (!sequenceDeadline && !pending?.retryAfter) return { ok: true } satisfies BinderRestoreResult;
    try {
      const { restoreProxyRetryDeadline } = await import("@/lib/fetch/chapterFetch");
      if (!isActive()) return;
      if (snapshot.sequence && sequenceDeadline) {
        restoreProxyRetryDeadline(snapshot.sequence.pendingUrl, sequenceDeadline, snapshot.sequence.retryAfterLocal);
      }
      if (pending?.retryAfter) {
        restoreProxyRetryDeadline(pending.workUrl, pending.retryAfter.at, pending.retryAfter.local);
      }
      return { ok: true } satisfies BinderRestoreResult;
    } catch {
      return {
        ok: false,
        coreRestored: true,
        message: "The saved binder is open, but its import retry timing could not be restored. Retry binder recovery to restore it.",
      };
    }
  }, active, hasUnsubmittedManualEntry);
  const controlsLocked = autosave.state.kind === "loading" || autosave.state.kind === "recovering" || autosave.state.kind === "clearing";
  const fetchRestriction = getAutomatedFetchRestriction(trimmedUrlInput);
  const canFetchUrl = isLikelyValidUrl(trimmedUrlInput) && !fetchRestriction && !operation && !controlsLocked;
  const canSaveManualChapter = manualTitle.trim().length > 0 && manualContent.trim().length > 0;
  const totalWords = useMemo(() => chapters.reduce((total, chapter) => total + chapter.wordCount, 0), [chapters]);

  useEffect(() => {
    if (!active) return;
    const state = window as Window & { __fanficBinderHandoffUnavailable?: boolean };
    if (state.__fanficBinderHandoffUnavailable) {
      toast({ title: "Paste the URL into the converter", description: "The story URL could not be carried over." });
      delete state.__fanficBinderHandoffUnavailable;
    } else {
      const handed = consumeConverterHandoff();
      if (handed) {
        changeUrl(handed);
        setEntryTab("url");
        setIsManualDialogOpen(false);
      }
    }
  }, [active]);

  useLayoutEffect(() => {
    if (!active) stopOperation(false);
  }, [active]);

  useEffect(() => {
    return () => {
      const pending = activeOperation.current;
      activeOperation.current = null;
      pending?.controller.abort();
      manualCountRequest.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !isManualDialogOpen || !viewport) return;
    function measure() {
      if (!viewport) return;
      setManualViewport({
        top: viewport.offsetTop + viewport.height / 2,
        maxHeight: Math.max(1, viewport.height - 16),
      });
    }
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, [active, isManualDialogOpen]);

  function startOperation(kind: ImportOperation["kind"], url: string, message: string) {
    if (activeOperation.current || controlsLocked) return;
    const run = { kind, url, controller: new AbortController() };
    activeOperation.current = run;
    setOperation(run);
    setAo3DetectionError(null);
    setImportStatus(message);
    return run;
  }

  function isActive(run: ImportOperation) {
    return activeOperation.current === run && !run.controller.signal.aborted;
  }

  function finishOperation(run: ImportOperation) {
    if (activeOperation.current !== run) return;
    activeOperation.current = null;
    setOperation(null);
    setImportStatus("");
  }

  function stopOperation(announce = true) {
    const run = activeOperation.current;
    if (!run) return;
    finishOperation(run);
    run.controller.abort();
    if (announce) toast({
      title: "Import Stopped",
      description: run.kind === "sequence" || run.kind === "work"
        ? "Chapters already added were kept. You can resume the import."
        : "The request was cancelled.",
    });
  }

  function changeUrl(value: string) {
    if (activeOperation.current?.kind === "detection") stopOperation(false);
    setAo3Manifest(null);
    setAo3DetectionError(null);
    setUrlInput(value);
  }

  async function handleFetchUrl() {
    if (!canFetchUrl) return;
    if (isMultiChapter) {
      await handleFetchSequence();
      return;
    }
    if (hasDuplicateChapterSource(trimmedUrlInput, queue.current)) {
      setUrlInput("");
      toast({ title: "Chapter Already in Binder", description: "This source chapter is already in your queue." });
      return;
    }
    const run = startOperation("chapter", trimmedUrlInput, "Fetching chapter…");
    if (!run) return;
    try {
      const { mockFetchUrl } = await import("@/lib/epub");
      if (!isActive(run)) return;
      const result = await mockFetchUrl(run.url, { signal: run.controller.signal });
      if (!isActive(run)) return;
      const wordCount = await countChapterWordsAsync(result.content, result.language);
      if (!isActive(run)) return;
      const added = addChapter({
        id: crypto.randomUUID(),
        title: result.title,
        content: result.content,
        wordCount,
        sourceUrl: result.effectiveUrl ?? run.url,
        requestedUrl: run.url,
        language: result.language,
      });
      setUrlInput((input) => input.trim() === run.url ? "" : input);
      toast({ title: added ? "Chapter Added" : "Chapter Already in Binder" });
    } catch (error) {
      if (isActive(run)) toast({ title: "Fetch Failed", description: getErrorMessage(error), variant: "destructive" });
    } finally {
      finishOperation(run);
    }
  }

  async function handleFetchSequence(checkpoint?: PersistedSequence) {
    if (!checkpoint && sequence && !window.confirm(
      "Replace the paused chapter sequence? Chapters already in your binder will stay. Cancel to keep the checkpoint and continue it later."
    )) return;
    const initial = checkpoint ?? { pendingUrl: trimmedUrlInput, visitedUrls: [], chaptersFetched: 0 };
    const run = startOperation("sequence", initial.pendingUrl, "Fetching chapter sequence…");
    if (!run) return;
    const runId = checkpoint?.runId ?? crypto.randomUUID();
    setSequence({ ...initial, runId });
    try {
      const { fetchChapterSequence, mockFetchUrl } = await import("@/lib/epub");
      if (!isActive(run)) return;
      let addedThisRun = 0;
      const outcome = await fetchChapterSequence({
        initialState: initial,
        existingChapters: queue.current,
        signal: run.controller.signal,
        fetchChapter: (url, signal) => mockFetchUrl(url, { signal, maxPacerWaitMs: 60_000 }),
        onProgress: ({ chaptersFetched }) => {
          if (isActive(run)) setImportStatus(`Fetching chapter ${chaptersFetched + 1}…`);
        },
        onCheckpoint: (next) => { if (isActive(run)) setSequence(next.pendingUrl ? { ...next, runId } : null); },
        onRetryDeadline: (pendingUrl, retryAfterAt, local) => {
          if (isActive(run)) setSequence((previous) => previous && { ...previous, pendingUrl, retryAfterAt, retryAfterLocal: local });
        },
        onChapter: async (chapter) => {
          if (!isActive(run)) return;
          const wordCount = await countChapterWordsAsync(chapter.content, chapter.language);
          if (!isActive(run)) return;
          const added = addChapter({
            id: crypto.randomUUID(), title: chapter.title, content: chapter.content,
            wordCount, sourceUrl: chapter.effectiveUrl ?? chapter.sourceUrl, requestedUrl: chapter.sourceUrl,
            language: chapter.language,
          });
          if (added) addedThisRun += 1;
        },
      });
      if (!isActive(run)) return;
      setSequence(outcome.stopReason === "paused" || outcome.stopReason === "limit"
        ? { ...outcome.checkpoint, runId }
        : null);
      const addedSummary = `Added ${addedThisRun} new chapter${addedThisRun === 1 ? "" : "s"}.`;
      const messages = {
        complete: `Fetched ${outcome.imported.length} chapters. ${addedSummary}`,
        cycle: `${addedSummary} A next-chapter link returned to a chapter already fetched or in your binder.`,
        "invalid-next": `${addedSummary} The next chapter couldn't be fetched automatically. Use Manual Entry to continue.`,
        "ambiguous-next": `${addedSummary} This page has multiple possible next chapters. Choose the correct chapter URL and continue manually.`,
        paused: `${addedSummary} The source asked the importer to wait. Resume later to continue.`,
        limit: `${addedSummary} The 50-chapter run limit was reached. Continue with chapter ${outcome.checkpoint.chaptersFetched + 1}.`,
        cancelled: `${addedSummary} The chapters already fetched were kept.`,
      };
      toast({ title: outcome.stopReason === "complete" ? "Sequence Complete" : "Sequence Stopped", description: messages[outcome.stopReason] });
    } catch (error) {
      if (isActive(run)) toast({ title: "Sequence Interrupted", description: getErrorMessage(error), variant: "destructive" });
    } finally {
      finishOperation(run);
    }
  }

  async function handlePreviewAo3Work() {
    if (!canFetchUrl || !isAo3Url) return;
    const run = startOperation("detection", trimmedUrlInput, "Detecting AO3 chapters…");
    if (!run) return;
    try {
      const { fetchViaFirstPartyProxy, fetchAo3WorkManifest } = await import("@/lib/epub");
      if (!isActive(run)) return;
      const signal = run.controller.signal;
      const manifest = await fetchAo3WorkManifest(run.url, (url) => fetchViaFirstPartyProxy(url, { signal }), signal);
      if (!isActive(run)) return;
      setAo3Manifest(manifest);
      toast({ title: "AO3 Work Detected", description: `${manifest.chapters.length} chapters detected.` });
    } catch (error) {
      if (isActive(run)) {
        setAo3DetectionError({
          url: run.url,
          message: getErrorMessage(error),
          ...(error instanceof ProxyFetchError && error.retryAfterAt ? { retryAfterAt: error.retryAfterAt } : {}),
        });
      }
    } finally {
      finishOperation(run);
    }
  }

  async function importWork(checkpoint?: PersistedWorkImport) {
    const manifest = checkpoint?.manifest ?? ao3Manifest;
    if (!manifest?.metadata.workId) return;
    if (!checkpoint && pendingWork.current && !window.confirm(
      "Replace the paused AO3 import? Chapters already in your binder will stay. Cancel to keep it and use Resume AO3 Import."
    )) return;
    const workId = manifest.metadata.workId;
    const input = checkpoint?.workUrl ?? trimmedUrlInput;
    const operation = startOperation("work", input, "Starting AO3 import…");
    if (!operation) return;
    const runId = checkpoint?.runId ?? crypto.randomUUID();
    rememberWork({
      runId, manifest, workUrl: input, status: "in-progress",
      removedChapterIds: checkpoint?.removedChapterIds, retryAfter: checkpoint?.retryAfter,
    });
    setAo3Manifest(null);
    try {
      const { fetchViaFirstPartyProxy, importAo3WorkChapters } = await import("@/lib/epub");
      if (!isActive(operation)) return;
      const signal = operation.controller.signal;
      const outcome = await importAo3WorkChapters(manifest, (url) => fetchViaFirstPartyProxy(url, { signal }), {
        signal,
        retryAfter: checkpoint?.retryAfter,
        onRetryDeadline: (chapterId, at, local) => {
          if (isActive(operation) && pendingWork.current) {
            rememberWork({ ...pendingWork.current, retryAfter: { chapterId, at, ...(local ? { local } : {}) } });
          }
        },
        skippedChapterIds: skippedAo3Chapters(queue.current, manifest, pendingWork.current?.removedChapterIds),
        onProgress: (progress) => {
          if (isActive(operation)) setImportStatus(`AO3 import · ${progress.completed} added · ${progress.currentTitle}`);
        },
        onChapter: async (chapter) => {
          if (!isActive(operation)) return;
          const chapterLanguage = chapter.language ?? manifest.metadata.language;
          const wordCount = await countChapterWordsAsync(chapter.content, chapterLanguage);
          if (!isActive(operation) || pendingWork.current?.removedChapterIds?.includes(chapter.chapterId)) return;
          addChapter({
            ...chapter,
            id: crypto.randomUUID(),
            wordCount,
            ao3Source: { workId, chapterId: chapter.chapterId },
            requestedUrl: chapter.requestedUrl,
            language: chapterLanguage,
          }, manifest);
        },
      });
      if (!isActive(operation)) return;
      const pending = pendingWork.current;
      const missing = pending ? countMissingChapters(pending, queue.current) : 0;
      if (missing === 0) {
        rememberWork(null);
        toast({ title: "Work Import Complete", description: `Added ${outcome.imported.length} chapters.` });
      } else {
        if (pending) rememberWork({ ...pending, retryAfter: outcome.retryAfter });
        toast({
          title: "Work Import Paused",
          description: (outcome.paused ? outcome.failed.at(-1) : outcome.failed[0])?.error
            ?? `${missing} chapters can still be imported.`,
          variant: "destructive",
        });
      }
    } catch (error) {
      if (isActive(operation)) toast({ title: "Work Import Paused", description: getErrorMessage(error), variant: "destructive" });
    } finally {
      finishOperation(operation);
    }
  }

  function applyAo3Metadata() {
    if (!ao3Manifest) return;
    setBookTitle(ao3Manifest.metadata.title);
    setAuthorName(ao3Manifest.metadata.authors?.join(", ") ?? ao3Manifest.metadata.author);
    setAuthors(ao3Manifest.metadata.authors);
    toast({ title: "Metadata Applied", description: "Book title and authors were set from the AO3 work." });
  }

  async function handleAddManual() {
    if (!canSaveManualChapter || controlsLocked || isCountingManual) return;
    const request = ++manualCountRequest.current;
    const title = manualTitle.trim();
    const content = plainTextToChapterContent(manualContent);
    setIsCountingManual(true);
    try {
      const wordCount = await countChapterWordsAsync(content);
      if (request !== manualCountRequest.current) return;
      addChapter({ id: crypto.randomUUID(), title, content, wordCount });
      setManualTitle("");
      setManualContent("");
      setIsManualDialogOpen(false);
      toast({ title: "Chapter Added" });
    } finally {
      if (request === manualCountRequest.current) setIsCountingManual(false);
    }
  }

  function handleRemoveChapter(id: string) {
    if (controlsLocked) return;
    const chapter = queue.current.find((entry) => entry.id === id);
    const run = pendingWork.current;
    const chapterId = chapter && run && getAo3ChapterId(chapter, run.manifest);
    if (run && chapterId) rememberWork({ ...run, removedChapterIds: [...(run.removedChapterIds ?? []), chapterId] });
    replaceChapters(queue.current.filter((entry) => entry.id !== id));
  }

  async function handleClearBinder() {
    if (!window.confirm("Clear all chapters, metadata, and interrupted imports from this device?")) return;
    stopOperation(false);
    manualCountRequest.current += 1;
    setIsCountingManual(false);
    const cleared = await autosave.clear(() => {
      replaceChapters([]);
      rememberWork(null);
      setSequence(null);
      setAo3Manifest(null);
      setUrlInput("");
      setBookTitle(BINDER_DEFAULTS.bookTitle);
      setAuthorName(BINDER_DEFAULTS.authorName);
      setAuthors(undefined);
      setLanguage("");
      setFont(BINDER_DEFAULTS.font);
      setSpacing(BINDER_DEFAULTS.spacing);
      setDropCaps(BINDER_DEFAULTS.dropCaps);
      setOutputFormat(BINDER_DEFAULTS.outputFormat);
      handleRemoveCover();
      setIsManualDialogOpen(false);
      setManualTitle("");
      setManualContent("");
    });
    if (cleared) toast({ title: "New Binder Started" });
  }
  const handleExport = async () => {
    if (controlsLocked || exportActive.current) return;
    if (readyExport) {
      try {
        const url = URL.createObjectURL(readyExport.blob);
        // Keep the URL alive while the browser starts its save flow.
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
        const link = document.createElement("a");
        link.href = url;
        link.download = readyExport.filename;
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
        trackBinderAction(outputFormat === "epub" ? "binder_epub_download_requested" : "binder_reader_html_download_requested");
        setPrepared({ ...readyExport, requested: true });
      } catch {
        toast({ title: "Couldn’t request the download", description: "The prepared file is still available. Try Download again.", variant: "destructive" });
      }
      return;
    }
    if (language.trim() && !normalizeLanguageTag(language)) {
      toast({ title: "Check Book Language", description: "Enter a valid language tag or leave it blank for automatic selection.", variant: "destructive" });
      return;
    }
    if (isCoverProcessing) {
      toast({
        title: "Cover Still Being Checked",
        description: "Wait for the cover image check to finish before downloading.",
      });
      return;
    }

    if (chapters.length === 0) {
      toast({
        title: "Binder Empty",
        description: "Add some chapters before downloading.",
        variant: "destructive",
      });
      return;
    }

    exportActive.current = true;
    setIsExporting(true);
    const metadata = {
      title: bookTitle,
      author: authorName,
      authors,
      language: bookLanguage(chapters, language),
      cover: coverImage,
    };
    try {
      let blob: Blob;
      setToolStatus(outputFormat === "reader" ? "Preparing Reader Mode file…" : "Preparing EPUB…");
      if (outputFormat === "reader") {
        const { createReaderModeHTML } = await import("@/lib/exporters/readerHtml");
        blob = new Blob([createReaderModeHTML(chapters, metadata)], { type: "text/html;charset=utf-8" });
      } else {
        const { createEpubBlob } = await import("@/lib/exporters/epub");
        blob = await createEpubBlob(chapters, metadata, { font, spacing, dropCaps });
      }
      if (currentDraft.current === draft) {
        const filename = binderExportFilename(bookTitle, outputFormat === "reader" ? "_reader.html" : ".epub");
        setPrepared({ draft, blob, filename });
      } else {
        toast({ title: "Binder changed", description: "Prepare a new file with your latest edits." });
      }
    } catch (error) {
      toast({
        title: "Error",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      exportActive.current = false;
      setToolStatus(null);
      setIsExporting(false);
    }
  };

  if (!active) return null;

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground font-sans">
      <SiteHeader />

      {/* Main Content */}
      <main className="flex-1 container mx-auto px-4 py-4 md:py-8">
        <section className="mb-4 md:mb-6 text-center w-full mx-auto max-w-3xl space-y-2 md:space-y-3" aria-labelledby="home-heading">
          <h1 id="home-heading" className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight font-serif text-foreground">
            Convert Fanfiction & Web Fiction to EPUB
          </h1>
          <p className="text-base text-foreground/90">
            Paste a story or chapter URL to build an EPUB or Reader Mode HTML file for Kindle, Kobo, Apple Books, or offline reading.
          </p>
          <p className="text-sm text-muted-foreground">
            Your binder and exports are generated locally on your device. No account required.
          </p>
        </section>

        <div className="mb-4 text-sm text-muted-foreground" role="status">
          {autosave.state.kind === "loading" && "Opening local binder…"}
          {autosave.state.kind === "recovering" && "Restoring saved binder details…"}
          {autosave.state.kind === "saving" && (hasUnsubmittedManualEntry
            ? "Saving binder on this device. Manual Entry is not saved until you select Save Chapter."
            : "Saving binder on this device…")}
          {autosave.state.kind === "saved" && (hasUnsubmittedManualEntry
            ? "Binder saved on this device. Manual Entry is not saved until you select Save Chapter."
            : "Binder saved on this device")}
          {autosave.state.kind === "clearing" && "Clearing the saved binder…"}
          {autosave.state.kind === "error" && `Autosave paused. ${autosave.state.message}`}
        </div>
        {autosave.state.kind === "error" && (
          <div className="mb-4 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void autosave.retry()}>
              {autosave.hasPendingRestore ? "Retry Binder Recovery" : "Retry Autosave"}
            </Button>
            <Button variant="outline" onClick={autosave.reload}>Reload Saved Binder</Button>
            {autosave.hasUnsavedEdits && (
              <Button variant="outline" onClick={() => void autosave.retry(true)}>Save This Tab’s Binder</Button>
            )}
          </div>
        )}
        {operation && (
          <section className="mb-6 rounded-lg border border-border bg-card/50 p-4">
            <p role="status" className="mb-2 text-sm">{importStatus}</p>
            <Button type="button" variant="destructive" onClick={() => stopOperation()}>Stop Import</Button>
          </section>
        )}
        {resumableImport && !operation && !controlsLocked && (
          <section className="mb-6 rounded-lg border border-border bg-card/50 p-4 space-y-3" aria-label="Interrupted AO3 import">
            <p className="text-sm">
              {resumableImport.manifest.metadata.title} · {countMissingChapters(resumableImport, chapters)} chapters left to import.
            </p>
            {resumableImport.retryAfter && <p className="text-sm">{savedRetryNotice(resumableImport.retryAfter.at)}</p>}
            <Button type="button" onClick={() => void importWork(resumableImport)}>Resume AO3 Import</Button>
            <Button type="button" variant="ghost" onClick={() => rememberWork(null)}>Discard Import Progress</Button>
          </section>
        )}
        {sequence && !operation && !controlsLocked && (
          <section className="mb-6 rounded-lg border border-border bg-card/50 p-4 space-y-3" aria-label="Interrupted chapter sequence">
            <p className="text-sm">
              {sequence.limitReached || sequence.chaptersFetched === 50
                ? "Chapter sequence reached its 50-chapter run limit"
                : "Chapter sequence paused"}
              {` · ${sequence.chaptersFetched} chapters fetched.`}
            </p>
            {sequence.retryAfterAt && <p className="text-sm">{savedRetryNotice(sequence.retryAfterAt)}</p>}
            <Button type="button" onClick={() => void handleFetchSequence(sequence)}>
              {sequence.limitReached || sequence.chaptersFetched === 50
                ? `Continue with chapter ${sequence.chaptersFetched + 1}`
                : "Resume Chapter Sequence"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setSequence(null)}>Discard Sequence Progress</Button>
          </section>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8" inert={controlsLocked}>

          {/* Left Column: Input Tools */}
          <div className="lg:col-span-1 space-y-6">
            <Card className="border-border shadow-lg bg-card">
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="font-serif text-xl">Add Content</CardTitle>
              <Link href="/faq/" className="text-sm font-medium text-primary hover:text-primary/80 transition-colors underline px-2 py-1">
                Help & FAQ
              </Link>
              </CardHeader>
              <CardContent>
                <Tabs value={entryTab} onValueChange={setEntryTab} className="w-full">
                  <TabsList className="grid w-full grid-cols-2 mb-4">
                    <TabsTrigger value="url">URL Fetcher</TabsTrigger>
                    <TabsTrigger value="manual" ref={manualTabRef}>Manual</TabsTrigger>
                  </TabsList>

                  <TabsContent value="url" className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="url-input">Story URL</Label>
                      <div className="flex gap-2">
                        <Input
                          id="url-input"
                          placeholder="https://archiveofourown.org/..."
                          value={urlInput}
                          onChange={(event) => changeUrl(event.target.value)}
                          className="bg-input border-border text-foreground"
                          aria-invalid={trimmedUrlInput.length > 0 && !isLikelyValidUrl(trimmedUrlInput)}
                        />
                      </div>
                      <p className="text-xs text-muted-foreground" aria-live="polite">
                        {trimmedUrlInput.length > 0 && !isLikelyValidUrl(trimmedUrlInput)
                          ? "Enter a full http:// or https:// URL without a username or password."
                          : fetchRestriction ?? "Best with AO3 and readable article pages. Royal Road uses Manual Entry."}
                      </p>
                      <ul className="grid gap-1 text-xs text-muted-foreground" aria-label="Supported workflows">
                        <li className="flex items-center gap-1.5">
                          <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                          AO3 whole-work import with chapter preview
                        </li>
                        <li className="flex items-center gap-1.5">
                          <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                          Readable web pages via URL Fetcher
                        </li>
                        <li className="flex items-center gap-1.5">
                          <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                          Manual entry when a source blocks fetching
                        </li>
                        <li className="flex items-center gap-1.5">
                          <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                          No account required — exports stay on your device
                        </li>
                      </ul>
                      <div className="flex items-center space-x-2 pt-1">
                        <Checkbox
                          id="multi-chapter"
                          checked={isMultiChapter}
                          onCheckedChange={(checked) => setIsMultiChapter(checked === true)}
                          disabled={Boolean(operation)}
                        />
                        <Label htmlFor="multi-chapter" className="text-xs font-normal cursor-pointer">
                          Try to fetch following chapters automatically
                        </Label>
                      </div>

                      {isAo3Url && (
                        <div className="rounded-md border border-border bg-secondary/10 p-3 space-y-3" aria-live="polite">
                          <p className="text-xs font-medium text-foreground">
                            AO3 whole-work import is available for this URL. Preview the work, then import all chapters in order.
                          </p>
                          {ao3DetectionError?.url === trimmedUrlInput && (
                            <div className="space-y-2 rounded-md border border-destructive/60 bg-card p-3">
                              <p role="alert" className="text-sm text-destructive break-words">
                                <strong>Could not detect AO3 chapters.</strong> {ao3DetectionError.message}
                              </p>
                              {ao3DetectionError.retryAfterAt && (
                                <p className="text-sm text-muted-foreground" data-testid="ao3-detection-retry-notice">
                                  {detectionRetryNotice(ao3DetectionError.retryAfterAt)}
                                </p>
                              )}
                              <p className="text-xs text-muted-foreground">You can try detection again when available, or enter chapters you have permission to use manually.</p>
                              <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => {
                                setEntryTab("manual");
                                manualTabRef.current?.focus();
                              }}>Use Manual Entry</Button>
                            </div>
                          )}
                          {!ao3Manifest ? (
                            <Button
                              type="button"
                              variant="secondary"
                              className="w-full"
                              onClick={handlePreviewAo3Work}
                              disabled={!canFetchUrl}
                            >
                              {operation?.kind === "detection" ? (
                                <>
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                  Detecting chapters...
                                </>
                              ) : (
                                "Detect AO3 Chapters"
                              )}
                            </Button>
                          ) : (
                            <div className="space-y-2">
                              <div className="text-xs text-foreground">
                                <p className="font-bold font-serif text-sm break-words">{ao3Manifest.metadata.title}</p>
                                <p className="text-muted-foreground break-words">by {ao3Manifest.metadata.authors?.join(", ") ?? ao3Manifest.metadata.author}</p>
                                <p className="text-muted-foreground">
                                  {ao3Manifest.chapters.length} chapter{ao3Manifest.chapters.length === 1 ? "" : "s"} detected
                                </p>
                              </div>
                              <div className="max-h-32 overflow-y-auto rounded border border-border bg-card p-2 text-xs text-muted-foreground">
                                <ol className="list-decimal pl-5 space-y-1">
                                  {ao3Manifest.chapters.slice(0, 30).map((chapter: ChapterRef) => (
                                    <li key={chapter.id} className="break-words">{chapter.title}</li>
                                  ))}
                                </ol>
                                {ao3Manifest.chapters.length > 30 && (
                                  <p className="mt-1">…and {ao3Manifest.chapters.length - 30} more</p>
                                )}
                              </div>
                              <div className="flex flex-col gap-2">
                                <Button
                                  type="button"
                                  className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
                                  onClick={() => void importWork()}
                                  disabled={!canFetchUrl}
                                >
                                  <Download className="mr-2 h-4 w-4" />
                                  Import All {ao3Manifest.chapters.length} Chapters
                                </Button>
                                <div className="flex gap-2">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="flex-1"
                                    onClick={applyAo3Metadata}
                                    disabled={Boolean(operation)}
                                  >
                                    Use Title & Authors
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="flex-1"
                                    onClick={() => setAo3Manifest(null)}
                                    disabled={Boolean(operation)}
                                  >
                                    Clear Preview
                                  </Button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <Accordion type="single" collapsible className="w-full border rounded-md px-3 bg-secondary/10">
                      <AccordionItem value="formatting" className="border-none">
                        <AccordionTrigger className="text-sm py-3 font-medium hover:no-underline">
                          <span className="flex items-center gap-2">
                            <Settings className="w-4 h-4" />
                            Formatting Options
                          </span>
                        </AccordionTrigger>
                        <AccordionContent className="space-y-4 pt-2">
                          <div className="grid gap-2">
                            <Label htmlFor="font-select">Font Family</Label>
                            <Select value={font} onValueChange={setFont}>
                              <SelectTrigger id="font-select">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="serif">Generic serif</SelectItem>
                                <SelectItem value="sans">Generic sans-serif</SelectItem>
                                <SelectItem value="dyslexic">OpenDyslexic (if available)</SelectItem>
                              </SelectContent>
                            </Select>
                            {font === "dyslexic" && <p className="text-xs text-muted-foreground">The EPUB prefers OpenDyslexic if available on your reader. It does not embed the font.</p>}
                          </div>

                          <div className="grid gap-2">
                            <Label htmlFor="spacing-select">Line Spacing</Label>
                            <Select value={spacing} onValueChange={setSpacing}>
                              <SelectTrigger id="spacing-select">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="1.2">Compact (1.2)</SelectItem>
                                <SelectItem value="1.6">Comfortable (1.6)</SelectItem>
                                <SelectItem value="1.8">Loose (1.8)</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="flex items-center space-x-2 pt-2">
                            <Checkbox
                              id="dropcaps"
                              checked={dropCaps}
                              onCheckedChange={(checked) => setDropCaps(checked === true)}
                            />
                            <Label htmlFor="dropcaps" className="font-normal cursor-pointer">
                              Add Drop Caps to Chapter Start
                            </Label>
                          </div>
                        </AccordionContent>
                      </AccordionItem>
                    </Accordion>

                    <Button
                      onClick={handleFetchUrl}
                      disabled={!canFetchUrl}
                      className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
                    >
                      <LinkIcon className="mr-2 h-4 w-4" />
                      {isMultiChapter ? "Start Chapter Fetch Sequence" : "Fetch Chapter"}
                    </Button>
                  </TabsContent>

                  <TabsContent value="manual" className="space-y-4">
                    <div className="p-4 border border-dashed border-border rounded-lg text-center space-y-3">
                      <FileText className="w-8 h-8 mx-auto text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">Paste content from a document or write your own.</p>
                      <Dialog open={isManualDialogOpen} onOpenChange={(open) => {
                        if (!open) {
                          if (hasUnsubmittedManualEntry && !window.confirm("Discard the unfinished Manual Entry in this form?")) return;
                          manualCountRequest.current += 1;
                          setIsCountingManual(false);
                          setManualTitle("");
                          setManualContent("");
                        }
                        setIsManualDialogOpen(open);
                      }}>
                        <DialogTrigger asChild>
                          <Button variant="secondary" className="w-full">
                            <Plus className="mr-2 h-4 w-4" />
                            Add Custom Chapter
                          </Button>
                        </DialogTrigger>
                        <DialogContent
                          style={manualViewport}
                          className="max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] overflow-y-auto overscroll-contain sm:max-w-[600px] bg-card border-border text-foreground data-[state=open]:animate-none data-[state=closed]:animate-none"
                        >
                          <DialogHeader className="pr-5">
                            <DialogTitle>Add Custom Chapter</DialogTitle>
                            <DialogDescription>Enter a title and paste or type the chapter text.</DialogDescription>
                          </DialogHeader>
                          <div className="min-w-0 space-y-3">
                            <p className="text-sm text-muted-foreground" role="status">
                              Manual Entry is not saved until you select Save Chapter.
                            </p>
                            <div className="space-y-2">
                              <Label htmlFor="chapter-title">Chapter Title</Label>
                              <Input
                                id="chapter-title"
                                disabled={isCountingManual}
                                value={manualTitle}
                                onChange={(e) => setManualTitle(e.target.value)}
                                placeholder="Chapter 1: The Beginning"
                                className="bg-input border-border"
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="chapter-content">Content</Label>
                              <Textarea
                                id="chapter-content"
                                disabled={isCountingManual}
                                value={manualContent}
                                onChange={(e) => setManualContent(e.target.value)}
                                placeholder="Paste story text here..."
                                rows={5}
                                className="h-[clamp(4rem,26dvh,16rem)] font-serif bg-input border-border"
                              />
                            </div>
                            <Button
                              onClick={handleAddManual}
                              disabled={!canSaveManualChapter || isCountingManual}
                              className="w-full bg-primary text-primary-foreground"
                            >
                              {isCountingManual ? "Counting words…" : "Save Chapter"}
                            </Button>
                          </div>
                        </DialogContent>
                      </Dialog>
                    </div>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>

            <MetadataPanel
              bookTitle={bookTitle}
              authorName={authorName}
              language={language}
              coverPreview={coverPreview}
              hasUnavailableCover={Boolean(unavailableCover)}
              isCoverProcessing={isCoverProcessing}
              onBookTitleChange={setBookTitle}
              onAuthorNameChange={(name) => { setAuthorName(name); setAuthors(undefined); }}
              onLanguageChange={setLanguage}
              onCoverUpload={handleCoverUpload}
              onRemoveCover={handleRemoveCover}
            />
          </div>

          <BinderQueue
            chapters={chapters}
            totalWords={totalWords}
            outputFormat={outputFormat}
            isExporting={isExporting || isCoverProcessing}
            toolStatus={isCoverProcessing ? "Checking cover image…" : toolStatus}
            canClear={autosave.state.kind === "saved" || autosave.state.kind === "saving"}
            onClearChapters={handleClearBinder}
            onRemoveChapter={handleRemoveChapter}
            exportReady={Boolean(readyExport)}
            downloadRequested={Boolean(readyExport?.requested)}
            onExport={handleExport}
            onOutputFormatChange={setOutputFormat}
          />
        </div>

        <SeoArticle />
        <ToolkitSection />
      </main>

      <SiteFooter />
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  clearBinderSnapshot, loadBinderSnapshot, saveBinderSnapshot, serializeBinder,
  type BinderDraft, type PersistedBinder,
} from "@/lib/persistence/binderStore";

type State =
  | { kind: "loading" | "recovering" | "saved" | "saving" | "clearing" }
  | { kind: "error"; message: string };

export type BinderRestoreResult =
  | { ok: true }
  | { ok: false; message: string; coreRestored: boolean };

const unsupported = "This browser has a saved binder in an unsupported format.";
const AUTOSAVE_DELAY_MS = 400;

export function useBinderAutosave(
  draft: BinderDraft,
  restore: (snapshot: PersistedBinder, isActive: () => boolean, coreAlreadyRestored: boolean) => Promise<BinderRestoreResult | void>,
  active: boolean,
  hasUnsubmittedEntry: boolean,
) {
  const [, navigate] = useLocation();
  const [state, setState] = useState<State>({ kind: "loading" });
  const status = useRef<State>(state);
  const revision = useRef<string | null | undefined>(undefined);
  const latest = useRef(draft);
  const observedDraft = useRef(draft);
  const saved = useRef(draft);
  const savedDraft = useRef<BinderDraft | null>(draft);
  const savedSnapshot = useRef<PersistedBinder | null>(null);
  const restorePending = useRef<PersistedBinder | null | undefined>(undefined);
  const coreRestored = useRef(false);
  const writing = useRef<Promise<void> | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNextDraft = useRef(false);
  const leaving = useRef(false);
  const pendingNavigation = useRef<symbol | null>(null);
  const pageActive = useRef(active);
  const additionalDraftDirty = useRef(hasUnsubmittedEntry);
  const mounted = useRef(false);

  function isDirty() {
    return latest.current !== saved.current || additionalDraftDirty.current;
  }

  function clearSaveTimer() {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
  }

  function isRecovering() {
    return status.current.kind === "recovering";
  }

  function show(next: State) {
    status.current = next;
    if (mounted.current) setState(next);
  }

  function savePending() {
    clearSaveTimer();
    if (writing.current) return writing.current;
    if (latest.current === saved.current || (status.current.kind !== "saved" && status.current.kind !== "saving")) {
      return Promise.resolve();
    }
    show({ kind: "saving" });
    const write = async () => {
      while (latest.current !== saved.current && status.current.kind === "saving") {
        const next = latest.current;
        const previousSnapshot = savedSnapshot.current;
        const snapshot = serializeBinder(next, savedDraft.current ?? undefined, previousSnapshot);
        const result = await saveBinderSnapshot(snapshot, revision.current, previousSnapshot);
        if (!result.ok) {
          show({ kind: "error", message: result.reason });
          return;
        }
        revision.current = result.revision;
        saved.current = next;
        savedDraft.current = next;
        savedSnapshot.current = snapshot;
      }
      if (status.current.kind === "saving") show({ kind: "saved" });
    };
    writing.current = write().catch(() => {
      show({ kind: "error", message: "Could not save the binder on this device." });
    }).finally(() => { writing.current = null; });
    return writing.current;
  }

  useLayoutEffect(() => {
    pageActive.current = active;
    additionalDraftDirty.current = hasUnsubmittedEntry;
    if (!active) pendingNavigation.current = null;
    const draftChanged = observedDraft.current !== draft;
    observedDraft.current = draft;
    latest.current = draft;
    if (status.current.kind === "loading" || skipNextDraft.current) {
      saved.current = draft;
      savedDraft.current = draft;
      skipNextDraft.current = false;
      return;
    }
    if (status.current.kind === "error" || status.current.kind === "clearing" || status.current.kind === "recovering") return;
    if (!active) {
      void savePending();
      return;
    }
    if (!draftChanged || draft === saved.current || writing.current) return;
    show({ kind: "saving" });
    clearSaveTimer();
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      void savePending();
    }, AUTOSAVE_DELAY_MS);
  }, [draft, state.kind, active, hasUnsubmittedEntry]);

  useEffect(() => {
    mounted.current = true;
    document.addEventListener("click", leave, true);
    let active = true;
    void (async () => {
      const result = await loadBinderSnapshot();
      if (!active) return;
      if (!result.ok || result.newerVersion) {
        show({ kind: "error", message: result.ok ? unsupported : result.reason });
        return;
      }
      revision.current = result.revision;
      savedSnapshot.current = result.snapshot;
      restorePending.current = result.snapshot;
      if (result.snapshot) {
        const restored = await restore(result.snapshot, () => active, false);
        if (!active) return;
        if (restored && !restored.ok) {
          coreRestored.current = restored.coreRestored;
          if (restored.coreRestored) skipNextDraft.current = true;
          show({ kind: "error", message: restored.message });
          return;
        }
        coreRestored.current = true;
      }
      if (!active) return;
      restorePending.current = undefined;
      skipNextDraft.current = true;
      show({ kind: "saved" });
    })().catch((error: unknown) => {
      if (!active) return;
      const message = error instanceof Error && error.message ? error.message : "Try restoring the saved binder again.";
      show({ kind: "error", message: `The saved binder could not be fully restored. ${message}` });
    });
    return () => {
      active = false;
      mounted.current = false;
      void savePending();
      pendingNavigation.current = null;
      document.removeEventListener("click", leave, true);
    };
  }, []);

  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (leaving.current || (!isDirty() && status.current.kind !== "clearing")) return;
      event.preventDefault();
      event.returnValue = true;
    }
    function flushWhenHidden() {
      if (document.visibilityState === "hidden") void savePending();
    }
    window.addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("visibilitychange", flushWhenHidden);
    };
  }, []);

  async function leave(event: MouseEvent) {
    if (!pageActive.current || (!pendingNavigation.current && status.current.kind !== "clearing"
      && latest.current === saved.current)) return;
    if (!(event.target instanceof Element) || event.defaultPrevented || event.button !== 0
      || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest<HTMLAnchorElement>("a[href]");
    if (!link || link.origin !== window.location.origin || link.pathname === window.location.pathname
      || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pendingNavigation.current || status.current.kind === "clearing") return;
    const intent = Symbol();
    const destination = link.pathname + link.search + link.hash;
    pendingNavigation.current = intent;
    try {
      await savePending();
      if (pendingNavigation.current !== intent || (status.current as State).kind === "clearing") return;
      if (latest.current === saved.current ||
        window.confirm("Your binder edits are still in this tab. Leave this page without saving?")) {
        navigate(destination);
      }
    } finally {
      if (pendingNavigation.current === intent) pendingNavigation.current = null;
    }
  }

  async function retry(replace = false) {
    if (status.current.kind !== "error") return;
    if (restorePending.current !== undefined && !replace) {
      const snapshot = restorePending.current;
      const coreWasRestored = coreRestored.current;
      if (!coreWasRestored && latest.current !== saved.current
        && !window.confirm("Retry binder recovery? This may replace edits made in this tab while recovery was paused.")) return;
      show({ kind: "recovering" });
      try {
        const restored = snapshot
          ? await restore(snapshot, () => mounted.current && status.current.kind === "recovering", coreWasRestored)
          : { ok: true as const };
        if (!mounted.current || !isRecovering()) return;
        if (restored && !restored.ok) {
          coreRestored.current = restored.coreRestored;
          if (!coreWasRestored && restored.coreRestored) skipNextDraft.current = true;
          show({ kind: "error", message: restored.message });
          return;
        }
        restorePending.current = undefined;
        coreRestored.current = true;
        if (!coreWasRestored) skipNextDraft.current = true;
        show({ kind: "saved" });
        await savePending();
      } catch (error) {
        if (!mounted.current || !isRecovering()) return;
        const message = error instanceof Error && error.message ? error.message : "Try restoring the saved binder again.";
        show({ kind: "error", message: `The saved binder could not be fully restored. ${message}` });
      }
      return;
    }
    const result = await loadBinderSnapshot();
    if (!mounted.current) return;
    if (!result.ok || result.newerVersion) {
      show({ kind: "error", message: result.ok ? unsupported : result.reason });
      return;
    }
    if (status.current.kind !== "error") return;
    const initialLoadFailed = revision.current === undefined;
    if (initialLoadFailed && result.snapshot && latest.current !== saved.current && !replace) {
      show({ kind: "error", message: "There is a saved binder on this device and edits in this tab. Choose which binder to keep." });
      return;
    }
    if (initialLoadFailed && result.snapshot && latest.current !== saved.current && replace
      && !window.confirm("Replace the binder saved on this device with the edits in this tab?")) return;
    const revisionChanged = !initialLoadFailed && revision.current !== result.revision;
    if (revisionChanged) {
      if (!replace) {
        show({ kind: "error", message: "There is a different saved binder. Keep editing here, or choose which binder to keep." });
        return;
      }
      if (!window.confirm("Replace the binder saved on this device with the edits in this tab? Other tabs may hold a different binder.")) return;
    }
    if (initialLoadFailed && !result.snapshot && latest.current !== saved.current && !replace) {
      revision.current = result.revision;
      savedSnapshot.current = null;
      restorePending.current = undefined;
      show({ kind: "saved" });
      await savePending();
      return;
    }
    if (revisionChanged || (initialLoadFailed && replace)) savedDraft.current = null;
    revision.current = result.revision;
    savedSnapshot.current = result.snapshot;
    if (initialLoadFailed && !replace) {
      restorePending.current = result.snapshot;
      show({ kind: "recovering" });
      try {
        const restored = result.snapshot
          ? await restore(result.snapshot, () => mounted.current && isRecovering(), false)
          : { ok: true as const };
        if (!mounted.current || !isRecovering()) return;
        if (restored && !restored.ok) {
          coreRestored.current = restored.coreRestored;
          if (restored.coreRestored) skipNextDraft.current = true;
          show({ kind: "error", message: restored.message });
          return;
        }
        restorePending.current = undefined;
        coreRestored.current = Boolean(result.snapshot);
        skipNextDraft.current = true;
        show({ kind: "saved" });
      } catch (error) {
        if (!mounted.current || !isRecovering()) return;
        const message = error instanceof Error && error.message ? error.message : "Try restoring the saved binder again.";
        show({ kind: "error", message: `The saved binder could not be fully restored. ${message}` });
      }
      return;
    }
    restorePending.current = undefined;
    show({ kind: "saved" });
    await savePending();
  }

  async function clear(reset: () => void) {
    if (status.current.kind !== "saved" && status.current.kind !== "saving") return false;
    clearSaveTimer();
    show({ kind: "clearing" });
    await writing.current;
    if (!mounted.current || (status.current as State).kind !== "clearing") return false;
    const result = await clearBinderSnapshot(revision.current);
    if (!mounted.current) return false;
    if (!result.ok) {
      show({ kind: "error", message: `Could not clear the saved binder. ${result.reason}` });
      return false;
    }
    revision.current = result.revision;
    savedSnapshot.current = null;
    restorePending.current = undefined;
    skipNextDraft.current = true;
    reset();
    show({ kind: "saved" });
    return true;
  }

  function reload() {
    if (!window.confirm("Reload the saved binder? Any edits or unfinished Manual Entry still open only in this tab will be lost.")) return;
    leaving.current = true;
    window.location.reload();
  }

  return {
    state,
    retry,
    clear,
    reload,
    hasUnsavedEdits: draft !== saved.current,
    hasPendingRestore: restorePending.current !== undefined,
  };
}

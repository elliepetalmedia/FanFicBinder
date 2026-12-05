import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { installUnsavedChangesNavigationGuard } from "@/lib/unsavedChangesNavigation";
import {
  clearBinderSnapshot, loadBinderSnapshot, saveBinderSnapshot, serializeBinder,
  type BinderDraft, type PersistedBinder,
} from "@/lib/persistence/binderStore";

type State =
  | { kind: "loading" | "saved" | "saving" | "clearing" }
  | { kind: "error"; message: string };

const unsupported = "This browser has a saved binder in an unsupported format.";

export function useBinderAutosave(draft: BinderDraft, restore: (snapshot: PersistedBinder) => Promise<void>) {
  const [, navigate] = useLocation();
  const [state, setState] = useState<State>({ kind: "loading" });
  const status = useRef<State>(state);
  const revision = useRef<string | null | undefined>(undefined);
  const latest = useRef(draft);
  const saved = useRef(draft);
  const writing = useRef<Promise<void> | null>(null);
  const skipNextDraft = useRef(false);
  const leaving = useRef(false);
  const pendingNavigation = useRef<symbol | null>(null);

  function show(next: State) {
    status.current = next;
    setState(next);
  }

  function savePending() {
    if (writing.current) return writing.current;
    if (latest.current === saved.current || (status.current.kind !== "saved" && status.current.kind !== "saving")) {
      return Promise.resolve();
    }
    show({ kind: "saving" });
    const write = async () => {
      while (latest.current !== saved.current && status.current.kind === "saving") {
        const next = latest.current;
        const result = await saveBinderSnapshot(serializeBinder(next), revision.current);
        if (!result.ok) {
          show({ kind: "error", message: result.reason });
          return;
        }
        revision.current = result.revision;
        saved.current = next;
      }
      if (status.current.kind === "saving") show({ kind: "saved" });
    };
    writing.current = write().finally(() => { writing.current = null; });
    return writing.current;
  }

  useLayoutEffect(() => {
    latest.current = draft;
    if (status.current.kind === "loading" || skipNextDraft.current) {
      saved.current = draft;
      skipNextDraft.current = false;
      return;
    }
    void savePending();
  }, [draft, state.kind]);

  useEffect(() => {
    document.addEventListener("click", leave, true);
    const removeNavigationGuard = installUnsavedChangesNavigationGuard(
      () => status.current.kind === "clearing" || latest.current !== saved.current,
      () => status.current.kind !== "clearing"
        && window.confirm("Your latest binder edits are still in this tab. Leave without a confirmed save?"),
      { guardInternalLinks: false },
    );
    let active = true;
    void (async () => {
      const result = await loadBinderSnapshot();
      if (!active) return;
      if (!result.ok || result.newerVersion) {
        show({ kind: "error", message: result.ok ? unsupported : result.reason });
        return;
      }
      revision.current = result.revision;
      if (result.snapshot) await restore(result.snapshot);
      if (!active) return;
      skipNextDraft.current = true;
      show({ kind: "saved" });
    })();
    return () => {
      active = false;
      pendingNavigation.current = null;
      document.removeEventListener("click", leave, true);
      removeNavigationGuard();
    };
  }, []);

  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (leaving.current || (latest.current === saved.current && status.current.kind !== "clearing")) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  async function leave(event: MouseEvent) {
    if (!pendingNavigation.current && status.current.kind !== "clearing" && latest.current === saved.current) return;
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
        window.confirm("Your latest binder edits are still in this tab. Leave without a confirmed save?")) {
        navigate(destination);
      }
    } finally {
      if (pendingNavigation.current === intent) pendingNavigation.current = null;
    }
  }

  async function retry(replace = false) {
    if (status.current.kind !== "error") return;
    const result = await loadBinderSnapshot();
    if (!result.ok || result.newerVersion) {
      show({ kind: "error", message: result.ok ? unsupported : result.reason });
      return;
    }
    if (status.current.kind !== "error") return;
    if (revision.current !== result.revision && (revision.current !== undefined || result.snapshot)) {
      if (!replace) {
        show({ kind: "error", message: "There is a different saved binder. Keep editing here, or choose which binder to keep." });
        return;
      }
      if (!window.confirm("Replace the binder saved on this device with the edits in this tab? Other tabs may hold a different binder.")) return;
    }
    revision.current = result.revision;
    show({ kind: "saved" });
    await savePending();
  }

  async function clear(reset: () => void) {
    if (status.current.kind !== "saved" && status.current.kind !== "saving") return false;
    show({ kind: "clearing" });
    await writing.current;
    if ((status.current as State).kind !== "clearing") return false;
    const result = await clearBinderSnapshot(revision.current);
    if (!result.ok) {
      show({ kind: "error", message: `Could not clear the saved binder. ${result.reason}` });
      return false;
    }
    revision.current = result.revision;
    skipNextDraft.current = true;
    reset();
    show({ kind: "saved" });
    return true;
  }

  function reload() {
    if (!window.confirm("Reload the saved binder? Any edits still open only in this tab will be lost.")) return;
    leaving.current = true;
    window.location.reload();
  }

  return { state, retry, clear, reload, hasUnsavedEdits: draft !== saved.current };
}

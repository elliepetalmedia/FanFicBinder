import type { ArchivePayload, ArchiveReply, ArchiveRequest } from "./epubWorkerProtocol";
import type { EpubReader } from "./epubPackage";

export class EpubInspectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EpubInspectionError";
  }
}

const MAX_INSPECTION_MS = 45_000;

export function openInspectionSession(signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./epubInspector.worker.ts", import.meta.url), { type: "module" });
  let nextId = 0;
  let stopped: Error | undefined;
  let pending: { id: number; resolve: (payload: ArchivePayload) => void; reject: (error: Error) => void } | undefined;
  const started = performance.now();
  const expiry = new EpubInspectionError("Inspection exceeded its time limit. Try a smaller EPUB.");
  const cancelled = new DOMException("Inspection was cancelled.", "AbortError");
  const timeout = setTimeout(() => close(expiry), MAX_INSPECTION_MS);
  const abort = () => close(cancelled);
  signal.addEventListener("abort", abort, { once: true });

  function close(reason: Error = cancelled) {
    if (stopped) return;
    stopped = reason;
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    worker.terminate();
    pending?.reject(reason);
    pending = undefined;
  }

  function check() {
    if (!stopped && performance.now() - started >= MAX_INSPECTION_MS) close(expiry);
    if (stopped) throw stopped;
  }

  worker.onmessage = (event: MessageEvent<ArchiveReply>) => {
    const reply = event.data;
    if (!pending || reply.id !== pending.id) return;
    const request = pending;
    pending = undefined;
    if (reply.ok) request.resolve(reply.payload);
    else request.reject(new EpubInspectionError(reply.message));
  };
  worker.onerror = () => close(new EpubInspectionError("This browser could not start the local archive processor."));
  worker.onmessageerror = () => close(new EpubInspectionError("This browser could not transfer the local EPUB data."));

  function send(message: Omit<Extract<ArchiveRequest, { type: "open" }>, "id">
    | Omit<Extract<ArchiveRequest, { type: "read" }>, "id">): Promise<ArchivePayload> {
    check();
    if (pending) throw new Error("EPUB entries must be read sequentially.");
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending = { id, resolve, reject };
      try {
        worker.postMessage({ ...message, id });
      } catch {
        close(new EpubInspectionError("This browser could not open the local EPUB file."));
      }
    });
  }

  async function open(file: Blob): Promise<EpubReader> {
    const index = await send({ type: "open", file });
    if (index.type !== "index") throw new Error("Archive index was unavailable.");
    const sizes = new Map(index.entries);
    return {
      entryCount: index.count,
      paths: Array.from(sizes.keys()),
      size: (path) => sizes.get(path),
      async read(path, maxBytes) {
        const reply = await send({ type: "read", path, maxBytes });
        if (reply.type !== "entry") throw new Error("Archive entry was unavailable.");
        return reply.bytes;
      },
    };
  }

  return { open, check, close };
}

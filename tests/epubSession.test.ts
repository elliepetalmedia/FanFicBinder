import assert from "node:assert/strict";
import { openInspectionSession } from "../client/src/lib/epubInspectionSession";
import type { ArchivePayload, ArchiveReply, ArchiveRequest } from "../client/src/lib/epubWorkerProtocol";

class FakeArchiveWorker {
  static current: FakeArchiveWorker;
  onmessage: ((event: { data: ArchiveReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  last?: ArchiveRequest;

  constructor() { FakeArchiveWorker.current = this; }
  postMessage(message: ArchiveRequest) { this.last = message; }
  terminate() { this.terminated = true; }
  answer(payload: ArchivePayload) {
    assert.ok(this.last);
    this.onmessage?.({ data: { id: this.last.id, ok: true, payload } });
  }
}

export async function runEpubSessionTests() {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", { value: FakeArchiveWorker, configurable: true });
  try {
    const abort = new AbortController();
    const session = openInspectionSession(abort.signal);
    try {
      const opening = session.open(new Blob(["synthetic EPUB test"]));
      const first = FakeArchiveWorker.current;
      first.answer({ type: "index", count: 2, entries: [["mimetype", 20]] });
      const reader = await opening;
      assert.equal(reader.entryCount, 2);
      assert.equal(reader.size("mimetype"), 20);
      const reading = reader.read("mimetype", 20);
      const rejects = assert.rejects(reading, { name: "AbortError" });
      abort.abort();
      await rejects;
      assert.ok(first.terminated);
      assert.throws(session.check, { name: "AbortError" });
      first.answer({ type: "entry", bytes: new Uint8Array(20) });
    } finally {
      session.close();
    }

    const next = openInspectionSession(new AbortController().signal);
    try {
      const opening = next.open(new Blob(["second EPUB test"]));
      const worker = FakeArchiveWorker.current;
      worker.answer({ type: "index", count: 1, entries: [["book.xhtml", 3]] });
      const reader = await opening;
      const reading = reader.read("book.xhtml");
      worker.answer({ type: "entry", bytes: Uint8Array.of(1, 2, 3) });
      assert.deepEqual(await reading, Uint8Array.of(1, 2, 3));
    } finally {
      next.close();
      assert.ok(FakeArchiveWorker.current.terminated);
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, "Worker", previous);
    else Reflect.deleteProperty(globalThis, "Worker");
  }
}

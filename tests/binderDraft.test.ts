import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { JSDOM } from "jsdom";
import { createBinderDatabase } from "./fixtures/binderDatabase";
import { clearBinderSnapshot, deserializeBinder, loadBinderSnapshot, saveBinderSnapshot, serializeBinder } from "../client/src/lib/persistence/binderStore";
import { insertAo3Chapter, skippedAo3Chapters } from "../client/src/lib/importer/ao3Queue";
import type { Chapter } from "../client/src/lib/chapter";
import type { WorkManifest } from "../client/src/lib/sources/types";
import { createEpubBlob } from "../client/src/lib/exporters/epub";

function replaceGlobal(t: TestContext, name: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}

function draft(title: string) {
  return serializeBinder({
    bookTitle: title, authorName: "Manual Author", font: "serif", spacing: "1.6", dropCaps: false,
    outputFormat: "epub", coverImage: null, coverMimeType: "", chapters: [], ao3Import: null,
    authors: ["Author One", "Author Two"], language: "fr-ca",
  });
}

test("draft transactions reject stale saves and clears in either order, including after reload", async (t) => {
  const db = createBinderDatabase(draft("Legacy Metadata Only"));
  replaceGlobal(t, "indexedDB", db.api);
  const a = await loadBinderSnapshot();
  const b = await loadBinderSnapshot();
  assert.ok(a.ok && b.ok);
  assert.equal(a.snapshot?.bookTitle, "Legacy Metadata Only");
  assert.equal(a.snapshot?.language, "fr-CA");
  assert.deepEqual(a.snapshot?.authors, ["Author One", "Author Two"]);

  const [first, stale] = await Promise.all([
    saveBinderSnapshot(draft("Tab B"), b.revision),
    saveBinderSnapshot(draft("Tab A"), a.revision),
  ]);
  assert.ok(first.ok);
  assert.deepEqual(stale, { ok: false, reason: "Another tab changed the saved binder. Your edits are still open in this tab." });
  assert.equal((await loadBinderSnapshot().then((read) => read.ok && read.snapshot?.bookTitle)), "Tab B");
  assert.equal((await clearBinderSnapshot(a.revision)).ok, false);

  const [cleared, staleAfterClear] = await Promise.all([
    clearBinderSnapshot(first.revision),
    saveBinderSnapshot(draft("Stale A"), first.revision),
  ]);
  assert.ok(cleared.ok);
  assert.equal(staleAfterClear.ok, false);
  assert.deepEqual(await loadBinderSnapshot(), { ok: true, snapshot: null, revision: cleared.revision, newerVersion: false });
  const [newer, staleClear] = await Promise.all([
    saveBinderSnapshot(draft("New After Clear"), cleared.revision),
    clearBinderSnapshot(cleared.revision),
  ]);
  assert.ok(newer.ok);
  assert.equal(staleClear.ok, false);
  assert.equal(db.controls.writes, 3);
});

test("unsupported records, failed reads and writes, and newer databases preserve the previous draft", async (t) => {
  const original = draft("Keep This");
  const db = createBinderDatabase(original);
  replaceGlobal(t, "indexedDB", db.api);
  db.controls.failRead = true;
  assert.deepEqual(await loadBinderSnapshot(), { ok: false, reason: "Test read failed" });
  assert.equal((await saveBinderSnapshot(draft("No read"))).ok, false);
  assert.equal((await clearBinderSnapshot(null)).ok, false);
  db.controls.failRead = false;
  db.controls.failWrite = true;
  assert.deepEqual(await clearBinderSnapshot(null), { ok: false, reason: "Test write failed" });
  assert.deepEqual(db.result(), original);
  db.controls.failWrite = false;
  for (const raw of [{ ...original, version: 999 }, { storageVersion: 999, revision: "different", snapshot: null }]) {
    db.setRecord(raw);
    assert.deepEqual(await loadBinderSnapshot(), { ok: true, snapshot: null, revision: null, newerVersion: true });
    assert.equal((await saveBinderSnapshot(draft("Unsupported"), null)).ok, false);
    assert.equal((await clearBinderSnapshot(null)).ok, false);
    assert.deepEqual(db.result(), raw);
  }
  db.setVersion(99);
  assert.deepEqual(await loadBinderSnapshot(), { ok: false, reason: "Test database is newer" });
  assert.equal((await saveBinderSnapshot(draft("Unsupported"), null)).ok, false);
  assert.equal((await clearBinderSnapshot(null)).ok, false);
  assert.equal(db.controls.writes, 0);
});

test("legacy migration rolls back when a split write fails after staging data", async (t) => {
  const coverImage = new ArrayBuffer(1024);
  const legacy = serializeBinder({
    ...draft("Legacy Book"), coverImage, coverMimeType: "image/jpeg", chapters: [one, two, three],
  });
  const db = createBinderDatabase(legacy);
  replaceGlobal(t, "indexedDB", db.api);
  const loaded = await loadBinderSnapshot();
  assert.ok(loaded.ok && loaded.snapshot);

  db.controls.failWriteAfter = 1;
  assert.deepEqual(await saveBinderSnapshot(loaded.snapshot, loaded.revision), {
    ok: false,
    reason: "Test write failed after staged writes",
  });
  assert.deepEqual(db.result(), legacy);
  assert.deepEqual(db.keys(), ["current"]);
  assert.equal(db.controls.writes, 0);

  db.controls.failWriteAfter = undefined;
  const migrated = await saveBinderSnapshot(loaded.snapshot, loaded.revision);
  assert.ok(migrated.ok);
  assert.equal((db.result() as { storageVersion?: number }).storageVersion, 3);
  assert.ok(db.keys().length > 1);
});

test("split records reject sparse chapter keys and report synchronous read scheduling errors", async (t) => {
  const sparse = {
    storageVersion: 3,
    revision: "sparse-header",
    snapshot: { metadata: { version: 1 }, chapterKeys: new Array(1), hasCover: false },
  };
  const sparseDb = createBinderDatabase(sparse);
  replaceGlobal(t, "indexedDB", sparseDb.api);
  assert.deepEqual(await loadBinderSnapshot(), { ok: true, snapshot: null, revision: null, newerVersion: true });
  assert.deepEqual(sparseDb.keys(), ["current"]);

  const db = createBinderDatabase(serializeBinder({ ...draft("Read failure"), chapters: [one] }));
  replaceGlobal(t, "indexedDB", db.api);
  const loaded = await loadBinderSnapshot();
  assert.ok(loaded.ok && loaded.snapshot);
  const migrated = await saveBinderSnapshot(loaded.snapshot, loaded.revision);
  assert.ok(migrated.ok);
  db.controls.throwReadKey = db.keys().find((key) => key.startsWith("binder-chapter:"));
  assert.deepEqual(await loadBinderSnapshot(), { ok: false, reason: "Test read scheduling failed" });
});

test("metadata saves read and write only the split binder header after migration", async (t) => {
  const chapters: Chapter[] = Array.from({ length: 48 }, (_, index) => ({
    id: `large-${index}`,
    title: `Chapter ${index + 1}`,
    content: `<p>${"body ".repeat(15_500)}</p>`,
    wordCount: 15_500,
  }));
  const coverImage = new ArrayBuffer(52_954);
  const sourceDraft = {
    ...draft("Large binder"),
    chapters,
    coverImage,
    coverMimeType: "image/jpeg",
  };
  const legacy = serializeBinder(sourceDraft);
  const db = createBinderDatabase(legacy);
  replaceGlobal(t, "indexedDB", db.api);
  const loaded = await loadBinderSnapshot();
  assert.ok(loaded.ok && loaded.snapshot);
  const monolithicPayloadBytes = chapters.reduce((total, chapter) => total + new TextEncoder().encode(chapter.content).byteLength, 0)
    + coverImage.byteLength;

  const migrated = await saveBinderSnapshot(loaded.snapshot, loaded.revision);
  assert.ok(migrated.ok);
  const beforeUpdate = await loadBinderSnapshot();
  assert.ok(beforeUpdate.ok && beforeUpdate.snapshot);
  assert.equal((db.result() as { snapshot?: { chapterKeys?: string[] } }).snapshot?.chapterKeys?.length, 48);
  assert.equal(db.keys().length, 50, "The header, cover, and 48 chapter payloads are stored separately");

  const updatedDraft = { ...sourceDraft, bookTitle: "Large binder with updated metadata" };
  const updatedSnapshot = serializeBinder(updatedDraft, sourceDraft, beforeUpdate.snapshot);
  const readsBefore = db.controls.reads;
  const readBytesBefore = db.controls.readBytes;
  const writesBefore = db.controls.writes;
  const writeBytesBefore = db.controls.writtenBytes;
  const updated = await saveBinderSnapshot(updatedSnapshot, beforeUpdate.revision, beforeUpdate.snapshot);
  assert.ok(updated.ok);
  assert.equal(db.controls.reads - readsBefore, 1, "A metadata save reads just the current header for its revision check");
  assert.equal(db.controls.writes - writesBefore, 1, "A metadata save rewrites just the header");
  const readBytes = db.controls.readBytes - readBytesBefore;
  const writtenBytes = db.controls.writtenBytes - writeBytesBefore;
  assert.ok(readBytes < 10_000 && readBytes < monolithicPayloadBytes / 100, `Expected a small header read, got ${readBytes} bytes`);
  assert.ok(writtenBytes < 10_000 && writtenBytes < monolithicPayloadBytes / 100, `Expected a small header write, got ${writtenBytes} bytes`);

  const afterUpdate = await loadBinderSnapshot();
  assert.ok(afterUpdate.ok && afterUpdate.snapshot);
  assert.equal(afterUpdate.snapshot.bookTitle, updatedDraft.bookTitle);
  assert.deepEqual(afterUpdate.snapshot.chapters, chapters);
  assert.deepEqual(afterUpdate.snapshot.cover, legacy.cover);
  const stale = await saveBinderSnapshot(serializeBinder({ ...updatedDraft, bookTitle: "Stale tab" }), beforeUpdate.revision, beforeUpdate.snapshot);
  assert.deepEqual(stale, { ok: false, reason: "Another tab changed the saved binder. Your edits are still open in this tab." });
  assert.equal((await loadBinderSnapshot()).ok, true);
});

const work = "https://archiveofourown.org/works/5";
const manifest: WorkManifest = {
  metadata: { workId: "5", sourceUrl: work, title: "Synthetic Work", author: "First & Second", authors: ["First & Author", "Second Author"], language: "fr" },
  chapters: ["11", "12", "13"].map((id, index) => ({ id, order: index + 1, title: "Repeated title", url: `${work}/chapters/${id}` })),
};
const one: Chapter = { id: "one", title: "Repeated title", content: "<p>Jardin distinct un.</p>", wordCount: 3, language: "fr", sourceUrl: `${work}/chapters/11?view_adult=true` };
const two: Chapter = { id: "two", title: "Repeated title", content: "<p>Birke Nummer zwei.</p>", wordCount: 3, language: "de", ao3Source: { workId: "5", chapterId: "12" } };
const three: Chapter = { id: "three", title: "Repeated title", content: "<p>Jardin distinct trois.</p>", wordCount: 3, ao3Source: { workId: "5", chapterId: "13" } };
const other: Chapter = { ...one, id: "other", sourceUrl: "https://archiveofourown.org/works/6/chapters/12" };
const manual: Chapter = { ...two, id: "manual", ao3Source: undefined, language: undefined };

test("retry inserts by work/chapter identity across reload, honors removals, and preserves queue anchors", () => {
  const saved = serializeBinder({
    ...draft("Resume"),
    coverImage: null, coverMimeType: "",
    chapters: [one, other, manual, three],
    ao3Import: { runId: "resume", status: "in-progress", workUrl: work, manifest, removedChapterIds: ["12"] },
  });
  assert.equal(saved.ao3Import?.runId, "resume");
  assert.deepEqual([...skippedAo3Chapters(saved.chapters, manifest, saved.ao3Import?.removedChapterIds)], ["12", "11", "13"]);
  assert.deepEqual([...skippedAo3Chapters(saved.chapters, manifest)], ["11", "13"]);
  const retried = insertAo3Chapter(saved.chapters, two, manifest);
  assert.deepEqual(retried.map(({ id }) => id), ["one", "two", "other", "manual", "three"]);
  assert.equal(insertAo3Chapter(retried, { ...two, id: "retry" }, manifest), retried);
  assert.deepEqual(insertAo3Chapter([three, manual, one], two, manifest).map(({ id }) => id), ["three", "manual", "one", "two"]);
  assert.deepEqual(insertAo3Chapter([manual, three], two, manifest).map(({ id }) => id), ["manual", "two", "three"]);
});

test("redirect source identity and continued sequence checkpoints survive binder migration", () => {
  const redirected: Chapter = {
    id: "redirected",
    title: "Redirected chapter",
    content: "<p>Saved chapter</p>",
    wordCount: 2,
    sourceUrl: "https://story.example/final/chapter?edition=2",
    requestedUrl: "https://story.example/short/chapter?edition=2",
  };
  const snapshot = serializeBinder({
    bookTitle: "Continue a sequence",
    authorName: "Manual Author",
    authors: [],
    language: "en",
    font: "serif",
    spacing: "1.6",
    dropCaps: false,
    outputFormat: "epub",
    coverImage: null,
    coverMimeType: "",
    chapters: [redirected],
    ao3Import: null,
    sequence: {
      pendingUrl: "https://story.example/chapter/101",
      visitedUrls: ["https://story.example/chapter/1"],
      chaptersFetched: 100,
      limitReached: true,
    },
  });
  const restored = deserializeBinder(snapshot).snapshot;
  assert.deepEqual(restored?.chapters, [redirected]);
  assert.deepEqual(restored?.sequence, {
    pendingUrl: "https://story.example/chapter/101",
    visitedUrls: ["https://story.example/chapter/1"],
    chaptersFetched: 100,
    limitReached: true,
    runId: undefined,
    retryAfterAt: undefined,
  });
});

test("retry order and book/chapter language appear in the bytes of an independently opened EPUB", async (t) => {
  const { window } = new JSDOM("");
  replaceGlobal(t, "DOMParser", window.DOMParser);
  replaceGlobal(t, "XMLSerializer", window.XMLSerializer);
  replaceGlobal(t, "Node", window.Node);
  const xmlns = "http://purl.org/dc/elements/1.1/";
  const chapters = insertAo3Chapter([one, three], two, manifest);
  const book = await createEpubBlob(chapters, { title: "Synthetic Retry Book", author: "Unused", authors: manifest.metadata.authors, language: "pt-br" });
  const zip = await JSZip.loadAsync(await book.arrayBuffer());
  const xml = async (path: string) => new window.DOMParser().parseFromString(await zip.file(path)!.async("string"), "application/xml");
  const container = await xml("META-INF/container.xml");
  const path = container.getElementsByTagName("rootfile")[0].getAttribute("full-path")!;
  const doc = await xml(path);
  assert.deepEqual(Array.from(doc.getElementsByTagNameNS(xmlns, "creator"), (node) => node.textContent), ["First & Author", "Second Author"]);
  assert.equal(doc.getElementsByTagNameNS(xmlns, "language")[0].textContent, "pt-BR");
  const manifestFiles = new Map(Array.from(doc.getElementsByTagName("item"), (item) => [item.id, item.getAttribute("href")]));
  const spine = Array.from(doc.getElementsByTagName("itemref"), (item) => manifestFiles.get(item.getAttribute("idref")!));
  assert.deepEqual(spine, ["chapter_1.xhtml", "chapter_2.xhtml", "chapter_3.xhtml"]);
  const bodies = await Promise.all(spine.map(async (file) => {
    const chapter = await xml(path.replace(/[^/]+$/, file!));
    return [chapter.documentElement.getAttribute("xml:lang"), chapter.getElementsByTagName("p")[0].textContent];
  }));
  assert.deepEqual(bodies, [["fr", "Jardin distinct un."], ["de", "Birke Nummer zwei."], ["pt-BR", "Jardin distinct trois."]]);
  window.close();
});

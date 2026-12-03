import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { EpubArchiveError, openEpubArchive } from "../client/src/lib/epubArchive";

const MIME_TYPE = "application/epub+zip";

async function makeArchive(
  files: Array<{ path: string; contents: string; compression?: "STORE" | "DEFLATE" }>,
  streamFiles = false,
): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const file of files) {
    zip.file(file.path, file.contents, { compression: file.compression ?? "DEFLATE" });
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", streamFiles });
}

function asBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes]);
}

function findSignature(bytes: Uint8Array, signature: number, start: number, end: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = start; offset <= end - 4; offset += 1) {
    if (view.getUint32(offset, true) === signature) return offset;
  }
  throw new Error("Expected ZIP record was not found in the fixture.");
}

test("reads stored and deflated files through canonical archive paths", async () => {
  const bytes = await makeArchive([
    { path: "mimetype", contents: MIME_TYPE, compression: "STORE" },
    { path: "META-INF/container.xml", contents: "<container />" },
    { path: "OPS/content.opf", contents: "<package />" },
  ]);
  const reader = await openEpubArchive(asBlob(bytes));

  assert.equal(reader.entryCount, 5);
  assert.equal(reader.size("META-INF/container.xml"), 13);
  assert.deepEqual(reader.paths, ["mimetype", "META-INF/container.xml", "OPS/content.opf"]);
  const [container, packageDocument] = await Promise.all([
    reader.read("META-INF/container.xml"),
    reader.read("OPS/content.opf"),
  ]);
  assert.equal(new TextDecoder().decode(container), "<container />");
  assert.equal(new TextDecoder().decode(packageDocument), "<package />");
});

test("rejects unsafe archive-relative names", async () => {
  const bytes = await makeArchive([
    { path: "mimetype", contents: MIME_TYPE, compression: "STORE" },
    { path: "../outside.txt", contents: "ordinary text" },
  ]);

  await assert.rejects(openEpubArchive(asBlob(bytes)), (error: unknown) =>
    error instanceof EpubArchiveError && error.code === "invalid-archive" && !error.message.includes("outside"),
  );
});

test("requires the uncompressed mimetype record to be first", async () => {
  const bytes = await makeArchive([
    { path: "OPS/content.opf", contents: "<package />" },
    { path: "mimetype", contents: MIME_TYPE, compression: "STORE" },
  ]);

  await assert.rejects(openEpubArchive(asBlob(bytes)), (error: unknown) =>
    error instanceof EpubArchiveError && error.code === "invalid-archive",
  );
});

test("rejects conflicting file and directory entries", async () => {
  const bytes = await makeArchive([
    { path: "mimetype", contents: MIME_TYPE, compression: "STORE" },
    { path: "OPS", contents: "ordinary file", compression: "STORE" },
    { path: "OPS/story.xhtml", contents: "ordinary content document" },
  ]);
  await assert.rejects(openEpubArchive(asBlob(bytes)), { code: "invalid-archive" });
});

test("enforces an entry read limit on an ordinary deflated file", async () => {
  const bytes = await makeArchive([
    { path: "mimetype", contents: MIME_TYPE, compression: "STORE" },
    { path: "chapter.xhtml", contents: "hello world" },
  ]);
  const reader = await openEpubArchive(asBlob(bytes));
  await assert.rejects(reader.read("chapter.xhtml", 5), { code: "archive-limit" });
  assert.equal(new TextDecoder().decode(await reader.read("chapter.xhtml", 11)), "hello world");
});

test("rejects a non-ZIP file and a ZIP with too many entries", async () => {
  await assert.rejects(openEpubArchive(new Blob(["Plain text is not an EPUB archive."])), { code: "invalid-archive" });
  const zip = new JSZip();
  zip.file("mimetype", MIME_TYPE, { compression: "STORE" });
  for (let index = 0; index < 5_000; index++) zip.file("entry-" + index, "");
  await assert.rejects(openEpubArchive(asBlob(await zip.generateAsync({ type: "uint8array" }))), { code: "archive-limit" });
});
test("checks extracted bytes against the ZIP CRC32", async () => {
  const bytes = await makeArchive([
    { path: "mimetype", contents: MIME_TYPE, compression: "STORE" },
    { path: "OPS/content.opf", contents: "<package />" },
  ]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findSignature(bytes, 0x06054b50, Math.max(0, bytes.byteLength - 65_557), bytes.byteLength);
  const centralOffset = view.getUint32(eocd + 16, true);
  let central = centralOffset;
  while (view.getUint32(central, true) === 0x02014b50) {
    const nameLength = view.getUint16(central + 28, true);
    const extraLength = view.getUint16(central + 30, true);
    const commentLength = view.getUint16(central + 32, true);
    const name = new TextDecoder().decode(bytes.subarray(central + 46, central + 46 + nameLength));
    if (name === "OPS/content.opf") break;
    central += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(view.getUint32(central, true), 0x02014b50);
  const localOffset = view.getUint32(central + 42, true);
  const alteredCrc = view.getUint32(central + 16, true) ^ 1;
  view.setUint32(central + 16, alteredCrc, true);
  view.setUint32(localOffset + 14, alteredCrc, true);

  const reader = await openEpubArchive(asBlob(bytes));
  await assert.rejects(reader.read("OPS/content.opf"), (error: unknown) =>
    error instanceof EpubArchiveError && error.code === "invalid-archive",
  );
});


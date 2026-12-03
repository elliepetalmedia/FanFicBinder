import assert from "node:assert/strict";
import {
  EpubPackageError,
  parseEpubPackage,
  parseSafeEpubXml,
  resolveEpubArchiveReference,
} from "../client/src/lib/epubPackage";

export async function runEpubPackageTests() {
  assert.deepEqual(
    resolveEpubArchiveReference("../chapters/one.xhtml#part%201", "OPS/Text/package.opf"),
    { path: "OPS/chapters/one.xhtml", fragment: "part 1" },
  );
  assert.deepEqual(
    resolveEpubArchiveReference("Text%20One.xhtml#start", "OPS/package.opf"),
    { path: "OPS/Text One.xhtml", fragment: "start" },
  );
  assert.deepEqual(
    resolveEpubArchiveReference("#cover", "OPS/package.opf"),
    { path: "OPS/package.opf", fragment: "cover" },
  );
  assert.deepEqual(
    resolveEpubArchiveReference("./Text/../chapter.xhtml", "OPS/package.opf"),
    { path: "OPS/chapter.xhtml" },
  );
  assert.deepEqual(
    resolveEpubArchiveReference("../../chapter.xhtml", "OPS/Text/package.opf"),
    { path: "chapter.xhtml" },
  );
  for (const unsafe of [
    "../../../escape.xhtml",
    "%2e%2e/escape.xhtml",
    "%2E./escape.xhtml",
    "folder%2fescape.xhtml",
    String.raw`\\server\file.xhtml`,
    "/OPS/chapter.xhtml",
    "https://example.invalid/chapter.xhtml",
    "chapter.xhtml?remote=1",
  ]) {
    assert.equal(
      resolveEpubArchiveReference(unsafe, "OPS/Text/package.opf"),
      undefined,
      unsafe,
    );
  }

  const encode = (xml: string) => new TextEncoder().encode(xml);
  assert.throws(
    () => parseSafeEpubXml(encode('<!DOCTYPE package SYSTEM "https://example.invalid/external.dtd"><package/>')),
    (error) => error instanceof EpubPackageError && !error.message.includes("example.invalid"),
  );
  assert.throws(
    () => parseSafeEpubXml(encode('<!DOCTYPE package [<!ENTITY x SYSTEM "file:///private">]><package>&x;</package>')),
    EpubPackageError,
  );
  assert.throws(
    () => parseSafeEpubXml(encode('<?xml-stylesheet href="https://example.invalid/style.css"?><package/>')),
    EpubPackageError,
  );
  assert.throws(
    () => parseSafeEpubXml(new Uint8Array(2 * 1024 * 1024 + 1), 4 * 1024 * 1024),
    EpubPackageError,
  );
  await assert.rejects(
    parseEpubPackage({
      entryCount: 0,
      paths: [],
      size: () => undefined,
      read: async () => new Uint8Array(),
    }),
    EpubPackageError,
  );
}

import assert from "node:assert/strict";
import test from "node:test";
import { coverDownloadName } from "../client/src/lib/epubCoverSession";
import { metadataDownloadName } from "../client/src/lib/epubMetadataSession";

const byteLength = (value: string) => new TextEncoder().encode(value).byteLength;

test("EPUB editor downloads preserve Unicode titles and distinct output suffixes", () => {
  const metadata = metadataDownloadName("月の森.epub");
  const cover = coverDownloadName("雪の城.epub");

  assert.equal(metadata, "月の森-metadata-edited.epub");
  assert.equal(cover, "雪の城-cover-edited.epub");
  assert.notEqual(metadata, "月の森.epub");
  assert.notEqual(cover, "雪の城.epub");
  assert.notEqual(metadata, cover);
});

test("EPUB editor download names stay bounded and safe for Windows", () => {
  const longFilename = `${"語".repeat(300)}.epub`;
  const names = [
    metadataDownloadName(longFilename),
    coverDownloadName(longFilename),
    metadataDownloadName("CON.epub"),
    coverDownloadName(".epub"),
    metadataDownloadName("../title?:.epub"),
  ];

  for (const name of names) {
    assert.ok(byteLength(name) <= 200, `${name.slice(-40)} must fit the byte limit`);
    assert.match(name, /\.epub$/);
    assert.doesNotMatch(name, /[<>:"/\\|?*\p{Cc}\p{Cs}]/u);
    assert.notEqual(name, longFilename);
  }
  assert.match(names[2], /^_CON-metadata-edited\.epub$/);
  assert.match(names[3], /^Untitled-cover-edited\.epub$/);
  assert.notEqual(names[2].toUpperCase(), "CON.EPUB");
});

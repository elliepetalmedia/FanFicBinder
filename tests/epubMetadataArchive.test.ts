import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { openEpubArchive } from "../client/src/lib/epubArchive";
import {
  EpubMetadataArchiveError,
  repackageEpubMetadata,
  repackageEpubWithResources,
} from "../client/src/lib/epubMetadataArchive";
import { createEpub3InspectorFixture } from "./fixtures/epubInspectorFixtures";

const PACKAGE_PATH = "OPS/Book Files/package.opf";

async function addEntry(bytes: Uint8Array, path: string, contents: string): Promise<Blob> {
  const archive = await JSZip.loadAsync(bytes);
  archive.file(path, contents);
  archive.file("mimetype", "application/epub+zip", { compression: "STORE" });
  const updated = await archive.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return new Blob([updated]);
}

async function createNumericPathEpub(): Promise<Blob> {
  const archive = await JSZip.loadAsync(await createEpub3InspectorFixture());
  archive.file("123", Uint8Array.of(1, 2, 3), { binary: true, createFolders: false });
  archive.file("empty-directory/", null, { dir: true, createFolders: false });
  archive.file("mimetype", "application/epub+zip", { compression: "STORE" });
  const orderedPaths = ["mimetype", ...Object.keys(archive.files).filter((path) => path !== "mimetype")];
  archive.forEach = (callback) => {
    for (const path of orderedPaths) {
      const entry = archive.files[path];
      if (entry) callback(path, entry);
    }
  };
  return new Blob([await archive.generateAsync({ type: "uint8array", compression: "DEFLATE" })]);
}

async function createResourceFixture(): Promise<Blob> {
  const archive = await JSZip.loadAsync(await createEpub3InspectorFixture());
  const packageDocument = await archive.file(PACKAGE_PATH)!.async("string");
  archive.file(
    PACKAGE_PATH,
    packageDocument.replace(
      "</manifest>",
      '<item id="stylesheet" href="../Styles/theme.css" media-type="text/css"/>' +
        '<item id="font" href="../Fonts/embedded.woff2" media-type="font/woff2"/></manifest>',
    ),
  );
  const chapterPath = "OPS/Text/chapter-one.xhtml";
  const chapter = await archive.file(chapterPath)!.async("string");
  archive.file(chapterPath, chapter.replace("<head>", '<head><link rel="stylesheet" href="../Styles/theme.css"/>'));
  archive.file("OPS/Styles/theme.css", new TextEncoder().encode("@font-face { src: url('../Fonts/embedded.woff2'); }"), {
    binary: true,
    createFolders: false,
  });
  archive.file("OPS/Fonts/embedded.woff2", Uint8Array.of(0x77, 0x4f, 0x46, 0x32, 0, 1, 2, 3), {
    binary: true,
    createFolders: false,
  });
  archive.file("META-INF/vendor/unknown.bin", Uint8Array.of(0, 255, 17, 34), {
    binary: true,
    createFolders: false,
  });
  archive.file("mimetype", "application/epub+zip", { compression: "STORE" });
  return new Blob([await archive.generateAsync({ type: "uint8array", compression: "DEFLATE" })]);
}

test("repackages an EPUB with a stored first mimetype and preserves all other entry bytes", async () => {
  const original = new Blob([await createEpub3InspectorFixture()]);
  const originalReader = await openEpubArchive(original);
  const originalPackage = await originalReader.read(PACKAGE_PATH);
  const packageText = new TextDecoder().decode(originalPackage);
  const updatedPackage = new TextEncoder().encode(
    packageText.replace("Inspector EPUB 3 Fixture", "A Revised Title & More"),
  );
  const result = await repackageEpubMetadata(original, PACKAGE_PATH, updatedPackage);

  assert.equal(result.blob.type, "application/epub+zip");
  assert.equal(result.entryCount, originalReader.entryCount);
  assert.equal(new TextDecoder().decode(result.packageBytes), new TextDecoder().decode(updatedPackage));
  assert.deepEqual(result.containerBytes, await originalReader.read("META-INF/container.xml"));

  const outputBytes = new Uint8Array(await result.blob.arrayBuffer());
  const outputView = new DataView(outputBytes.buffer, outputBytes.byteOffset, outputBytes.byteLength);
  assert.equal(outputView.getUint32(0, true), 0x04034b50);
  assert.equal(outputView.getUint16(8, true), 0, "the first local record must be stored");
  assert.equal(outputView.getUint16(28, true), 0, "the first local record must not have an extra field");
  const firstNameLength = outputView.getUint16(26, true);
  assert.equal(
    new TextDecoder().decode(outputBytes.subarray(30, 30 + firstNameLength)),
    "mimetype",
  );

  const outputReader = await openEpubArchive(result.blob);
  assert.deepEqual(new Set(outputReader.paths), new Set(originalReader.paths));
  assert.deepEqual(new Set(outputReader.directoryPaths), new Set(originalReader.directoryPaths));
  for (const path of originalReader.paths) {
    if (path === PACKAGE_PATH) {
      assert.deepEqual(await outputReader.read(path), updatedPackage);
    } else {
      assert.deepEqual(await outputReader.read(path), await originalReader.read(path), `${path} must be byte-identical`);
    }
  }
});

test("keeps mimetype first with numeric root paths and preserves explicit directories", async () => {
  const original = await createNumericPathEpub();
  const originalReader = await openEpubArchive(original);
  assert.ok(originalReader.paths.includes("123"));
  assert.ok(originalReader.directoryPaths.includes("empty-directory"));
  const originalPackage = await originalReader.read(PACKAGE_PATH);
  const updatedPackage = new TextEncoder().encode(
    new TextDecoder().decode(originalPackage).replace("Inspector EPUB 3 Fixture", "Numeric Path Fixture"),
  );

  const result = await repackageEpubMetadata(original, PACKAGE_PATH, updatedPackage);
  const outputReader = await openEpubArchive(result.blob);
  assert.equal(outputReader.entryCount, originalReader.entryCount);
  assert.deepEqual(new Set(outputReader.directoryPaths), new Set(originalReader.directoryPaths));
  assert.deepEqual(await outputReader.read("123"), await originalReader.read("123"));
});

test("preserves stylesheet, font, and unknown binary resource bytes", async () => {
  const original = await createResourceFixture();
  const originalReader = await openEpubArchive(original);
  const packageBytes = await originalReader.read(PACKAGE_PATH);
  const updatedPackage = new TextEncoder().encode(
    new TextDecoder().decode(packageBytes).replace("Inspector EPUB 3 Fixture", "Resource Fixture"),
  );
  const result = await repackageEpubMetadata(original, PACKAGE_PATH, updatedPackage);
  const outputReader = await openEpubArchive(result.blob);

  for (const path of [
    "OPS/Styles/theme.css",
    "OPS/Fonts/embedded.woff2",
    "META-INF/vendor/unknown.bin",
  ]) {
    assert.deepEqual(await outputReader.read(path), await originalReader.read(path), `${path} must be byte-identical`);
  }
});

test("replaces and adds only explicitly allowlisted resources and returns their reopened bytes", async () => {
  const original = new Blob([await createEpub3InspectorFixture()]);
  const source = await openEpubArchive(original);
  const packageBytes = await source.read(PACKAGE_PATH);
  const updatedPackageBytes = new TextEncoder().encode(
    new TextDecoder().decode(packageBytes).replace("Inspector EPUB 3 Fixture", "Cover Fixture"),
  );
  const coverPath = "OPS/Images/cover.png";
  const updatedCoverBytes = Uint8Array.of(9, 8, 7, 6);
  const pagePath = "OPS/Text/chapter-one.xhtml";
  const updatedPageBytes = new TextEncoder().encode("<html><body>Updated cover page.</body></html>");
  const newCoverPath = "OPS/Images/cover-new.png";
  const newCoverBytes = Uint8Array.of(5, 4, 3, 2, 1);
  const numericPathBytes = Uint8Array.of(6, 2, 6, 4);

  const result = await repackageEpubWithResources(
    original,
    PACKAGE_PATH,
    [
      { path: PACKAGE_PATH, bytes: updatedPackageBytes },
      { path: coverPath, bytes: updatedCoverBytes },
      { path: pagePath, bytes: updatedPageBytes },
    ],
    [
      { path: newCoverPath, bytes: newCoverBytes },
      { path: "123", bytes: numericPathBytes },
    ],
  );
  const output = await openEpubArchive(result.blob);
  assert.deepEqual(
    result.resources.map(({ path }) => path).sort(),
    [coverPath, pagePath, newCoverPath, "123"].sort(),
  );
  assert.deepEqual(await output.read(coverPath), updatedCoverBytes);
  assert.deepEqual(await output.read(pagePath), updatedPageBytes);
  assert.deepEqual(await output.read(newCoverPath), newCoverBytes);
  assert.deepEqual(await output.read("123"), numericPathBytes);
  for (const { path, bytes } of result.resources) assert.deepEqual(bytes, await output.read(path));
  assert.deepEqual(await output.read("OPS/Text/chapter-two.xhtml"), await source.read("OPS/Text/chapter-two.xhtml"));
});

test("allows a cover-only replacement while returning the unchanged package bytes", async () => {
  const original = new Blob([await createEpub3InspectorFixture()]);
  const source = await openEpubArchive(original);
  const packageBytes = await source.read(PACKAGE_PATH);
  const coverBytes = Uint8Array.of(7, 7, 7, 7);
  const result = await repackageEpubWithResources(
    original,
    PACKAGE_PATH,
    [{ path: "OPS/Images/cover.png", bytes: coverBytes }],
  );

  assert.deepEqual(result.packageBytes, packageBytes);
  assert.deepEqual(result.resources, [{ path: "OPS/Images/cover.png", bytes: coverBytes }]);
});

test("rejects unsafe, duplicate, and colliding additions", async () => {
  const original = new Blob([await createEpub3InspectorFixture()]);
  const source = await openEpubArchive(original);
  const packageBytes = await source.read(PACKAGE_PATH);
  const packageReplacement = { path: PACKAGE_PATH, bytes: packageBytes };
  const invalidAdditions = [
    [{ path: "../outside.png", bytes: Uint8Array.of(1) }],
    [{ path: "OPS/Images/cover.png", bytes: Uint8Array.of(1) }],
    [{ path: "OPS/Text/chapter-one.xhtml/child.png", bytes: Uint8Array.of(1) }],
    [
      { path: "OPS/Images/new.png", bytes: Uint8Array.of(1) },
      { path: "OPS/Images/new.png", bytes: Uint8Array.of(2) },
    ],
  ];
  for (const additions of invalidAdditions) {
    await assert.rejects(
      repackageEpubWithResources(original, PACKAGE_PATH, [packageReplacement], additions),
      (error: unknown) => error instanceof EpubMetadataArchiveError && error.code === "invalid-mutation",
    );
  }
});

test("refuses to repackage signed EPUBs", async () => {
  const signed = await addEntry(
    await createEpub3InspectorFixture(),
    "META-INF/signatures.xml",
    "<signatures xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\" />",
  );
  await assert.rejects(
    repackageEpubMetadata(signed, PACKAGE_PATH, new TextEncoder().encode("<package />")),
    (error: unknown) => error instanceof EpubMetadataArchiveError && error.code === "signed-publication",
  );
});

test("refuses EPUBs with any encryption declaration, including font obfuscation", async () => {
  const encrypted = await addEntry(
    await createEpub3InspectorFixture(),
    "META-INF/encryption.xml",
    "<encryption xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\" />",
  );
  await assert.rejects(
    repackageEpubMetadata(encrypted, PACKAGE_PATH, new TextEncoder().encode("<package />")),
    (error: unknown) => error instanceof EpubMetadataArchiveError && error.code === "encryption-declaration",
  );
});

test("refuses EPUBs with a container-level rights declaration", async () => {
  const restricted = await addEntry(
    await createEpub3InspectorFixture(),
    "META-INF/rights.xml",
    "<rights />",
  );
  await assert.rejects(
    repackageEpubMetadata(restricted, PACKAGE_PATH, new TextEncoder().encode("<package />")),
    (error: unknown) => error instanceof EpubMetadataArchiveError && error.code === "rights-management",
  );
});

test("rejects a package path that is absent or targets the container", async () => {
  const original = new Blob([await createEpub3InspectorFixture()]);
  const replacement = new TextEncoder().encode("<package />");
  await assert.rejects(
    repackageEpubMetadata(original, "missing.opf", replacement),
    (error: unknown) => error instanceof EpubMetadataArchiveError && error.code === "invalid-package-path",
  );
  await assert.rejects(
    repackageEpubMetadata(original, "META-INF/container.xml", replacement),
    (error: unknown) => error instanceof EpubMetadataArchiveError && error.code === "invalid-package-path",
  );
});

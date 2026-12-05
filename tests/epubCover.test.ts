import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import test, { after } from "node:test";
import {
  discoverEpubCover,
  planEpubCoverMutation,
  verifyEpubCoverMutation,
  type EpubCoverDiscovery,
} from "../client/src/lib/epubCover";
import { parseEditableEpubXml } from "../client/src/lib/epubEditablePackage";
import { parseEpubPackage, parseSafeEpubXml, type EpubReader } from "../client/src/lib/epubPackage";

const { window } = new JSDOM();
Object.assign(globalThis, { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer, Node: window.Node });
after(() => window.close());

const OPF = "http://www.idpf.org/2007/opf";
const DC = "http://purl.org/dc/elements/1.1/";
const EPUB = "http://www.idpf.org/2007/ops";
const XHTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";
const PNG = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl5Z0cAAAAASUVORK5CYII=",
  "base64",
));

interface FixtureOptions {
  version?: "2.0" | "3.0";
  coverMarker?: boolean;
  interior?: string | null;
  layout?: "fixed" | "mixed-per-spine" | "spine-property";
  includeNav?: boolean;
  includeNavInSpine?: boolean;
  ambiguousCoverPage?: boolean;
  coverLandmark?: string;
}

function packageXml(options: FixtureOptions): string {
  const version = options.version ?? "3.0";
  const isV3 = version.startsWith("3");
  const marker = options.coverMarker && isV3
    ? '<opf:item id="old-cover" href="Images/old.png" media-type="image/png" properties="cover-image"/>'
    : '<opf:item id="old-cover" href="Images/old.png" media-type="image/png"/>';
  const legacy = options.coverMarker && !isV3 ? '<opf:meta name="cover" content="old-cover"/>' : "";
  const layout = options.layout === "fixed"
    ? '<opf:meta property="rendition:layout">pre-paginated</opf:meta>'
    : options.layout === "mixed-per-spine"
      ? '<opf:meta property="rendition:layout">reflowable</opf:meta><opf:meta property="rendition:layout" refines="#coverref">pre-paginated</opf:meta>'
      : "";
  const navItem = isV3 && options.includeNav !== false
    ? '<opf:item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
    : "";
  const coverPageItem = options.interior === null
    ? ""
    : '<opf:item id="cover-page" href="Text/cover.xhtml" media-type="application/xhtml+xml"/>';
  const secondCoverItem = options.ambiguousCoverPage
    ? '<opf:item id="second-cover" href="Text/second-cover.xhtml" media-type="application/xhtml+xml"/>'
    : "";
  const guide = !isV3 && options.interior !== null
    ? '<opf:guide><opf:reference type="cover" title="Cover" href="Text/cover.xhtml"/></opf:guide>'
    : "";
  const pageItemref = options.interior === null ? "" : '<opf:itemref id="coverref" idref="cover-page"' +
    (options.layout === "spine-property" ? ' properties="rendition:layout-pre-paginated"' : '') + '/>';
  const navItemref = options.includeNavInSpine ? '<opf:itemref idref="nav"/>' : "";
  const secondCoverItemref = options.ambiguousCoverPage ? '<opf:itemref idref="second-cover"/>' : "";
  return `<?xml version="1.0"?>
<?fixture keep-processing-instruction?>
<!-- Keep the package comment. -->
<opf:package xmlns:opf="${OPF}" xmlns:dc="${DC}" xmlns:epub="${EPUB}" version="${version}" unique-identifier="uid">
  <opf:metadata>
    <dc:identifier id="uid">urn:example:cover-test</dc:identifier>
    <dc:title id="cover-image-edited">Cover test</dc:title>
    <dc:language>en</dc:language>
    <dc:date>2000-02-29</dc:date>
    ${legacy}${layout}
    ${isV3 ? '<opf:meta property="dcterms:modified">2024-01-01T00:00:00Z</opf:meta>' : ""}
  </opf:metadata>
  <opf:manifest>
    ${navItem}
    ${marker}
    ${coverPageItem}
    ${secondCoverItem}
    <opf:item id="chapter" href="Text/chapter.xhtml" media-type="application/xhtml+xml"/>
  </opf:manifest>
  <opf:spine>${navItemref}${pageItemref}${secondCoverItemref}<opf:itemref idref="chapter"/></opf:spine>
  ${guide}
</opf:package>`;
}

function interiorXhtml(markup = `<div epub:type="cover"><img id="cover-img" src="../Images/old.png" alt="Cover"/></div>`): string {
  return `<?xml version="1.0"?><html xmlns="${XHTML}" xmlns:epub="${EPUB}"><head><title>Cover</title></head><body>${markup}</body></html>`;
}

function createReader(options: FixtureOptions = {}): EpubReader {
  const entries = new Map<string, Uint8Array>();
  const encode = (value: string) => new TextEncoder().encode(value);
  entries.set("mimetype", encode("application/epub+zip"));
  entries.set("META-INF/container.xml", encode(
    `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  ));
  entries.set("OPS/package.opf", encode(packageXml(options)));
  entries.set("OPS/Images/old.png", PNG.slice());
  entries.set("OPS/Text/chapter.xhtml", encode(
    `<html xmlns="${XHTML}"><head><title>Chapter</title></head><body><p>Chapter text.</p></body></html>`,
  ));
  if (options.interior !== null) entries.set("OPS/Text/cover.xhtml", encode(interiorXhtml(options.interior ?? undefined)));
  if (options.ambiguousCoverPage) {
    entries.set("OPS/Text/second-cover.xhtml", encode(interiorXhtml(`<div epub:type="cover"><img src="../Images/old.png" alt="Second cover"/></div>`)));
  }
  if (options.includeNav !== false && (options.version ?? "3.0").startsWith("3")) {
    entries.set("OPS/nav.xhtml", encode(
      `<html xmlns="${XHTML}" xmlns:epub="${EPUB}"><head><title>Contents</title></head><body><nav epub:type="landmarks"><ol><li><a epub:type="cover" href="${options.coverLandmark ?? "Text/cover.xhtml"}">Cover</a></li></ol></nav></body></html>`,
    ));
  }
  return {
    entryCount: entries.size,
    paths: Array.from(entries.keys()),
    size(path) { return entries.get(path)?.byteLength; },
    async read(path, maxBytes = Number.POSITIVE_INFINITY) {
      const bytes = entries.get(path);
      if (!bytes) throw new Error(`missing ${path}`);
      if (bytes.byteLength > maxBytes) throw new RangeError("too large");
      return bytes.slice();
    },
  };
}

async function openFixture(options: FixtureOptions = {}) {
  const reader = createReader(options);
  const book = await parseEpubPackage(reader);
  const packageDocument = parseEditableEpubXml(await reader.read(book.packagePath));
  const discovery = await discoverEpubCover(reader, book, packageDocument);
  return { reader, book, packageDocument, discovery };
}

const replacement = { bytes: PNG, mediaType: "image/png" as const, width: 1, height: 1 };

test("EPUB 3 cover replacement preserves old image, package identity and a simple page", async () => {
  const source = await openFixture({ coverMarker: true });
  assert.equal(source.discovery.supported, true);
  assert.equal(source.discovery.library.status, "declared");
  assert.equal(source.discovery.library.path, "OPS/Images/old.png");
  assert.equal(source.discovery.interior.status, "simple");
  assert.deepEqual(source.discovery.sharedImagePaths, ["OPS/Images/old.png"]);

  const plan = await planEpubCoverMutation(source.reader, source.book, source.packageDocument, source.discovery, replacement, { interior: "update-simple" });
  assert.equal(plan.operation, "replace");
  assert.equal(plan.summary.library, "replaced");
  assert.equal(plan.summary.interior, "updated");
  assert.equal(plan.summary.createdResource, true);
  assert.equal(plan.summary.retainedOldResource, true);
  assert.equal(plan.writes.find(({ kind }) => kind === "cover-image")?.path, plan.expected.coverPath);
  assert.notEqual(plan.expected.coverPath, "OPS/Images/old.png");
  assert.equal(plan.expected.coverId, "cover-image-edited-2", "metadata id collision is avoided");
  assert.equal(plan.expected.spineIds.join(","), "cover-page,chapter");

  const packageAfter = parseSafeEpubXml(plan.packageBytes);
  const pageWrite = plan.writes.find(({ kind }) => kind === "interior-cover-page");
  assert.ok(pageWrite);
  const pageAfter = parseSafeEpubXml(pageWrite.bytes);
  assert.equal(pageAfter.getElementById("cover-img")?.getAttribute("src"), "../Images/cover-edited.png");
  assert.match(new XMLSerializer().serializeToString(packageAfter), /Keep the package comment/);
  assert.match(new XMLSerializer().serializeToString(packageAfter), /fixture keep-processing-instruction/);
  assert.equal(packageAfter.documentElement.getAttribute("xmlns:opf"), OPF);
  assert.equal(packageAfter.documentElement.getAttribute("version"), "3.0");
  const modified = Array.from(packageAfter.getElementsByTagNameNS(OPF, "meta"))
    .filter((element) => element.getAttribute("property") === "dcterms:modified");
  assert.equal(modified.length, 1);
  assert.match(modified[0].textContent ?? "", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.notEqual(modified[0].textContent, "2024-01-01T00:00:00Z");
  assert.equal(packageAfter.getElementsByTagNameNS(DC, "date")[0].textContent, "2000-02-29");

  const result = verifyEpubCoverMutation(source.book, source.packageDocument, packageAfter, plan, {
    beforeInterior: parseSafeEpubXml(await source.reader.read("OPS/Text/cover.xhtml")),
    afterInterior: pageAfter,
  });
  assert.deepEqual(result, { valid: true, reasons: [] });

  const changedPage = pageAfter.cloneNode(true) as Document;
  changedPage.getElementsByTagNameNS(XHTML, "title")[0]!.textContent = "Changed outside plan";
  assert.equal(verifyEpubCoverMutation(source.book, source.packageDocument, packageAfter, plan, {
    beforeInterior: parseSafeEpubXml(await source.reader.read("OPS/Text/cover.xhtml")),
    afterInterior: changedPage,
  }).valid, false);

  const changedPackage = packageAfter.cloneNode(true) as Document;
  changedPackage.getElementsByTagNameNS(DC, "title")[0]!.textContent = "Changed outside plan";
  assert.equal(verifyEpubCoverMutation(source.book, source.packageDocument, changedPackage, plan, {
    beforeInterior: parseSafeEpubXml(await source.reader.read("OPS/Text/cover.xhtml")),
    afterInterior: pageAfter,
  }).valid, false);
});

test("EPUB 2 addition updates only its legacy cover marker and not modified dates", async () => {
  const source = await openFixture({ version: "2.0", coverMarker: false, includeNav: false });
  assert.equal(source.discovery.library.status, "none");
  assert.equal(source.discovery.interior.status, "simple");
  const plan = await planEpubCoverMutation(source.reader, source.book, source.packageDocument, source.discovery, replacement, { interior: "library-only" });
  assert.equal(plan.operation, "add");
  assert.equal(plan.expected.modified, undefined);
  const output = parseSafeEpubXml(plan.packageBytes);
  const metadata = output.getElementsByTagNameNS(OPF, "metadata")[0]!;
  const meta = Array.from(metadata.getElementsByTagNameNS(OPF, "meta"));
  assert.equal(meta.find((element) => element.getAttribute("name") === "cover")?.getAttribute("content"), plan.expected.coverId);
  assert.equal(meta.some((element) => element.getAttribute("property") === "dcterms:modified"), false);
  assert.equal(output.getElementsByTagNameNS(DC, "date")[0].textContent, "2000-02-29");
  assert.equal(plan.summary.interior, "unchanged");
  assert.equal(plan.writes.some(({ kind }) => kind === "interior-cover-page"), false);
  assert.equal(verifyEpubCoverMutation(source.book, source.packageDocument, output, plan).valid, true);
});

test("complex SVG pages require explicit library-only editing", async () => {
  const source = await openFixture({
    coverMarker: true,
    interior: '<div epub:type="cover"><img src="../Images/old.png" alt="Cover"/><svg xmlns="' + SVG + '"><image href="../Images/old.png"/></svg></div>',
  });
  assert.equal(source.discovery.interior.status, "complex");
  await assert.rejects(
    planEpubCoverMutation(source.reader, source.book, source.packageDocument, source.discovery, replacement, { interior: "update-simple" }),
    /embedded-cover-only|only the embedded cover|library-only/i,
  );
  const plan = await planEpubCoverMutation(source.reader, source.book, source.packageDocument, source.discovery, replacement, { interior: "library-only" });
  assert.equal(plan.summary.interior, "unchanged");
  assert.equal(plan.writes.some(({ kind }) => kind === "interior-cover-page"), false);
});

test("fixed-layout EPUBs are unsupported, including targeted spine overrides", async () => {
  for (const layout of ["fixed", "mixed-per-spine", "spine-property"] as const) {
    const source = await openFixture({ layout, includeNav: false });
    assert.equal(source.discovery.supported, false);
    assert.ok(source.discovery.reasons.some((reason) => /fixed-layout/i.test(reason)));
    const detachedDiscovery: EpubCoverDiscovery = { ...source.discovery, supported: true, reasons: [] };
    await assert.rejects(
      planEpubCoverMutation(source.reader, source.book, source.packageDocument, detachedDiscovery, replacement, { interior: "library-only" }),
      /fixed-layout/i,
    );
  }
});

test("an unresolved explicit cover landmark requires library-only confirmation", async () => {
  const source = await openFixture({ coverMarker: true, interior: null, coverLandmark: "https://example.invalid/cover.xhtml" });
  assert.equal(source.discovery.supported, true);
  assert.equal(source.discovery.interior.status, "complex");
  await assert.rejects(
    planEpubCoverMutation(source.reader, source.book, source.packageDocument, source.discovery, replacement, { interior: "update-simple" }),
    /embedded-cover-only|library-only/i,
  );
});

test("a spine-listed navigation document does not become another cover page", async () => {
  const { discovery } = await openFixture({ includeNavInSpine: true });
  assert.equal(discovery.interior.status, "simple");
  assert.equal(discovery.interior.path, "OPS/Text/cover.xhtml");
});

test("keeps the ambiguity protection when two pages are identified as covers", async () => {
  const { discovery } = await openFixture({ ambiguousCoverPage: true });
  assert.equal(discovery.interior.status, "ambiguous");
  assert.match(discovery.interior.reason ?? "", /more than one interior cover page/);
});

import JSZip from "jszip";

const COVER_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAFAAAAB4CAYAAABl7nX2AAABDElEQVR4nO3WLRUCURRGUVrgsUTA0ARHG4LQgCwILLQYOvD7zswWx9+1zXdX681+0uut/n1APYAAAaYDCBBgOoAAAaYD+G3A7e646AACBJgOIECA6QACBJgOIMDBAe+Xw6TXAwgQYDqAAP8M6I3xBwIcOYAAAaYDCBBgOoAAAaYDCBBgOoAAAab7OuD19kgHECDAdAABAkwHECDAdAABAkwHECDAdAABAkwHECDAdAABAkwHECDAdAABLhxw7gEECDAdQIAA0wEcHfB0vg4VQIAAAf4ScO4BBAgw3eJG5NMjAxAgwKEaDnDuAQQIMB1AgADTAQQIMN3bgAIIcOQAAgSYDiBAgOkAAgSY7gmf9hrkDnIiowAAAABJRU5ErkJggg=="),
  (character) => character.charCodeAt(0),
);

async function generateFixture(
  entries: readonly [path: string, contents: string | Uint8Array, options?: JSZip.JSZipFileOptions][],
): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  for (const [path, contents, options] of entries) zip.file(path, contents, options);
  return zip.generateAsync({
    type: "uint8array",
    mimeType: "application/epub+zip",
    compression: "DEFLATE",
  });
}

export function createEpub3InspectorFixture(): Promise<Uint8Array> {
  return generateFixture([
    ["META-INF/container.xml", `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles><rootfile full-path="OPS/Book Files/package.opf" media-type="application/oebps-package+xml"/></rootfiles>
      </container>`],
    ["OPS/Book Files/package.opf", `<?xml version="1.0" encoding="UTF-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="id">fixture:epub3</dc:identifier>
          <dc:title>Inspector EPUB 3 Fixture</dc:title>
          <dc:creator>Alex Example</dc:creator>
          <dc:language>en</dc:language>
          <dc:description>A local EPUB 3 fixture for defensive UI verification.</dc:description>
          <dc:source>https://example.invalid/private-book</dc:source>
        </metadata>
        <manifest>
          <item id="cover" href="../Images/cover.png" media-type="image/png" properties="cover-image"/>
          <item id="nav" href="../Navigation/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="chapter1" href="../Text/chapter-one.xhtml" media-type="application/xhtml+xml"/>
          <item id="chapter2" href="../Text/chapter-two.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="chapter1"/><itemref idref="chapter2"/></spine>
      </package>`],
    ["OPS/Navigation/nav.xhtml", `<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="../Text/chapter-one.xhtml">First Chapter</a></li></ol></nav></body>
      </html>`],
    ["OPS/Text/chapter-one.xhtml", `<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>First Chapter</title><link rel="stylesheet" href="https://example.invalid/fixture.css"/></head>
        <body><h1>First Chapter</h1><p>Morning light crossed the quiet library.</p>
          <p>Readers opened their books beside the window.</p>
          <a href="https://example.invalid/source">Source reference</a>
          <img alt="Decorative remote image" src="https://example.invalid/image.png" style="display:none"/>
        </body>
      </html>`],
    ["OPS/Text/chapter-two.xhtml", `<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>Second Chapter</title></head><body><h1>Second Chapter</h1><p>Evening brought gentle rain to town.</p></body>
      </html>`],
    ["OPS/Images/cover.png", COVER_PNG, { binary: true }],
  ]);
}

export function createEpub2InspectorFixture(): Promise<Uint8Array> {
  return generateFixture([
    ["META-INF/container.xml", `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles><rootfile full-path="Books/Volume 1/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
      </container>`],
    ["Books/Volume 1/content.opf", `<?xml version="1.0" encoding="UTF-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
          <dc:identifier id="uid">fixture:epub2</dc:identifier><dc:title>Inspector EPUB 2 Fixture</dc:title>
          <dc:creator>Jordan Example</dc:creator><dc:language>en</dc:language>
          <dc:subject>Offline reading</dc:subject><meta name="cover" content="cover-image"/>
        </metadata>
        <manifest>
          <item id="cover-image" href="../Images/cover.png" media-type="image/png"/>
          <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
          <item id="chapter" href="../Text/story.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine toc="ncx"><itemref idref="chapter"/></spine>
      </package>`],
    ["Books/Volume 1/toc.ncx", `<?xml version="1.0"?>
      <ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
        <docTitle><text>Inspector EPUB 2 Fixture</text></docTitle>
        <navMap><navPoint id="c1" playOrder="1"><navLabel><text>One</text></navLabel><content src="../Text/story.xhtml"/></navPoint></navMap>
      </ncx>`],
    ["Books/Text/story.xhtml", `<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title></head>
        <body><h1>One</h1><p>Careful readers enjoy a clear and simple story.</p>
          <p>They can estimate reading time and save the result.</p>
        </body>
      </html>`],
    ["Books/Images/cover.png", COVER_PNG, { binary: true }],
  ]);
}

export async function createMissingChapterInspectorFixture(): Promise<Uint8Array> {
  const archive = await JSZip.loadAsync(await createEpub3InspectorFixture());
  archive.remove("OPS/Text/chapter-two.xhtml");
  archive.file("mimetype", "application/epub+zip", { compression: "STORE" });
  return archive.generateAsync({
    type: "uint8array",
    mimeType: "application/epub+zip",
    compression: "DEFLATE",
  });
}

export function createInvalidEpubInspectorFixture(): Uint8Array {
  return new TextEncoder().encode("This local fixture is not an EPUB archive.");
}

import JSZip from "jszip";
import saveAs from "file-saver";
import { bookLanguage, escapeXml, normalizeLanguageTag, type BookMetadata, type Chapter } from "@/lib/chapter";
import { sanitizeContent } from "@/lib/content/sanitize";
import { inspectSafeRasterHeader } from "@/lib/epubContent";
import { binderExportFilename } from "./filename";
import { generateCustomCSS, type ExportOptions } from "./options";
import { createChapterLinkResolvers } from "./chapterLinks";

function removeInvalidXmlCharacters(value: string): string {
  return Array.from(value).filter((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d ||
      (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
      (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
      (codePoint >= 0x10000 && codePoint <= 0x10ffff);
  }).join("");
}

function cleanXmlText(value: string): string {
  return escapeXml(removeInvalidXmlCharacters(value));
}

const XHTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

function replaceImageWithText(image: Element, text: string): void {
  const replacement = image.ownerDocument.createElementNS(XHTML_NAMESPACE, "span");
  const id = image.getAttribute("id");
  if (id) replacement.setAttribute("id", id);
  replacement.textContent = text;
  image.replaceWith(replacement);
}

function normalizeChapterLinks(body: Element, sourceUrl?: string): void {
  for (const anchor of Array.from(body.getElementsByTagNameNS(XHTML_NAMESPACE, "a"))) {
    const href = anchor.getAttribute("href")?.trim();
    if (!href) continue;
    if (href.startsWith("#")) continue;
    if (/^chapter_\d+\.xhtml(?:#|$)/i.test(href)) continue;
    try {
      const target = new URL(href, sourceUrl);
      if (["http:", "https:", "mailto:", "tel:"].includes(target.protocol)) {
        anchor.setAttribute("href", /^[a-z][a-z0-9+.-]*:/i.test(href) ? href : target.href);
        continue;
      }
    } catch {
      // Relative links need a known source URL; the original ID or file is not in the archive.
    }
    if (anchor.hasAttribute("id")) {
      anchor.removeAttribute("href");
      continue;
    }
    anchor.replaceWith(...Array.from(anchor.childNodes));
  }
}

function sanitizeXhtmlContent(
  content: string,
  sourceUrl?: string,
  fragmentPrefix?: string,
  resolveChapterLink?: (target: URL) => string | undefined,
): string {
  const safeContent = sanitizeContent(content, sourceUrl, { fragmentPrefix, resolveChapterLink });
  if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") return safeContent;

  try {
    const document = new DOMParser().parseFromString(
      `<html xmlns="http://www.w3.org/1999/xhtml"><body>${safeContent}</body></html>`,
      "application/xml",
    );
    if (document.getElementsByTagName("parsererror").length > 0) throw new Error("Invalid XHTML fragment");
    const body = document.getElementsByTagNameNS(XHTML_NAMESPACE, "body")[0];
    if (!body) throw new Error("Missing XHTML body");
    normalizeChapterLinks(body, sourceUrl);
    const images = body.getElementsByTagNameNS(XHTML_NAMESPACE, "img");
    for (const image of Array.from(images)) {
      const imageUrl = image.getAttribute("src")?.trim() ?? "";
      const altText = image.getAttribute("alt")?.trim() || "Image unavailable";
      if (!imageUrl) {
        replaceImageWithText(image, altText);
        continue;
      }
      if (/^data:/i.test(imageUrl)) {
        image.setAttribute("src", imageUrl);
        continue;
      }
      if (!/^https?:/i.test(imageUrl)) {
        replaceImageWithText(image, altText);
        continue;
      }
      if (image.closest("a")) {
        replaceImageWithText(image, altText);
        continue;
      }
      const link = document.createElementNS(XHTML_NAMESPACE, "a");
      link.setAttribute("href", imageUrl);
      const id = image.getAttribute("id");
      if (id) link.setAttribute("id", id);
      link.textContent = image.getAttribute("alt")?.trim() || "Open external image";
      image.replaceWith(link);
    }
    const serializer = new XMLSerializer();
    return Array.from(body.childNodes).map((node) => serializer.serializeToString(node)).join("") || "<p>&#160;</p>";
  } catch {
    const plainText = cleanXmlText(content.trim());
    return plainText ? `<p>${plainText.replace(/\r?\n/g, "<br />")}</p>` : "<p>&#160;</p>";
  }
}

function getCoverMediaType(cover: ArrayBuffer): "image/jpeg" | "image/png" {
  const format = inspectSafeRasterHeader(new Uint8Array(cover)).format;
  if (format === "image/jpeg" || format === "image/png") return format;
  throw new Error("Only validated JPEG and PNG covers can be exported.");
}

function getBookTitle(title: string): string {
  return removeInvalidXmlCharacters(title).trim() ? title : "My FanFic Binder";
}

function getChapterTitle(chapter: Chapter, index: number): string {
  return removeInvalidXmlCharacters(chapter.title).trim() ? chapter.title : `Chapter ${index + 1}`;
}

export async function createEpubBlob(
  chapters: Chapter[],
  metadata: BookMetadata,
  options?: ExportOptions,
) {
  try {
    const zip = new JSZip();
    const date = new Date().toISOString().split(".")[0] + "Z";
    const uuid = crypto.randomUUID();
    const bookTitle = getBookTitle(metadata.title);
    const creatorMetadata = (metadata.authors ?? [metadata.author])
      .filter((author) => removeInvalidXmlCharacters(author).trim())
      .map((author) => `<dc:creator>${cleanXmlText(author)}</dc:creator>`)
      .join("\n    ");
    const language = bookLanguage(chapters, metadata.language);
    const cssContent = generateCustomCSS(options || {});
    const chaptersWithCleanXml = chapters.map((chapter) => ({
      ...chapter,
      content: removeInvalidXmlCharacters(chapter.content),
    }));
    const resolveChapterLinks = createChapterLinkResolvers(chaptersWithCleanXml, (chapterIndex, fragmentId) =>
      `chapter_${chapterIndex + 1}.xhtml${fragmentId ? `#${fragmentId}` : ""}`,
    );
    const coverMediaType = metadata.cover
      ? getCoverMediaType(metadata.cover)
      : undefined;

    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });

    zip.folder("META-INF")?.file(
      "container.xml",
      '<?xml version="1.0"?>' +
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
        "  <rootfiles>" +
        '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>' +
        "  </rootfiles>" +
        "</container>",
    );

    const oebps = zip.folder("OEBPS");
    if (!oebps) throw new Error("Failed to create OEBPS folder");

    let coverFilename = "";
    if (metadata.cover) {
      coverFilename = coverMediaType === "image/png" ? "cover.png" : "cover.jpg";
      oebps.file(coverFilename, metadata.cover);
    }

    chapters.forEach((chapter, index) => {
      const filename = `chapter_${index + 1}.xhtml`;
      const cleanChapter = chaptersWithCleanXml[index];
      const safeContent = sanitizeXhtmlContent(
        cleanChapter.content,
        cleanChapter.sourceUrl,
        `chapter-${index + 1}-`,
        resolveChapterLinks[index],
      );
      const safeTitle = cleanXmlText(getChapterTitle(chapter, index));
      const chapterLanguage = normalizeLanguageTag(chapter.language) ?? language;

      const htmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${chapterLanguage}" xml:lang="${chapterLanguage}">
<head>
  <title>${safeTitle}</title>
  <meta charset="UTF-8" />
  <style>
    ${cssContent}
  </style>
</head>
<body>
  <h1>${safeTitle}</h1>
  ${safeContent}
</body>
</html>`;
      oebps.file(filename, htmlContent);
    });

    const navEntries = chapters
      .map((chapter, i) => `<li><a href="chapter_${i + 1}.xhtml">${cleanXmlText(getChapterTitle(chapter, i))}</a></li>`)
      .join("\n      ");
    const navContent = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${language}" xml:lang="${language}">
<head>
  <title>Contents - ${cleanXmlText(bookTitle)}</title>
  <meta charset="UTF-8" />
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
      ${navEntries}
    </ol>
  </nav>
</body>
</html>`;
    oebps.file("nav.xhtml", navContent);

    const manifestItems = chapters
      .map(
        (_, i) =>
          `<item id="chap${i + 1}" href="chapter_${i + 1}.xhtml" media-type="application/xhtml+xml"/>`,
      )
      .join("\n    ");

    const spineItems = chapters
      .map((_, i) => `<itemref idref="chap${i + 1}"/>`)
      .join("\n    ");

    const coverManifest = coverFilename
      ? `<item id="cover-image" href="${coverFilename}" media-type="${coverMediaType}" properties="cover-image"/>`
      : "";

    const opfContent = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${cleanXmlText(bookTitle)}</dc:title>
    ${creatorMetadata}
    <dc:language>${language}</dc:language>
    <dc:identifier id="BookId">urn:uuid:${uuid}</dc:identifier>
    <meta property="dcterms:modified">${date}</meta>
  </metadata>
  <manifest>
    ${coverManifest}
    ${manifestItems}
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  </manifest>
  <spine toc="ncx">
    ${spineItems}
  </spine>
</package>`;

    oebps.file("content.opf", opfContent);

    const navPoints = chapters
      .map(
        (chapter, i) => `
    <navPoint id="navPoint-${i + 1}" playOrder="${i + 1}">
      <navLabel><text>${cleanXmlText(getChapterTitle(chapter, i))}</text></navLabel>
      <content src="chapter_${i + 1}.xhtml"/>
    </navPoint>`,
      )
      .join("");

    const ncxContent = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:${uuid}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${cleanXmlText(bookTitle)}</text></docTitle>
  <navMap>
    ${navPoints}
  </navMap>
</ncx>`;

    oebps.file("toc.ncx", ncxContent);

    return await zip.generateAsync({ type: "blob", mimeType: "application/epub+zip" });
  } catch (error) {
    console.error("Error generating EPUB:", error);
    throw new Error("Failed to generate EPUB");
  }
}

export async function generateEpub(
  chapters: Chapter[],
  metadata: BookMetadata,
  options?: ExportOptions,
): Promise<boolean> {
  const blob = await createEpubBlob(chapters, metadata, options);
  try {
    saveAs(blob, binderExportFilename(metadata.title, ".epub"));
  } catch (error) {
    console.error("Error generating EPUB:", error);
    throw new Error("Failed to generate EPUB");
  }
  return true;
}

export type { ExportOptions };

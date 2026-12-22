import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import JSZip from "jszip";
import { runReadingCalculatorTests } from "./readingCalculator.test";
import { runReadingCalculatorAnalyticsTests } from "./readingCalculatorAnalytics.test";
import { calculateReading, formatDuration, formatNumber } from "../client/src/lib/readingCalculator";
import { runFanfictionRecapTests } from "./fanfictionRecap.test";
import { runRecapCardTests } from "./recapCard.test";
import { runRecapAnalyticsTests } from "./recapAnalytics.test";
import { runRecommendationTests } from "./recommendation.test";
import { runRecommendationCardTests } from "./recommendationCard.test";
import { runEpubSummaryTests } from "./epubSummary.test";
import { runEpubSessionTests } from "./epubSession.test";
import { runEpubContentTests } from "./epubContent.test";
import { runEpubPackageTests } from "./epubPackage.test";
import { runEpubMetadataValidationTests } from "./epubMetadata.test";
import { COVER_TEMPLATES } from "../client/src/lib/coverStudioTemplates";

import { countChapterWords, countChapterWordsAsync, countTextWordsAsync, countWords, escapeXml, plainTextToChapterContent } from "../client/src/lib/chapter";
import { createEpubBlob } from "../client/src/lib/exporters/epub";
import { createReaderModeHTML } from "../client/src/lib/exporters/readerHtml";
import { CONVERTER_HANDOFF_MAX_AGE_MS, CONVERTER_HANDOFF_STORAGE_KEY, CONVERTER_PATH, consumeConverterHandoff, isValidConverterUrl, storeConverterHandoff } from "../client/src/lib/converterHandoff";
import {
  appendUniqueChapter,
  BINDER_DEFAULTS,
  clearBinderSnapshot,
  collectSourceUrls,
  deserializeBinder,
  getRemainingChapters,
  isPersistenceAvailable,
  loadBinderSnapshot,
  saveBinderSnapshot,
  serializeBinder,
} from "../client/src/lib/persistence/binderStore";
import { isSafeContentUrl, sanitizeContent } from "../client/src/lib/content/sanitize";
import { validateFetchUrl } from "../client/src/lib/fetch/chapterFetch";
import {
  fetchAo3WorkManifest,
  importAo3WorkChapters,
  isRetryableImportError,
} from "../client/src/lib/importer/workImporter";
import { insertAo3Chapter } from "../client/src/lib/importer/ao3Queue";
import {
  detectAo3AccessGate,
  extractAo3ChapterSections,
  findAo3NextChapter,
  isAo3WorkUrl,
  normalizeAo3ChapterUrl,
  normalizeAo3WorkUrl,
  parseAo3ChapterResponse,
  parseAo3Chapter,
  parseAo3Manifest,
  parseAo3Metadata,
  parseAo3WorkId,
} from "../client/src/lib/sources/ao3";
import { getAdapterForUrl, supportsWholeWork } from "../client/src/lib/sources/index";
import {
  createPinnedAgents,
  isBlockedAddress,
  isCrossSiteRequest,
  isReadableContentType,
  resolveAllowedTarget,
} from "../shared/proxy-fetch";
import { createHandler } from "../functions/proxy.js";
import { ProxyFetchError } from "../client/src/lib/fetch/proxyContract";
import { getCanonicalPageUrl, getCanonicalPath } from "../client/src/lib/publicUrls";
import { applyNotFoundSeo, applySeoRoute } from "../client/src/hooks/useSEO";
import { tools, featuredAdditionalTools } from "../client/src/lib/tools";
import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildRobotsTxt,
  getSeoJsonLd,
  getCanonicalUrl,
  getRelatedGuideRoutes,
  publicGuideRouteList,
  seoRoutes,
} from "../client/src/lib/seo";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { JSDOM: ParserJSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (markup: string) => { window: { DOMParser: typeof DOMParser } };
};
const parserDom = new ParserJSDOM("");
Object.defineProperty(globalThis, "DOMParser", {
  value: parserDom.window.DOMParser,
  configurable: true,
  writable: true,
});

async function testChapterHelpers() {
  assert.equal(countWords("  one two\nthree  "), 3);
  assert.equal(countWords(""), 0);
  const html = "<div>First <em>bold</em> &amp; bright story.</div><div>Second&nbsp;block</div>" +
    "<script>hidden script words</script><p hidden>hidden attribute words</p>" +
    "<p>café 東京 😀</p><p>last<span style=\"display: none\"> invisible</span> word" +
    "<span aria-hidden=\"true\"> marked</span></p>";
  assert.equal(countChapterWords(html), 13);
  assert.equal(
    countChapterWords('<p>Visible <span style="opacity: 0.5">text remains</span><span style="opacity: 0">hidden text</span></p>'),
    3,
  );
  assert.equal(await countTextWordsAsync("Manual text with café and punctuation."), 6);
  assert.equal(await countChapterWordsAsync("<p>Latin café and 日本語.</p>", "en"), 4);
  assert.equal(await countChapterWordsAsync("<p>これは日本語です。次の文です</p>", "ja"), 8);
  assert.equal(await countTextWordsAsync("这是一个没有空格的中文句子。", "zh"), 8);
  assert.equal(await countTextWordsAsync("x".repeat(10_000), "en"), 1);
  const segmenterDescriptor = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
  if (segmenterDescriptor) {
    Object.defineProperty(Intl, "Segmenter", { configurable: true, value: undefined });
    try {
      assert.equal(await countTextWordsAsync("日本語です。", "ja"), 5);
    } finally {
      Object.defineProperty(Intl, "Segmenter", segmenterDescriptor);
    }
  }
  let yielded = false;
  setTimeout(() => { yielded = true; }, 0);
  assert.equal(await countTextWordsAsync("word ".repeat(20_000), "en"), 20_000);
  assert.equal(yielded, true, "long chapter counts should yield between bounded text slices");
  assert.equal(escapeXml(`<tag attr="x">&'`), "&lt;tag attr=&quot;x&quot;&gt;&amp;&apos;");
  assert.equal(
    plainTextToChapterContent("First paragraph\n\n<script>alert(1)</script>"),
    "<p>First paragraph</p><p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
  );
}

function testChapterHtmlCountFallback() {
  const parser = globalThis.DOMParser;
  Object.defineProperty(globalThis, "DOMParser", { value: undefined, configurable: true });
  try {
    assert.equal(countChapterWords("<p>Alpha&nbsp;beta &amp; &#x03C0;</p><script>hidden words</script><div>last</div>"), 5);
  } finally {
    Object.defineProperty(globalThis, "DOMParser", { value: parser, configurable: true, writable: true });
  }
}

function testSanitizerFallback() {
  const sanitized = sanitizeContent(`<p onclick="bad()">Safe</p><script>alert(1)</script>`);

  assert.match(sanitized, /Safe/);
  assert.doesNotMatch(sanitized, /<script/i);
  assert.match(sanitized, /&lt;script&gt;/i);
  assert.equal(isSafeContentUrl("java\tscript:alert(1)", "a", "href"), false);
  assert.equal(isSafeContentUrl("javascript&#58;alert(1)", "a", "href"), false);
  assert.equal(isSafeContentUrl("https://example.com/chapter", "a", "href"), true);
  assert.equal(isSafeContentUrl("data:image/svg+xml,<svg onload=alert(1)>", "img", "src"), false);
  assert.equal(isSafeContentUrl("data:image/png;base64,AAAA", "img", "src"), true);
}

async function testProxySecurityBoundaries() {
  for (const address of [
    "127.0.0.1", "10.0.0.1", "169.254.169.254", "100.100.100.200", "::1", "::ffff:127.0.0.1", "fe90::1",
  ]) {
    assert.equal(isBlockedAddress(address), true, `${address} must be blocked`);
  }
  assert.equal(isBlockedAddress("8.8.8.8"), false);
  assert.equal(isBlockedAddress("2606:4700:4700::1111"), false);

  const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const target = await resolveAllowedTarget("https://example.com/story", publicLookup);
  assert.equal(target.address, "93.184.216.34");
  await assert.rejects(
    resolveAllowedTarget("https://example.com/story", async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]),
    /private network/i,
  );
  await assert.rejects(resolveAllowedTarget("http://127.0.0.1/"), /private network/i);
  await assert.rejects(resolveAllowedTarget("https://user:pass@example.com/"), /credentials/i);
  await assert.rejects(resolveAllowedTarget("https://example.com:8443/", publicLookup), /standard/i);

  const lookup = createPinnedAgents(target).httpsAgent.options.lookup as Function;
  await new Promise<void>((resolve, reject) => {
    lookup("example.com", {}, (error: Error | null, address: string, family: number) => {
      if (error) return reject(error);
      try {
        assert.equal(address, "93.184.216.34");
        assert.equal(family, 4);
        resolve();
      } catch (assertionError) {
        reject(assertionError);
      }
    });
  });

  assert.equal(isReadableContentType("text/html; charset=utf-8"), true);
  assert.equal(isReadableContentType("text/plain"), true);
  assert.equal(isReadableContentType("text/css"), false);
  assert.equal(isReadableContentType("application/javascript"), false);
  assert.equal(isCrossSiteRequest({ origin: "https://evil.example" }, new URL("https://fanficbinder.com/api/proxy")), true);

  const handler = createHandler(async () => "<script>alert(document.origin)</script>");
  const success = await handler(new Request("https://fanficbinder.com/api/proxy?url=https://example.com"));
  assert.equal(success.status, 200);
  assert.equal(success.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(success.headers.get("x-content-type-options"), "nosniff");
  assert.equal(success.headers.get("access-control-allow-origin"), null);
  assert.match(await success.text(), /<script>/);

  const crossSite = await handler(new Request("https://fanficbinder.com/api/proxy?url=https://example.com", {
    headers: { Origin: "https://evil.example" },
  }));
  assert.equal(crossSite.status, 403);
  const post = await handler(new Request("https://fanficbinder.com/api/proxy", { method: "POST" }));
  assert.equal(post.status, 405);
}

function testFetchUrlValidation() {
  assert.equal(validateFetchUrl("https://example.com/path").hostname, "example.com");
  assert.throws(() => validateFetchUrl("ftp://example.com"), /Only HTTP and HTTPS/);
  assert.throws(() => validateFetchUrl("not a url"), /valid URL/);
}

function readFixture(relativePath: string): string {
  return fs.readFileSync(path.join(repoRoot, "tests", "fixtures", relativePath), "utf8");
}

function testAo3UrlRecognition() {
  assert.equal(isAo3WorkUrl("https://archiveofourown.org/works/12345"), true);
  assert.equal(isAo3WorkUrl("https://archiveofourown.org/works/12345?view_full_work=true"), true);
  assert.equal(isAo3WorkUrl("https://archiveofourown.org/works/12345/chapters/67890"), true);
  assert.equal(isAo3WorkUrl("http://archiveofourown.org/works/12345/chapters/67890#main"), true);
  assert.equal(isAo3WorkUrl("https://archiveofourown.org/users/someone"), false);
  assert.equal(isAo3WorkUrl("https://archiveofourown.org/tags/SomeTag"), false);
  assert.equal(isAo3WorkUrl("https://example.com/works/12345"), false);
  assert.equal(isAo3WorkUrl("https://archiveofourown.evil.com/works/12345"), false);
  assert.equal(isAo3WorkUrl("not a url"), false);
  assert.equal(parseAo3WorkId("https://archiveofourown.org/works/12345/chapters/67890"), "12345");
  assert.equal(parseAo3WorkId("https://example.com/nope"), null);
}

function testAo3Normalization() {
  assert.equal(
    normalizeAo3WorkUrl("https://archiveofourown.org/works/12345/chapters/67890"),
    "https://archiveofourown.org/works/12345",
  );
  assert.equal(
    normalizeAo3WorkUrl("https://archiveofourown.org/works/12345?view_full_work=true#main"),
    "https://archiveofourown.org/works/12345",
  );
  assert.equal(
    normalizeAo3WorkUrl("https://archiveofourown.org/works/12345"),
    "https://archiveofourown.org/works/12345",
  );
  assert.throws(() => normalizeAo3WorkUrl("https://example.com/works/123"), /AO3 work URL/);
  assert.throws(() => normalizeAo3WorkUrl("https://archiveofourown.org/users/foo"), /AO3 work URL/);
}

function testAo3Metadata() {
  const meta = parseAo3Metadata(readFixture("ao3/work.html"));
  assert.equal(meta?.title, "The Starlit Binder");
  assert.equal(meta?.author, "TestAuthor");
  assert.equal(parseAo3Metadata(readFixture("ao3/malformed.html")), null);
  assert.equal(parseAo3Metadata(""), null);
}

function testAo3Manifest() {
  const manifest = parseAo3Manifest(readFixture("ao3/work.html"), "https://archiveofourown.org/works/12345");
  assert.ok(manifest);
  assert.equal(manifest.metadata.title, "The Starlit Binder");
  assert.equal(manifest.metadata.author, "TestAuthor");
  assert.equal(manifest.metadata.workId, "12345");
  assert.equal(manifest.chapters.length, 3);
  assert.deepEqual(
    manifest.chapters.map((c) => c.url),
    [
      "https://archiveofourown.org/works/12345/chapters/11111",
      "https://archiveofourown.org/works/12345/chapters/22222",
      "https://archiveofourown.org/works/12345/chapters/33333",
    ],
  );
  assert.deepEqual(
    manifest.chapters.map((c) => c.title),
    ["Chapter One: Beginnings", "Chapter Two: Middles", "Chapter Three: Endings"],
  );
  assert.deepEqual(
    manifest.chapters.map((c) => c.order),
    [1, 2, 3],
  );
  // The work header is authoritative even when story text contains another chapter URL.
  assert.equal(new Set(manifest.chapters.map((c) => c.id)).size, 3);
  assert.equal(parseAo3Manifest(readFixture("ao3/malformed.html"), "https://archiveofourown.org/works/12345"), null);
}

async function testAo3WorkHeaderDiscovery() {
  const work = "https://archiveofourown.org/works/12345";
  const first = work + "/chapters/11111";
  const redirected = readFixture("ao3/work.html");
  const expected = ["11111", "22222", "33333"];
  const parsedChapter = new DOMParser().parseFromString(redirected, "text/html");
  assert.equal(findAo3NextChapter(parsedChapter, first), work + "/chapters/22222");
  parsedChapter.querySelector("ul.work.navigation > li.next")?.remove();
  assert.equal(findAo3NextChapter(parsedChapter, first), null, "A story-body Next chapter link is never navigation");
  assert.equal(findAo3NextChapter(new DOMParser().parseFromString(redirected, "text/html"), first.replace("/12345/", "/999/")), null);

  for (const input of [work, work + "/chapters/22222"]) {
    const manifest = await fetchAo3WorkManifest(input, async (url) => {
      assert.equal(url, work);
      return { content: redirected, effectiveUrl: first };
    });
    assert.deepEqual(manifest.chapters.map(({ id }) => id), expected);
    assert.match(extractAo3ChapterSections(redirected, "12345")[0].content, /FIRST ENDING AFTER THE DIV/);
  }
  const selectorOnlyDocument = new DOMParser().parseFromString(redirected, "text/html");
  selectorOnlyDocument.querySelectorAll("#chapters .userstuff").forEach((element) => element.remove());
  const selectorOnly = selectorOnlyDocument.documentElement.outerHTML;
  assert.equal(parseAo3Manifest(selectorOnly, first), null);
  await assert.rejects(
    fetchAo3WorkManifest(work, async () => ({ content: selectorOnly, effectiveUrl: first })),
    /chapter list could not be verified/,
  );

  const body = (id: string, index: number) => `<div class="chapter" id="chapter-${index}">
    <div class="chapter preface group"><h3 class="title"><a href="${work}/chapters/${id}">Chapter ${index}</a>: Title ${index}</h3></div>
    <div class="userstuff module"><h3 class="landmark heading" id="work">Chapter Text</h3>
      <div><p>Body ${index}</p></div><p>Distinctive ending ${id}</p></div></div>`;
  const full = redirected.replace(/<ul class="work navigation actions">[\s\S]*?<\/ul>\s*<div class="wrapper">/,
    `<ul class="work navigation actions"><li class="chapter bychapter"><a href="${first}">By chapter</a></li></ul><div class="wrapper">`)
    .replace(/(<div id="chapters">)[\s\S]*?(<\/div>\s*<\/div>\s*<\/div>\s*<\/div>\s*<\/body>)/,
      (_match, start, end) => start + expected.map((id, index) => body(id, index + 1)).join("") + end);
  const effectiveUrl = work + "?view_full_work=true";
  const complete = await fetchAo3WorkManifest(work, async () => ({ content: full, effectiveUrl }));
  assert.deepEqual(complete.chapters.map(({ id, title }) => [id, title]), expected.map((id, index) => [id, `Chapter ${index + 1}: Title ${index + 1}`]));
  const imported = await importAo3WorkChapters(complete, async () => ({ content: full, effectiveUrl }), { delayMs: 0 });
  assert.deepEqual(imported.imported.map(({ chapterId }) => chapterId), expected);
  for (const chapter of imported.imported) {
    assert.match(chapter.content, new RegExp("Distinctive ending " + chapter.chapterId));
    assert.doesNotMatch(chapter.content, /Chapter Text/);
  }

  const queuedChapters = imported.imported.reduce((chapters, chapter) => insertAo3Chapter(chapters, {
    id: chapter.chapterId,
    title: chapter.title,
    content: chapter.content,
    wordCount: 2,
    sourceUrl: chapter.sourceUrl,
    ao3Source: { workId: "12345", chapterId: chapter.chapterId },
  }, complete), [] as Array<{
    id: string;
    title: string;
    content: string;
    wordCount: number;
    sourceUrl: string;
    ao3Source: { workId: string; chapterId: string };
  }>);
  assert.deepEqual(queuedChapters.map(({ ao3Source }) => ao3Source.chapterId), expected);
  const readerHtml = createReaderModeHTML(queuedChapters, { title: "Nested fixture", author: "Writer One" });
  const readerText = new DOMParser().parseFromString(readerHtml, "text/html").body.textContent ?? "";
  assert.match(readerText, /Body 2/);
  assert.match(readerText, /Distinctive ending 33333/);
  assert.doesNotMatch(readerText, /SUMMARY MUST NOT BE IMPORTED/);
  const epub = await createEpubBlob(queuedChapters, { title: "Nested fixture", author: "Writer One" });
  const epubArchive = await JSZip.loadAsync(await epub.arrayBuffer());
  const exportedChapter = await epubArchive.file("OEBPS/chapter_2.xhtml")?.async("string");
  assert.match(exportedChapter ?? "", /Body 2/);
  assert.doesNotMatch(exportedChapter ?? "", /SUMMARY MUST NOT BE IMPORTED/);

  for (const [content, responseUrl] of [
    [full.replace(body("22222", 2), ""), effectiveUrl],
    [full.replace(body("33333", 3), body("11111", 3)), effectiveUrl],
    [redirected.replace('value="22222"', 'value="invalid"'), first],
    [redirected.replace(/<select id="selected_id"[\s\S]*?<\/select>/, ""), first],
    [redirected.replace('value="22222"', 'value="11111"'), first],
    [redirected.replace('href="/works/12345/chapters/22222#workskin"', 'href="/works/999/chapters/22222"'), first],
    [redirected.replace(/<ul class="work navigation actions">[\s\S]*?<\/ul>\s*<div class="wrapper">/, '<div class="wrapper">'),
      first],
  ]) {
    await assert.rejects(fetchAo3WorkManifest(work, async () => ({ content, effectiveUrl: responseUrl })),
      /chapter list could not be verified/);
  }
}

function testAo3ChapterExtraction() {
  const chapter = parseAo3Chapter(readFixture("ao3/chapter1.html"));
  assert.ok(chapter);
  assert.equal(chapter.title, "Chapter One: Beginnings");
  assert.match(chapter.content, /First light over the archive/);
  assert.match(chapter.content, /Second paragraph/);

  const single = parseAo3Chapter(readFixture("ao3/single-chapter.html"));
  assert.ok(single);
  assert.equal(single.title, "Only Chapter");
  const validatedSingle = parseAo3ChapterResponse(
    readFixture("ao3/single-chapter.html"),
    "https://archiveofourown.org/works/777/chapters/99999",
    "https://archiveofourown.org/works/777/chapters/99999",
  );
  assert.equal(validatedSingle.chapterId, "99999");
  assert.match(validatedSingle.section.content, /complete single-chapter story/);
  const aliased = parseAo3ChapterResponse(
    readFixture("ao3/single-chapter.html"), "https://archiveofourown.org/chapters/99999",
    "https://archiveofourown.org/works/777/chapters/99999",
  );
  assert.equal(aliased.chapterId, "99999");
  assert.match(aliased.section.content, /complete single-chapter story/);
  assert.throws(() => parseAo3ChapterResponse(
    readFixture("ao3/single-chapter.html"),
    "https://archiveofourown.org/chapters/99998",
    "https://archiveofourown.org/works/777/chapters/99999",
  ), /different chapter/);

  assert.equal(parseAo3Chapter(readFixture("ao3/malformed.html")), null);
  assert.equal(parseAo3Chapter('<div class="userstuff">FOOTER TEXT IS NOT A CHAPTER</div>'), null);
  assert.equal(parseAo3Chapter(""), null);
  assert.equal(detectAo3AccessGate(readFixture("ao3/gated-login.html")), "login-required");
  assert.equal(detectAo3AccessGate(readFixture("ao3/adult-consent.html")), "adult-consent");
  assert.equal(detectAo3AccessGate(readFixture("ao3/not-found.html")), "not-found");
  assert.equal(detectAo3AccessGate(readFixture("ao3/adult-confirm-link-only.html")), null);
  const otherInterstitial = readFixture("ao3/other-interstitial.html");
  assert.equal(detectAo3AccessGate(otherInterstitial), null);
  assert.equal(parseAo3Chapter(otherInterstitial, "12345"), null);
  assert.throws(
    () => parseAo3ChapterResponse(otherInterstitial,
      "https://archiveofourown.org/works/12345/chapters/11111",
      "https://archiveofourown.org/works/12345/chapters/11111"),
    /verifiable chapter body.*Manual Entry/,
  );
  const quotedGateCopy = readFixture("ao3/story-quotes-gate-copy.html");
  assert.equal(detectAo3AccessGate(quotedGateCopy), null);
  assert.match(parseAo3Chapter(quotedGateCopy, "12345")?.content ?? "", /only available to registered users/);
  assert.throws(
    () => parseAo3ChapterResponse(readFixture("ao3/adult-consent.html"),
      "https://archiveofourown.org/works/12345/chapters/11111",
      "https://archiveofourown.org/works/12345/chapters/11111"),
    /adult-content warning.*Manual Entry/,
  );
  assert.throws(
    () => parseAo3ChapterResponse(readFixture("ao3/adult-confirm-link-only.html"),
      "https://archiveofourown.org/works/12345/chapters/11111",
      "https://archiveofourown.org/works/12345/chapters/11111"),
    /verifiable chapter body.*Manual Entry/,
  );
  assert.equal(detectAo3AccessGate(readFixture("ao3/chapter1.html")), null);
  const hiddenOnly = '<div id="workskin"><div id="chapters"><div class="chapter" id="chapter-1">' +
    '<div class="userstuff"><p style="display:none">Hidden words only.</p></div></div></div></div>';
  assert.equal(parseAo3Chapter(hiddenOnly, "12345"), null);
  const hiddenWrapper = '<div id="workskin"><div id="chapters"><div class="chapter" id="chapter-1">' +
    '<div class="userstuff" style="visibility:hidden"><p>Hidden wrapper prose.</p>' +
    '<p style="visibility:visible">Visible descendant prose.</p></div></div></div></div>';
  const visibleDescendant = parseAo3Chapter(hiddenWrapper, "12345");
  assert.match(visibleDescendant?.content ?? "", /Visible descendant prose/);
  assert.doesNotMatch(visibleDescendant?.content ?? "", /Hidden wrapper prose/);
  const visibleDescendantExport = createReaderModeHTML([{
    id: "visible-descendant",
    title: "Visible descendant",
    content: visibleDescendant?.content ?? "",
    wordCount: 3,
  }], { title: "AO3 chapter", author: "Test Author" });
  const visibleDescendantText = new DOMParser().parseFromString(visibleDescendantExport, "text/html").body.textContent ?? "";
  assert.match(visibleDescendantText, /Visible descendant prose/);
  assert.doesNotMatch(visibleDescendantText, /Hidden wrapper prose/);
  const nonProseOnly = '<div id="workskin"><div id="chapters"><div class="chapter" id="chapter-1">' +
    '<div class="userstuff"><script>not story text</script><style>.hidden { display: none }</style></div></div></div></div>';
  assert.equal(parseAo3Chapter(nonProseOnly, "12345"), null);
  const imageOnly = '<div id="workskin"><div id="chapters"><div class="chapter" id="chapter-1">' +
    '<div class="userstuff"><img src="https://archiveofourown.org/images/story.png" alt="Story illustration"></div></div></div></div>';
  assert.match(parseAo3Chapter(imageOnly, "12345")?.content ?? "", /story\.png/);
}

async function testAo3StructuredExtraction() {
  const html = readFixture("ao3/full-work-nested.html");
  const sections = extractAo3ChapterSections(html);
  assert.deepEqual(sections.map((section) => section.chapterId), ["22222", "33333", "11111"]);
  assert.equal(sections[0].title, "Second in source order");
  assert.match(sections[0].content, /NESTED SECOND PARAGRAPH/);
  assert.match(sections[0].content, /SECOND CHAPTER AFTER INNER DIV/);
  assert.doesNotMatch(sections.map((section) => section.content).join(" "), /SUMMARY MUST NOT BE IMPORTED/);

  const metadata = parseAo3Metadata(html);
  assert.deepEqual(metadata?.authors, ["Writer One", "Writer Two"]);
  assert.equal(metadata?.author, "Writer One");
  assert.equal(metadata?.language, "ja");
  assert.equal(parseAo3Metadata(readFixture("ao3/work.html"))?.language, null);

  const ordinalChapter = '<div id="chapters"><div class="chapter" id="chapter-1">' +
    '<div class="chapter preface"><h3 class="title"><a href="/works/12345/chapters/111">Chapter One</a></h3></div>' +
    '<div class="userstuff"><p>Ordinal wrapper content.</p></div></div></div>';
  assert.equal(extractAo3ChapterSections(ordinalChapter, "12345")[0].chapterId, "111");
  const wrongWorkChapter = ordinalChapter.replace("/works/12345/chapters/111", "/works/999/chapters/111");
  assert.equal(extractAo3ChapterSections(wrongWorkChapter, "12345").length, 0);
  const wrongHostChapter = ordinalChapter.replace("/works/12345/chapters/111", "https://example.test/works/12345/chapters/111");
  assert.equal(extractAo3ChapterSections(wrongHostChapter, "12345").length, 0);
  const reorderedWrapperIdentity = ordinalChapter
    .replace('id="chapter-1"', 'id="chapter-222"')
    .replace("/chapters/111", "/chapters/333");
  assert.equal(extractAo3ChapterSections(reorderedWrapperIdentity, "12345")[0].chapterId, "333");

  const foreignLinks = '<div id="workskin"><ol class="chapter index group">' +
    '<li><a href="https://archiveofourown.org/works/999/chapters/123">Other work</a></li>' +
    '</ol><div class="notes"><a href="/works/12345/chapters/456">Unrelated link</a></div></div>';
  assert.equal(parseAo3Manifest(foreignLinks, "https://archiveofourown.org/works/12345"), null);
  assert.equal(
    normalizeAo3ChapterUrl("https://archiveofourown.org/works/999/chapters/123", "12345"),
    "https://archiveofourown.org/works/999/chapters/123",
  );
  const storyIndex = '<div id="workskin"><div id="chapters"><div class="chapter" id="chapter-1">' +
    '<div class="userstuff"><ol class="chapter index"><li><a href="/works/12345/chapters/456">Story text link</a></li>' +
    '</ol></div></div></div></div>';
  assert.equal(parseAo3Manifest(storyIndex, "https://archiveofourown.org/works/12345"), null);
  assert.equal(
    normalizeAo3WorkUrl("https://archiveofourown.org/works/12345"),
    "https://archiveofourown.org/works/12345",
  );

  const manifest = {
    metadata: { title: "Nested Fixture Work", author: "Writer One", authors: metadata?.authors, language: "ja", workId: "12345", sourceUrl: "https://archiveofourown.org/works/12345" },
    chapters: [
      { id: "11111", url: "https://archiveofourown.org/works/12345/chapters/11111", title: "Manifest first", order: 1 },
      { id: "22222", url: "https://archiveofourown.org/works/12345/chapters/22222", title: "Manifest second", order: 2 },
      { id: "33333", url: "https://archiveofourown.org/works/12345/chapters/33333", title: "Manifest third", order: 3 },
    ],
  };
  const imported = await importAo3WorkChapters(manifest, async (url) => ({
    content: html,
    effectiveUrl: url + "?resolved=1",
  }));
  assert.deepEqual(imported.imported.map((chapter) => chapter.chapterId), ["11111", "22222", "33333"]);
  assert.match(imported.imported[0].content, /FIRST DISTINCTIVE CHAPTER/);
  assert.match(imported.imported[1].content, /NESTED SECOND PARAGRAPH/);
  assert.match(imported.imported[2].content, /THIRD DISTINCTIVE CHAPTER/);
  assert.equal(imported.imported[0].sourceUrl, manifest.chapters[0].url + "?resolved=1");
  assert.equal(imported.imported[0].language, "ja");

  const mismatch = await importAo3WorkChapters(
    { ...manifest, chapters: [manifest.chapters[0]] },
    async () => readFixture("ao3/chapter2.html"),
  );
  assert.equal(mismatch.imported.length, 0);
  assert.match(mismatch.failed[0].error, /verifiable match/);

  const partial = await importAo3WorkChapters(
    { ...manifest, chapters: [manifest.chapters[1]] },
    async (url) => ({ content: readFixture("ao3/chapter2.html"), effectiveUrl: url }),
  );
  assert.equal(partial.imported.length, 1);
  assert.equal(partial.imported[0].chapterId, "22222");
  assert.match(partial.imported[0].content, /Middle chapter body text/);

  const workWithoutChapterTitle = '<div id="workskin"><div class="preface"><h2 class="title heading">Known Work Name</h2></div>' +
    '<div id="chapters"><div class="chapter" id="chapter-456"><div class="userstuff"><p>Only story text.</p></div></div></div></div>';
  const singleWork = await fetchAo3WorkManifest("https://archiveofourown.org/works/456", async () => workWithoutChapterTitle);
  assert.equal(singleWork.chapters[0].title, "Known Work Name");
  assert.equal(singleWork.chapters[0].id, "work-456");
  const fallbackImport = await importAo3WorkChapters(singleWork, async () => ({
    content: workWithoutChapterTitle,
    effectiveUrl: "https://archiveofourown.org/works/456",
  }), { delayMs: 0 });
  assert.deepEqual(fallbackImport.imported.map(({ chapterId }) => chapterId), ["work-456"]);
  assert.match(fallbackImport.imported[0].content, /Only story text/);
  const ambiguousMultiWork = await importAo3WorkChapters({
    ...singleWork,
    chapters: [
      { id: "4561", url: "https://archiveofourown.org/works/456/chapters/4561", title: "Chapter one", order: 1 },
      { id: "4562", url: "https://archiveofourown.org/works/456/chapters/4562", title: "Chapter two", order: 2 },
    ],
  }, async () => ({ content: workWithoutChapterTitle, effectiveUrl: "https://archiveofourown.org/works/456" }), {
    delayMs: 0,
  });
  assert.equal(ambiguousMultiWork.imported.length, 0);
  assert.equal(ambiguousMultiWork.failed.length, 2);
  assert.ok(ambiguousMultiWork.failed.every(({ error }) => /verifiable match/.test(error)));
  assert.throws(
    () => parseAo3ChapterResponse(
      workWithoutChapterTitle,
      "https://archiveofourown.org/works/456/chapters/456",
      "https://archiveofourown.org/works/456",
    ),
    /one verifiable chapter body/,
  );

  for (const [fixture, expected] of [
    ["ao3/gated-login.html", /login|restricted|Manual Entry/i],
    ["ao3/adult-consent.html", /adult-content warning.*Manual Entry/i],
    ["ao3/not-found.html", /not found/i],
  ] as const) {
    await assert.rejects(
      fetchAo3WorkManifest("https://archiveofourown.org/works/12345", async () => readFixture(fixture)),
      expected,
    );
  }
  let gateAdded = false;
  const gatedImport = await importAo3WorkChapters({
    metadata: { title: "Restricted", author: "Unknown Author", workId: "999", sourceUrl: "https://archiveofourown.org/works/999" },
    chapters: [{ id: "99999", url: "https://archiveofourown.org/works/999/chapters/99999", title: "Restricted chapter", order: 1 }],
  }, async (url) => ({ content: readFixture("ao3/gated-login.html"), effectiveUrl: url }), {
    delayMs: 0,
    onChapter: () => { gateAdded = true; },
  });
  assert.equal(gatedImport.imported.length, 0);
  assert.equal(gateAdded, false);
  assert.match(gatedImport.failed[0].error, /Manual Entry/);

  await assert.rejects(
    fetchAo3WorkManifest("https://archiveofourown.org/works/12345", async () => ({
      content: html,
      effectiveUrl: "https://example.test/works/12345",
    })),
    /does not match the requested work/,
  );
  const redirectedChapter = await importAo3WorkChapters(
    { ...manifest, chapters: [manifest.chapters[0]] },
    async (url) => ({ content: html, effectiveUrl: "https://archiveofourown.org/works/999/chapters/11111" }),
  );
  assert.equal(redirectedChapter.imported.length, 0);
  assert.match(redirectedChapter.failed[0].error, /does not match the requested work/);
  const staleSingleChapter = await importAo3WorkChapters(
    { ...manifest, chapters: [manifest.chapters[0]] },
    async () => ({
      content: readFixture("ao3/chapter1.html"),
      effectiveUrl: "https://archiveofourown.org/works/12345/chapters/22222",
    }),
    { delayMs: 0 },
  );
  assert.equal(staleSingleChapter.imported.length, 0);
  assert.match(staleSingleChapter.failed[0].error, /different chapter than the saved manifest/);
}

function testAdapterRouting() {
  assert.equal(getAdapterForUrl("https://archiveofourown.org/works/12345").id, "ao3");
  assert.equal(getAdapterForUrl("https://archiveofourown.org/works/12345/chapters/1").id, "ao3");
  assert.equal(getAdapterForUrl("https://example.com/story/1").id, "generic");
  assert.equal(getAdapterForUrl("https://www.royalroad.com/fiction/1/x/chapter/2").id, "generic");
  assert.equal(supportsWholeWork("https://archiveofourown.org/works/12345"), true);
  assert.equal(supportsWholeWork("https://example.com/story/1"), false);
  assert.equal(isRetryableImportError(new ProxyFetchError("Too many requests", 429, "upstream_rate_limit", 0)), true);
  assert.equal(isRetryableImportError(new ProxyFetchError("Unavailable", 503, "transient", null)), true);
  assert.equal(isRetryableImportError(new Error("HTTP 429")), false);
  assert.equal(isRetryableImportError(new Error("Work not found")), false);
}

async function testAo3Importer() {
  const workHtml = readFixture("ao3/work.html");
  const pages: Record<string, string> = {
    "https://archiveofourown.org/works/12345": workHtml,
    "https://archiveofourown.org/works/12345/chapters/11111": readFixture("ao3/chapter1.html"),
    "https://archiveofourown.org/works/12345/chapters/22222": readFixture("ao3/chapter2.html"),
    "https://archiveofourown.org/works/12345/chapters/33333": readFixture("ao3/chapter3.html"),
  };
  const fetchHtml = async (url: string) => {
    const page = pages[url];
    if (!page) throw new Error(`HTTP 404 for ${url}`);
    return page;
  };

  const manifest = await fetchAo3WorkManifest("https://archiveofourown.org/works/12345/chapters/22222", fetchHtml);
  assert.equal(manifest.chapters.length, 3);
  assert.equal(manifest.metadata.title, "The Starlit Binder");

  // Full import, sequential and in order.
  const order: string[] = [];
  const trackingFetch = async (url: string) => {
    order.push(url);
    return fetchHtml(url);
  };
  const outcome = await importAo3WorkChapters(manifest, trackingFetch, { delayMs: 0 });
  assert.equal(outcome.cancelled, false);
  assert.equal(outcome.failed.length, 0);
  assert.equal(outcome.imported.length, 3);
  assert.deepEqual(order, manifest.chapters.map((c) => c.url));
  assert.equal(outcome.imported[0].title, "Chapter One: Beginnings");

  // Resume: already-imported URLs are skipped, never duplicated.
  const resume = await importAo3WorkChapters(manifest, trackingFetch, {
    delayMs: 0,
    existingUrls: new Set(outcome.imported.map((c) => c.sourceUrl)),
  });
  assert.equal(resume.imported.length, 0);
  assert.equal(resume.failed.length, 0);
  const skipped = await importAo3WorkChapters(manifest, trackingFetch, {
    delayMs: 0,
    skippedChapterIds: new Set(["11111", "22222", "33333"]),
  });
  assert.equal(skipped.imported.length, 0);
  assert.equal(skipped.failed.length, 0);

  // Retry: a transient 429 on chapter 2 succeeds on the second attempt,
  // and chapters 1 + 3 are preserved.
  let chapter2Attempts = 0;
  const flakyFetch = async (url: string) => {
    if (url.endsWith("/chapters/22222")) {
      chapter2Attempts++;
      if (chapter2Attempts === 1) {
        throw new ProxyFetchError("Too many requests", 429, "upstream_rate_limit", 0);
      }
    }
    return fetchHtml(url);
  };
  const retried = await importAo3WorkChapters(manifest, flakyFetch, { delayMs: 0 });
  assert.equal(chapter2Attempts, 2);
  assert.equal(retried.imported.length, 3);
  assert.equal(retried.failed.length, 0);

  // Permanent failure preserves the chapters that did succeed.
  const failingFetch = async (url: string) => {
    if (url.endsWith("/chapters/22222")) throw new Error("HTTP 500 Server Error");
    return fetchHtml(url);
  };
  const partial = await importAo3WorkChapters(manifest, failingFetch, { delayMs: 0 });
  assert.equal(partial.imported.length, 2);
  assert.equal(partial.failed.length, 1);
  assert.equal(partial.failed[0].url, "https://archiveofourown.org/works/12345/chapters/22222");

  const retryManifest = { ...manifest, chapters: [manifest.chapters[1]] };
  const retryAfterAt = String(Date.now() + 120_000);
  let retryDeadline: { chapterId: string; at: string } | undefined;
  let throttledAttempts = 0;
  const paused = await importAo3WorkChapters(retryManifest, async () => {
    throttledAttempts++;
    throw new ProxyFetchError("Slow down", 429, "upstream_rate_limit", 120_000, retryAfterAt);
  }, {
    delayMs: 0,
    onRetryDeadline: (chapterId, at) => { retryDeadline = { chapterId, at }; },
  });
  assert.equal(paused.paused, true);
  assert.equal(paused.retryAfter?.at, retryAfterAt);
  assert.deepEqual(retryDeadline, { chapterId: "22222", at: retryAfterAt });
  assert.equal(throttledAttempts, 1);

  const hugeRetryAt = "9".repeat(131);
  const hugePause = await importAo3WorkChapters(retryManifest, async () => {
    throw new ProxyFetchError("Long wait", 429, "upstream_rate_limit", Number.POSITIVE_INFINITY, hugeRetryAt);
  }, { delayMs: 0 });
  assert.equal(hugePause.paused, true);
  assert.equal(hugePause.retryAfter?.at, hugeRetryAt);
  let hugeWaitRequests = 0;
  const hugeWaitHeld = await importAo3WorkChapters(retryManifest, async () => {
    hugeWaitRequests++;
    return readFixture("ao3/chapter2.html");
  }, { delayMs: 0, retryAfter: hugePause.retryAfter });
  assert.equal(hugeWaitHeld.paused, true);
  assert.equal(hugeWaitRequests, 0);

  let prematureAttempts = 0;
  const stillPaused = await importAo3WorkChapters(retryManifest, async () => {
    prematureAttempts++;
    return readFixture("ao3/chapter2.html");
  }, { retryAfter: paused.retryAfter, delayMs: 0 });
  assert.equal(stillPaused.paused, true);
  assert.equal(prematureAttempts, 0);

  const resumedAfterDeadline = await importAo3WorkChapters(retryManifest, async (url) => ({
    content: readFixture("ao3/chapter2.html"),
    effectiveUrl: url,
  }), {
    retryAfter: { chapterId: "22222", at: "1" },
    delayMs: 0,
  });
  assert.equal(resumedAfterDeadline.paused, false);
  assert.equal(resumedAfterDeadline.imported[0].chapterId, "22222");

  const cumulativeManifest = { ...manifest, chapters: manifest.chapters.slice(0, 2) };
  let firstChapterAttempts = 0;
  let secondChapterAttempts = 0;
  const cumulativePause = await importAo3WorkChapters(cumulativeManifest, async (url) => {
    if (url.endsWith("/chapters/11111")) {
      firstChapterAttempts++;
      if (firstChapterAttempts === 1) {
        const at = String(Date.now() + 50);
        throw new ProxyFetchError("Brief wait", 429, "upstream_rate_limit", 50, at);
      }
      return readFixture("ao3/chapter1.html");
    }
    secondChapterAttempts++;
    throw new ProxyFetchError("Longer wait", 429, "upstream_rate_limit", 9_975, String(Date.now() + 9_975));
  }, { delayMs: 0 });
  assert.equal(firstChapterAttempts, 2);
  assert.equal(secondChapterAttempts, 1);
  assert.equal(cumulativePause.imported.length, 1);
  assert.equal(cumulativePause.paused, true);

  // Cancellation keeps already-imported chapters and stops further fetches.
  const controller = new AbortController();
  let fetchCount = 0;
  const cancellableFetch = async (url: string) => {
    fetchCount++;
    controller.abort();
    return fetchHtml(url);
  };
  const cancelled = await importAo3WorkChapters(manifest, cancellableFetch, {
    delayMs: 0,
    signal: controller.signal,
  });
  assert.equal(cancelled.cancelled, true);
  assert.ok(fetchCount <= 1);

  // Restricted works surface an actionable error without network guessing.
  await assert.rejects(
    fetchAo3WorkManifest("https://archiveofourown.org/works/999", async () => readFixture("ao3/gated-login.html")),
    /login|restricted|publicly accessible/i,
  );
  await assert.rejects(
    fetchAo3WorkManifest("https://archiveofourown.org/works/999", async () => readFixture("ao3/malformed.html")),
    /No chapter list/i,
  );
}

function readRouteHtml(routePath: string): string {
  const filePath = routePath === "/" ? "dist/public/index.html" : `dist/public${routePath}/index.html`;
  return fs.readFileSync(path.join(repoRoot, filePath), "utf8");
}

function countMatches(value: string, pattern: RegExp): number {
  return value.match(pattern)?.length ?? 0;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countHeadings(html: string, level: number): number {
  return html.match(new RegExp(`<h${level}[\\s>]`, "g"))?.length ?? 0;
}

function testHomeHeadingSemantics() {
  const homeHtml = readRouteHtml("/");
  const h1Matches = Array.from(homeHtml.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g));

  // Exactly one primary H1 on the homepage.
  assert.equal(h1Matches.length, 1);
  assert.match(
    h1Matches[0][1].replace(/<[^>]*>/g, "").trim(),
    /Convert Fanfiction (&amp;|&) Web Fiction to EPUB/,
  );

  // The header brand must not consume the H1.
  assert.doesNotMatch(homeHtml, /<h1[^>]*>[\s\S]*?FanFic[\s\S]*?Binder[\s\S]*?<\/h1>/);

  // Hero copy covers the conversion workflow and local generation.
  assert.match(homeHtml, /Paste a story or chapter URL/);
  assert.match(homeHtml, /Kindle, Kobo, Apple Books/);
  assert.match(homeHtml, /generated locally on your device/);

  // Capability indicators stay near the URL entry.
  assert.match(homeHtml, /AO3 whole-work import/);
  assert.match(homeHtml, /Manual entry when a source blocks fetching/);
  assert.match(homeHtml, /No account required/);

  // Guide pages keep their own single H1 after the header change.
  const guideHtml = readRouteHtml(seoRoutes.ao3ToEpub.path);
  assert.equal(countHeadings(guideHtml, 1), 1);
  assert.match(guideHtml, /<h1[^>]*>[\s\S]*?AO3 to EPUB Workflow[\s\S]*?<\/h1>/);
}

function testConverterHandoff() {
  const workUrl = "https://archiveofourown.org/works/12345/chapters/67890";
  const trickyUrl = "https://example.com/a?b=c&d=e#frag";
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => { values.delete(key); },
  };

  assert.equal(CONVERTER_PATH, "/");
  assert.equal(storeConverterHandoff(workUrl, storage, 1_000), true);
  assert.deepEqual(JSON.parse(values.get(CONVERTER_HANDOFF_STORAGE_KEY) ?? "null"), {
    url: workUrl,
    createdAt: 1_000,
  });
  assert.equal(consumeConverterHandoff(storage, 2_000), workUrl);
  assert.equal(values.has(CONVERTER_HANDOFF_STORAGE_KEY), false, "A handoff is removed on consumption");
  assert.equal(consumeConverterHandoff(storage, 2_001), null, "A handoff can be consumed only once");

  assert.equal(storeConverterHandoff(trickyUrl, storage, 10_000), true);
  assert.equal(consumeConverterHandoff(storage, 10_001), new URL(trickyUrl).toString());
  assert.equal(isValidConverterUrl(workUrl), true);
  assert.equal(isValidConverterUrl("https://reader:private-secret@example.com/story"), false);

  values.set(CONVERTER_HANDOFF_STORAGE_KEY, JSON.stringify({ url: workUrl, createdAt: 1_000 }));
  assert.equal(consumeConverterHandoff(storage, 1_000 + CONVERTER_HANDOFF_MAX_AGE_MS), null, "Expired handoffs are rejected and cleared");
  assert.equal(values.has(CONVERTER_HANDOFF_STORAGE_KEY), false);
  values.set(CONVERTER_HANDOFF_STORAGE_KEY, JSON.stringify({ url: workUrl, createdAt: 20_000 }));
  assert.equal(consumeConverterHandoff(storage, 19_999), null, "Future-dated handoffs are rejected");
  values.set(CONVERTER_HANDOFF_STORAGE_KEY, "not-json");
  assert.equal(consumeConverterHandoff(storage, 20_000), null, "Malformed handoffs are rejected");

  const unavailableStorage = {
    getItem: () => { throw new Error("Storage unavailable"); },
    setItem: () => { throw new Error("Storage unavailable"); },
    removeItem: () => { throw new Error("Storage unavailable"); },
  };
  assert.equal(storeConverterHandoff(workUrl, unavailableStorage), false);
  assert.equal(consumeConverterHandoff(unavailableStorage), null);

  assert.throws(() => storeConverterHandoff("ftp://example.com/x", storage), /http/);
  assert.throws(() => storeConverterHandoff("not a url", storage), /http/);
  assert.throws(() => storeConverterHandoff("", storage), /http/);
  assert.throws(() => storeConverterHandoff("https://reader:private-secret@example.com/story", storage), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /http/);
    assert.doesNotMatch(error.message, /reader|private-secret/);
    return true;
  });
  values.set(CONVERTER_HANDOFF_STORAGE_KEY, JSON.stringify({
    url: "https://reader:private-secret@example.com/story",
    createdAt: 30_000,
  }));
  assert.equal(consumeConverterHandoff(storage, 30_001), null, "Stored credential URLs are rejected on read");
  assert.equal(values.has(CONVERTER_HANDOFF_STORAGE_KEY), false, "Rejected stored values are removed");
}

function testGuideConverterCtas() {
  const converterPaths = [
    seoRoutes.ao3ToEpub.path,
    seoRoutes.fanfictionToEpub.path,
    seoRoutes.webFictionToEpub.path,
    seoRoutes.webSerialToEpub.path,
    seoRoutes.readFanfictionOffline.path,
    seoRoutes.saveWebFictionForEreader.path,
    seoRoutes.sendEpubToKindle.path,
    seoRoutes.epubToEreader.path,
  ];

  for (const routePath of converterPaths) {
    const html = readRouteHtml(routePath);
    assert.equal(countHeadings(html, 1), 1, `expected a single H1 on ${routePath}`);
    assert.match(html, /data-url-entry-cta="true"/);
    assert.match(html, /Continue in the Binder/);
  }

  const ao3Html = readRouteHtml(seoRoutes.ao3ToEpub.path);
  assert.match(ao3Html, /preview the detected/i);
  assert.match(ao3Html, /import the whole work in reading order/i);
  assert.match(ao3Html, /Manual Entry/);
}

function testRelatedGuideRoutes() {
  // Hub case, no current page, still exposes every public guide.
  assert.deepEqual(
    getRelatedGuideRoutes().map((route) => route.path),
    publicGuideRouteList.map((route) => route.path),
  );

  const inbound = new Map<string, number>();
  for (const route of publicGuideRouteList) {
    const related = getRelatedGuideRoutes(route.path);
    assert.deepEqual(getRelatedGuideRoutes(route.path + "/"), related);
    assert.ok(related.length >= 4 && related.length <= 6, `expected 4 to 6 related guides for ${route.path}`);
    assert.ok(!related.some((item) => item.path === route.path), `related guides must exclude the current page ${route.path}`);
    assert.ok(
      related.every((item) => publicGuideRouteList.some((candidate) => candidate.path === item.path)),
      `related guides for ${route.path} must be public guide routes`,
    );

    for (const item of related) {
      inbound.set(item.path, (inbound.get(item.path) ?? 0) + 1);
    }

    // Built HTML: the Related guides nav itself must not self-link,
    // must link the hub, and must link every related route.
    const html = readRouteHtml(route.path);
    const navStart = html.indexOf('aria-label="Related guides"');
    assert.ok(navStart >= 0, `missing Related guides nav on ${route.path}`);
    const navEnd = html.indexOf("</nav>", navStart);
    assert.ok(navEnd > navStart, `missing Related guides nav close on ${route.path}`);
    const nav = html.slice(navStart, navEnd);
    assert.ok(!nav.includes(`href="${route.path}/"`), `Related guides self-link on ${route.path}`);
    assert.ok(nav.includes('href="/guides/"'), `Related guides hub link missing on ${route.path}`);
    for (const item of related) {
      assert.ok(nav.includes(`href="${item.path}/"`), `Related guides link missing for ${item.path} on ${route.path}`);
    }
  }

  // Priority guides must receive meaningful related-nav links.
  for (const priority of [
    seoRoutes.ao3ToEpub.path,
    seoRoutes.webSerialToEpub.path,
    seoRoutes.readFanfictionOffline.path,
    seoRoutes.sendEpubToKindle.path,
  ]) {
    assert.ok((inbound.get(priority) ?? 0) >= 3, `expected at least 3 related-nav links to ${priority}`);
  }

  // Unknown paths fall back to public guides, never to a self-link or an empty list.
  const fallback = getRelatedGuideRoutes("/guides/does-not-exist");
  assert.equal(fallback.length, 6);
  assert.ok(!fallback.some((item) => item.path === "/guides/does-not-exist"));
}

function testCorrectedGuideClaims() {
  const webSerialHtml = readRouteHtml(seoRoutes.webSerialToEpub.path);
  assert.match(webSerialHtml, /Automated sequence limit/);
  assert.match(webSerialHtml, /fetches up to 50 chapters/);
  assert.match(webSerialHtml, /Resume Chapter Sequence/);
  assert.doesNotMatch(webSerialHtml, /51 chapters/);
  assert.doesNotMatch(webSerialHtml, /There is no single chapter limit/);

  const royalRoadHtml = readRouteHtml(seoRoutes.royalRoadToEpub.path);
  assert.match(royalRoadHtml, /Royal Road chapters use Manual Entry/);
  assert.match(royalRoadHtml, /Add Custom Chapter/);
  assert.doesNotMatch(royalRoadHtml, /use sequence fetching|Paste the chapter URL/i);

  const ao3Html = readRouteHtml(seoRoutes.ao3ToEpub.path);
  assert.match(ao3Html, /chapter 2 goes between them/);
  assert.match(ao3Html, /Resume skips queued chapters and chapters you removed/);
  assert.match(ao3Html, /Existing entries keep their relative order/);
  assert.match(ao3Html, /A manual entry has no AO3 chapter identity/);
  assert.match(ao3Html, /choose Resume AO3 Import to continue/);
  assert.doesNotMatch(ao3Html, /start a new binder and import the whole work again/);

  const readOfflineHtml = readRouteHtml(seoRoutes.readFanfictionOffline.path);
  assert.match(readOfflineHtml, /Listening offline is different/);
  assert.match(readOfflineHtml, /offline voice/);
  assert.doesNotMatch(readOfflineHtml, /reading and listening from that file do not need a connection/);

  // AO3 title: short, natural, AO3 and EPUB each once, distinct from other titles.
  assert.equal(seoRoutes.ao3ToEpub.title, "How to Export AO3 to EPUB - FanFicBinder");
  assert.equal((seoRoutes.ao3ToEpub.title.match(/AO3/g) ?? []).length, 1);
  assert.equal((seoRoutes.ao3ToEpub.title.match(/EPUB/g) ?? []).length, 1);
  const titles = Object.values(seoRoutes).map((route) => route.title);
  assert.equal(new Set(titles).size, titles.length, "SEO titles must be distinct");
}

function testBinderSerialization() {
  const coverBytes = new TextEncoder().encode("fake-cover-bytes").buffer;
  const manifest = parseAo3Manifest(readFixture("ao3/work.html"), "https://archiveofourown.org/works/12345");
  assert.ok(manifest);

  const snapshot = serializeBinder({
    bookTitle: "Restored Binder",
    authorName: "Restored Author",
    font: "sans",
    spacing: "1.8",
    dropCaps: true,
    outputFormat: "reader",
    coverImage: coverBytes,
    coverMimeType: "image/png",
    chapters: [
      { id: "a", title: "One", content: "<p>One</p>", wordCount: 1, sourceUrl: manifest.chapters[0].url },
      { id: "b", title: "Two", content: "<p>Two</p>", wordCount: 1, sourceUrl: manifest.chapters[1].url },
    ],
    ao3Import: { workUrl: manifest.metadata.sourceUrl, manifest, status: "in-progress" },
  });

  assert.equal(snapshot.version, 1);

  // Plain-data fields survive a JSON round-trip; the cover ArrayBuffer is
  // restored alongside because JSON cannot carry binary data.
  const roundTripped = {
    ...JSON.parse(JSON.stringify(snapshot)),
    cover: { data: coverBytes, mimeType: "image/png" },
  };
  const { snapshot: restored, newerVersion } = deserializeBinder(roundTripped);
  assert.equal(newerVersion, false);
  assert.ok(restored);
  assert.equal(restored.bookTitle, "Restored Binder");
  assert.equal(restored.authorName, "Restored Author");
  assert.equal(restored.font, "sans");
  assert.equal(restored.outputFormat, "reader");
  assert.equal(restored.dropCaps, true);
  assert.equal(restored.chapters.length, 2);
  assert.equal(restored.chapters[0].sourceUrl, manifest.chapters[0].url);
  assert.equal(restored.cover?.mimeType, "image/png");
  assert.equal(restored.cover?.data.byteLength, coverBytes.byteLength);
  assert.equal(restored.ao3Import?.manifest.chapters.length, 3);
}

function testBinderMigration() {
  // Newer schema versions are reported, never silently adopted.
  const newer = deserializeBinder({ version: 999, chapters: [] });
  assert.equal(newer.snapshot, null);
  assert.equal(newer.newerVersion, true);

  // Garbage and non-objects restore to nothing without throwing.
  for (const garbage of [null, undefined, "", "garbage", 42, [], true]) {
    const result = deserializeBinder(garbage);
    assert.equal(result.snapshot, null);
    assert.equal(result.newerVersion, false);
  }

  // Incomplete state heals to safe defaults.
  const incomplete = deserializeBinder({ version: 1 });
  assert.equal(incomplete.newerVersion, false);
  assert.ok(incomplete.snapshot);
  assert.equal(incomplete.snapshot.bookTitle, BINDER_DEFAULTS.bookTitle);
  assert.equal(incomplete.snapshot.authorName, BINDER_DEFAULTS.authorName);
  assert.equal(incomplete.snapshot.outputFormat, "epub");
  assert.equal(incomplete.snapshot.chapters.length, 0);
  assert.equal(incomplete.snapshot.cover, null);
  assert.equal(incomplete.snapshot.ao3Import, null);

  // Invalid chapters are dropped; valid ones survive; bad enums fall back.
  const mixed = deserializeBinder({
    version: 1,
    outputFormat: "pdf",
    dropCaps: "yes",
    chapters: [
      { id: "ok", title: "Kept", content: "<p>x</p>", wordCount: 1 },
      { id: "bad-title", title: 42, content: "<p>x</p>" },
      { id: "bad-content", title: "Nope" },
      null,
    ],
  });
  assert.ok(mixed.snapshot);
  assert.equal(mixed.snapshot.outputFormat, "epub");
  assert.equal(mixed.snapshot.dropCaps, false);
  assert.equal(mixed.snapshot.chapters.length, 1);
  assert.equal(mixed.snapshot.chapters[0].title, "Kept");

  // Legacy state without a version marker is still honored leniently.
  const legacy = deserializeBinder({
    bookTitle: "Legacy",
    chapters: [{ id: "l", title: "Old", content: "<p>old</p>", wordCount: 1 }],
  });
  assert.ok(legacy.snapshot);
  assert.equal(legacy.snapshot.bookTitle, "Legacy");
  assert.equal(legacy.snapshot.chapters.length, 1);
}

function testBinderDedupe() {
  const first = appendUniqueChapter([], {
    title: "One",
    content: "<p>1</p>",
    wordCount: 1,
    sourceUrl: "https://archiveofourown.org/works/12345/chapters/11111",
  });
  assert.equal(first.added, true);

  const duplicate = appendUniqueChapter(first.chapters, {
    title: "One (again)",
    content: "<p>1</p>",
    wordCount: 1,
    sourceUrl: "https://archiveofourown.org/works/12345/chapters/11111",
  });
  assert.equal(duplicate.added, false);
  assert.equal(duplicate.chapters.length, 1);

  // Manual entries without a source URL always append.
  const manual = appendUniqueChapter(duplicate.chapters, { title: "Note", content: "<p>n</p>", wordCount: 1 });
  assert.equal(manual.added, true);
  assert.equal(manual.chapters.length, 2);

  assert.deepEqual(
    Array.from(collectSourceUrls(manual.chapters)),
    ["https://archiveofourown.org/works/12345/chapters/11111"],
  );
}

async function testInterruptedImportResume() {
  const manifest = parseAo3Manifest(readFixture("ao3/work.html"), "https://archiveofourown.org/works/12345");
  assert.ok(manifest);

  // Simulate a crash after 2 of 3 chapters: binder holds the completed ones.
  let chapters = appendUniqueChapter([], {
    title: manifest.chapters[0].title,
    content: "<p>c1</p>",
    wordCount: 1,
    sourceUrl: manifest.chapters[0].url,
  }).chapters;
  chapters = appendUniqueChapter(chapters, {
    title: manifest.chapters[1].title,
    content: "<p>c2</p>",
    wordCount: 1,
    sourceUrl: manifest.chapters[1].url,
  }).chapters;

  const persisted = serializeBinder({
    bookTitle: BINDER_DEFAULTS.bookTitle,
    authorName: BINDER_DEFAULTS.authorName,
    font: BINDER_DEFAULTS.font,
    spacing: BINDER_DEFAULTS.spacing,
    dropCaps: BINDER_DEFAULTS.dropCaps,
    outputFormat: BINDER_DEFAULTS.outputFormat,
    coverImage: null,
    coverMimeType: "image/jpeg",
    chapters,
    ao3Import: { workUrl: manifest.metadata.sourceUrl, manifest, status: "in-progress" },
  });
  const { snapshot } = deserializeBinder(persisted);
  assert.ok(snapshot?.ao3Import);

  // Resume fetches only the missing chapter, in manifest order, without dupes.
  const remaining = getRemainingChapters(snapshot.ao3Import.manifest, collectSourceUrls(snapshot.chapters));
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].url, manifest.chapters[2].url);

  // End-to-end through the importer with an injected fixture fetch: the two
  // completed chapters are skipped, the missing one arrives via onChapter.
  const pages: Record<string, string> = {
    "https://archiveofourown.org/works/12345/chapters/11111": readFixture("ao3/chapter1.html"),
    "https://archiveofourown.org/works/12345/chapters/22222": readFixture("ao3/chapter2.html"),
    "https://archiveofourown.org/works/12345/chapters/33333": readFixture("ao3/chapter3.html"),
  };
  const arrived: string[] = [];
  let live = [...snapshot.chapters];
  const outcome = await importAo3WorkChapters(snapshot.ao3Import.manifest, async (url) => {
    const page = pages[url];
    if (!page) throw new Error(`HTTP 404 for ${url}`);
    return page;
  }, {
    delayMs: 0,
    existingUrls: collectSourceUrls(snapshot.chapters),
    onChapter: (item) => {
      arrived.push(item.sourceUrl);
      live = appendUniqueChapter(live, { ...item, wordCount: 1 }).chapters;
    },
  });

  assert.equal(outcome.failed.length, 0);
  assert.deepEqual(arrived, [manifest.chapters[2].url]);
  assert.equal(live.length, 3);
  assert.deepEqual(getRemainingChapters(manifest, collectSourceUrls(live)), []);
}

async function testPersistenceUnavailableFallback() {
  // Node has no IndexedDB: the wrapper must report unavailability instead of
  // throwing, which is the contract Home's nonfatal fallback relies on.
  assert.equal(isPersistenceAvailable(), false);

  const draft = {
    bookTitle: "x",
    authorName: "y",
    font: "serif",
    spacing: "1.6",
    dropCaps: false as boolean,
    outputFormat: "epub" as const,
    coverImage: null,
    coverMimeType: "image/jpeg",
    chapters: [],
    ao3Import: null,
  };
  const saved = await saveBinderSnapshot(serializeBinder(draft));
  assert.equal(saved.ok, false);
  assert.match(saved.ok === false ? saved.reason : "", /unavailable/i);

  const loaded = await loadBinderSnapshot();
  assert.equal(loaded.ok, false);

  const cleared = await clearBinderSnapshot();
  assert.equal(cleared.ok, false);
}

function testAnalyticsUrlPrivacy(html: string) {
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, "Analytics initialization must exist");
  assert.ok(html.indexOf(script) < html.indexOf('src="https://www.googletagmanager.com/gtag/js'), "Clean legacy URLs before loading the Google tag");
  assert.ok(script.indexOf("history.replaceState") < script.indexOf("gtag('config'"), "Clean legacy URLs before configuring analytics");
  for (const route of Object.values(seoRoutes)) {
    assert.ok(script.includes(`'${route.path}'`), `Analytics allowlist omits ${route.path}`);
  }

  const storyUrl = "https://example.com/story?chapter=2#part";
  const credentialUrl = "https://reader:private-secret@example.com/story?chapter=2#private";
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => { values.delete(key); },
  };
  const scenarios: Array<{
    currentUrl: string;
    referrer: string;
    expectedPath: string | null;
    expectedHandoff: string | null;
    expectedPageLocation: string;
    expectedPageReferrer: string;
    priorHandoff: boolean;
  }> = [
    {
      currentUrl: `https://fanficbinder.com/?url=${encodeURIComponent(storyUrl)}&keep=public#fragment`,
      referrer: "https://example.org/guide?q=private#fragment",
      expectedPath: "/?keep=public#fragment",
      expectedHandoff: storyUrl,
      expectedPageLocation: "https://fanficbinder.com/",
      expectedPageReferrer: "https://example.org",
      priorHandoff: false,
    },
    {
      currentUrl: "https://fanficbinder.com/guides?q=private#fragment",
      referrer: `https://fanficbinder.com/?url=${encodeURIComponent(storyUrl)}`,
      expectedPath: null,
      expectedHandoff: null,
      expectedPageLocation: "https://fanficbinder.com/guides",
      expectedPageReferrer: "https://fanficbinder.com/",
      priorHandoff: false,
    },
    {
      currentUrl: "https://fanficbinder.com/?url=ftp%3A%2F%2Fexample.com%2Fx&keep=1#chapter",
      referrer: "",
      expectedPath: "/?keep=1#chapter",
      expectedHandoff: null,
      expectedPageLocation: "https://fanficbinder.com/",
      expectedPageReferrer: "",
      priorHandoff: true,
    },
    {
      currentUrl: `https://fanficbinder.com/?url=${encodeURIComponent(credentialUrl)}&keep=1#private`,
      referrer: "https://fanficbinder.com/private/other-secret?token=hidden",
      expectedPath: "/?keep=1#private",
      expectedHandoff: null,
      expectedPageLocation: "https://fanficbinder.com/",
      expectedPageReferrer: "https://fanficbinder.com",
      priorHandoff: true,
    },
    {
      currentUrl: "https://fanficbinder.com/profiles/private-id?email=hidden#private",
      referrer: "https://example.org/private/other-secret?token=hidden",
      expectedPath: null,
      expectedHandoff: null,
      expectedPageLocation: "https://fanficbinder.com",
      expectedPageReferrer: "https://example.org",
      priorHandoff: false,
    },
  ];

  for (const scenario of scenarios) {
    values.clear();
    if (scenario.priorHandoff) values.set(CONVERTER_HANDOFF_STORAGE_KEY, JSON.stringify({ url: storyUrl, createdAt: Date.now() }));
    let replacedUrl: string | null = null;
    const context = {
      location: new URL(scenario.currentUrl),
      history: {
        state: { existing: true },
        replaceState(_state: unknown, _title: string, nextUrl: string) {
          replacedUrl = nextUrl;
          context.location = new URL(nextUrl, context.location.origin);
        },
      },
      sessionStorage: storage,
      document: { referrer: scenario.referrer },
      URL,
      window: undefined as unknown,
      dataLayer: undefined as IArguments[] | undefined,
    };
    context.window = context;
    runInNewContext(script, context);

    assert.ok(context.dataLayer);
    const calls = Array.from(context.dataLayer, (args) => Array.from(args) as unknown[]);
    assert.deepEqual(calls.map((call) => call[0]), ["js", "config"], "Legacy cleanup must not add a duplicate analytics page view");
    assert.equal(calls[1][1], "G-JSR0ENQPEY");
    const config = calls[1][2] as Record<string, unknown>;
    assert.equal(config.page_location, scenario.expectedPageLocation);
    assert.equal(config.page_referrer, scenario.expectedPageReferrer);
    assert.doesNotMatch(JSON.stringify(calls), /example\.com\/story|chapter=2|private-secret|private-id|other-secret|email=hidden|token=hidden/, "Analytics queue must not contain private URLs or credentials");
    assert.equal(replacedUrl, scenario.expectedPath, "Legacy cleanup preserves unrelated query values and the fragment");

    if (scenario.expectedHandoff) {
      assert.equal(context.location.searchParams.has("url"), false, "The story URL is removed from the visible URL before analytics config");
      assert.equal(consumeConverterHandoff(storage), scenario.expectedHandoff, "A valid legacy link is preserved for the homepage");
    } else {
      assert.equal(values.has(CONVERTER_HANDOFF_STORAGE_KEY), false, "Invalid legacy values clear any older handoff and are not stored");
    }
  }

  const unavailableStorage = {
    getItem: () => null,
    setItem: () => { throw new Error("Storage unavailable"); },
    removeItem: () => { throw new Error("Storage unavailable"); },
  };
  const failedLocation = new URL(`https://fanficbinder.com/?url=${encodeURIComponent(storyUrl)}`);
  const failedContext = {
    location: failedLocation,
    history: { state: null, replaceState(_state: unknown, _title: string, nextUrl: string) { failedContext.location = new URL(nextUrl, failedContext.location.origin); } },
    sessionStorage: unavailableStorage,
    document: { referrer: "" },
    URL,
    window: undefined as unknown,
    dataLayer: undefined as IArguments[] | undefined,
    __fanficBinderHandoffUnavailable: false,
  };
  failedContext.window = failedContext;
  runInNewContext(script, failedContext);
  assert.equal(failedContext.location.search, "", "Legacy story URL is removed even when storage is blocked");
  assert.equal(failedContext.__fanficBinderHandoffUnavailable, true, "The app can explain that the legacy URL was not carried over");
}

function testNotFoundSeo() {
  const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
    JSDOM: new (markup: string) => { window: { document: Document } };
  };
  const dom = new JSDOM(`<!doctype html><html><head>
    <title>FanFicBinder home</title>
    <meta name="description" content="Homepage description" />
    <meta name="robots" content="index, follow" />
    <meta property="og:url" content="https://fanficbinder.com/" />
    <meta property="og:type" content="article" />
    <meta property="og:image" content="https://fanficbinder.com/old-image.png" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="Old page title" />
    <meta name="twitter:description" content="Old page description" />
    <meta name="twitter:image" content="https://fanficbinder.com/old-image.png" />
    <link rel="canonical" href="https://fanficbinder.com/" />
    <script type="application/ld+json" data-route-json-ld="true">{"@type":"WebPage"}</script>
  </head><body></body></html>`);
  const document = dom.window.document;
  const cleanup = applyNotFoundSeo(document);

  assert.equal(document.title, "Page not found | FanFicBinder");
  assert.equal(document.querySelector('meta[name="robots"]')?.getAttribute("content"), "noindex, follow");
  assert.equal(document.querySelector('link[rel="canonical"]'), null);
  assert.equal(document.querySelector('meta[property="og:url"]'), null);
  assert.equal(document.querySelector('meta[property="og:type"]')?.getAttribute("content"), "website");
  assert.equal(document.querySelector('meta[property="og:image"]')?.getAttribute("content"), "https://fanficbinder.com/opengraph.jpg");
  assert.equal(document.querySelector('meta[name="twitter:card"]')?.getAttribute("content"), "summary_large_image");
  assert.equal(document.querySelector('meta[name="twitter:title"]')?.getAttribute("content"), "Page not found | FanFicBinder");
  assert.equal(document.querySelector('meta[name="twitter:description"]')?.getAttribute("content"), "That page could not be found. Browse the FanFicBinder tools, FAQ, or guides.");
  assert.equal(document.querySelector('meta[name="twitter:image"]')?.getAttribute("content"), "https://fanficbinder.com/opengraph.jpg");
  assert.equal(document.querySelector('script[data-route-json-ld="true"]'), null);
  assert.equal(document.querySelector('meta[name="description"]')?.getAttribute("content"), "That page could not be found. Browse the FanFicBinder tools, FAQ, or guides.");

  cleanup();
  assert.equal(document.querySelector('meta[name="robots"]')?.getAttribute("content"), "index, follow", "Unmounting the not-found route must restore the previous robots directive");

  applySeoRoute(document, seoRoutes.faq);
  assert.equal(document.title, seoRoutes.faq.title);
  assert.equal(document.querySelector('link[rel="canonical"]')?.getAttribute("href"), getCanonicalUrl(seoRoutes.faq));
  assert.equal(document.querySelector('meta[property="og:url"]')?.getAttribute("content"), getCanonicalUrl(seoRoutes.faq));
  assert.equal(document.querySelector('meta[name="robots"]')?.getAttribute("content"), "index, follow");
  const faqSchema = JSON.parse(document.querySelector('script[data-route-json-ld="true"]')?.textContent ?? "[]");
  assert.ok(faqSchema.some((entity: { "@type": string }) => entity["@type"] === "FAQPage"));
  assert.ok(faqSchema.some((entity: { url?: string }) => entity.url === "https://fanficbinder.com/faq/"));
}

function testPrerenderOutput() {
  const kofiSource = fs.readFileSync(path.join(repoRoot, "client/src/components/home/KofiButton.tsx"), "utf8");
  assert.match(kofiSource, /href="https:\/\/ko-fi\.com\/P5G82BHOFO"/);
  assert.doesNotMatch(kofiSource, /storage\.ko-fi\.com|Widget_2\.js|dangerouslySetInnerHTML/i);

  for (const route of Object.values(seoRoutes)) {
    const html = readRouteHtml(route.path);
    const canonicalUrl = getCanonicalUrl(route);
    const jsonLdCount = countMatches(html, /data-route-json-ld="true"/g);

    const escapedTitle = route.title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    assert.match(html, new RegExp(`<title>${escapeRegExp(escapedTitle)}</title>`));
    assert.equal(countMatches(html, /rel="canonical"/g), 1);
    assert.match(html, new RegExp(`property="og:url" content="${escapeRegExp(canonicalUrl)}"`));
    assert.equal(jsonLdCount, 1);
    assert.match(html, /<div id="root">[\s\S]*[A-Za-z][\s\S]*<\/div>/);
    assert.doesNotMatch(html, /adsbygoogle|googlesyndication|ca-pub-|doubleclick/i);
    assert.match(html, /googletagmanager\.com\/gtag\/js\?id=G-JSR0ENQPEY/);
    testAnalyticsUrlPrivacy(html);
    assert.equal(countMatches(html, /href="https:\/\/ko-fi\.com\/P5G82BHOFO"/g), 1);
    assert.match(html, /Support me on Ko-fi/);
    const donationLink = html.match(/<a\b(?=[^>]*href="https:\/\/ko-fi\.com\/P5G82BHOFO")[^>]*>Support me on Ko-fi<\/a>/)?.[0];
    assert.ok(donationLink, "The donation control remains a normal link");
    assert.match(donationLink, /target="_blank"/);
    assert.match(donationLink, /rel="noopener noreferrer"/);
    assert.match(donationLink, /aria-label="Support me on Ko-fi"/);
    assert.match(donationLink, /bg-\[#ff7a14\]/);
    assert.doesNotMatch(html, /Widget_2\.js|kofiwidget2/i, "Rendering the button must not load or inject the Ko-fi widget");

    if (route.path === "/") {
      assert.match(html, /Build your offline reading file, chapter by chapter\. No ads\. No accounts\. Private/);
    }

    if (route.path === "/privacy") {
      assert.match(html, /does not display ads/);
      assert.match(html, /Google Analytics/);
      assert.match(html, /Optional Ko-fi donations/);
      assert.match(html, /IndexedDB/);
    }

    if (route.path !== "/") {
      assert.match(html, /Last updated/);
    }

    if (route.path.startsWith("/guides")) {
      assert.match(html, /Breadcrumb/);
      assert.match(html, /Related guides/);
    }
  }
}

function testCanonicalPublicUrls() {
  for (const [input, expected] of [
    ["/", "https://fanficbinder.com/"],
    ["/about", "https://fanficbinder.com/about/"],
    ["/guides/", "https://fanficbinder.com/guides/"],
    ["/guides/ao3-to-epub///?url=private#chapter", "https://fanficbinder.com/guides/ao3-to-epub/"],
    ["/tools", "https://fanficbinder.com/tools/"],
    ["/tools/reading-calculator", "https://fanficbinder.com/tools/reading-calculator/"],
    ["/tools/bookbinding-calculators", "https://fanficbinder.com/tools/bookbinding-calculators/"],
    ["/tools/word-count-to-pages", "https://fanficbinder.com/tools/word-count-to-pages/"],
    ["/tools/bookbinding-signature-calculator", "https://fanficbinder.com/tools/bookbinding-signature-calculator/"],
    ["/tools/book-spine-calculator", "https://fanficbinder.com/tools/book-spine-calculator/"],
    ["/tools/book-cover-size-calculator", "https://fanficbinder.com/tools/book-cover-size-calculator/"],
    ["/tools/fanfiction-wrapped", "https://fanficbinder.com/tools/fanfiction-wrapped/"],
    ["/tools/fanfiction-recommendation-card", "https://fanficbinder.com/tools/fanfiction-recommendation-card/"],
    ["/tools/epub-inspector", "https://fanficbinder.com/tools/epub-inspector/"],
    ["/tools/epub-metadata-editor", "https://fanficbinder.com/tools/epub-metadata-editor/"],
    ["/tools/epub-cover-changer", "https://fanficbinder.com/tools/epub-cover-changer/"],
    ["/tools/cover-studio", "https://fanficbinder.com/tools/cover-studio/"],
  ]) {
    assert.equal(getCanonicalPageUrl(input), expected);
    const pathname = new URL(expected).pathname;
    assert.equal(getCanonicalPath(input), pathname);
    assert.equal(getCanonicalPath(pathname), pathname);
  }
  for (const invalid of [
    "", "//example.org/guides", "https://example.org/guides", "/guides//faq",
    "/api/proxy?url=private", "/assets/bundle", "/opengraph.jpg", "/download.epub", "#chapter",
  ]) {
    assert.throws(() => getCanonicalPageUrl(invalid), /Expected a public page path/);
  }
}

function testPublicDiscoveryCoverage() {
  const sitemap = fs.readFileSync(path.join(repoRoot, "dist/public/sitemap.xml"), "utf8");
  const urls = Array.from(sitemap.matchAll(/<loc>(.*?)<\/loc>/g)).map((match) => match[1]);
  const lastmods = Array.from(sitemap.matchAll(/<lastmod>(.*?)<\/lastmod>/g)).map((match) => match[1]);
  const routes = Object.values(seoRoutes);
  const internalPaths = routes.map(({ path }) => path).sort();
  const staticNotFound = fs.readFileSync(path.join(repoRoot, "dist/public/404.html"), "utf8");
  assert.match(staticNotFound, /<meta name="robots" content="noindex, follow"\s*\/>/);
  assert.doesNotMatch(staticNotFound, /rel="canonical"|property="og:url"|application\/ld\+json/i);
  assert.match(staticNotFound, /href="\/faq\/"/);
  const hostingConfig = fs.readFileSync(path.join(repoRoot, "netlify.toml"), "utf8");
  assert.doesNotMatch(hostingConfig, /from\s*=\s*"\/\*"[\s\S]*?to\s*=\s*"\/index\.html"[\s\S]*?status\s*=\s*200/);
  for (const filename of ["App.tsx", "PrerenderApp.tsx"]) {
    const source = fs.readFileSync(path.join(repoRoot, "client/src", filename), "utf8");
    // Home is matched separately so its binder state can stay mounted between routes.
    const registered = [
      ...source.matchAll(/<Route path="([^"]+)"/g),
      ...source.matchAll(/useRoute\("([^"]+)"\)|path === "([^"]+)" \? <Home\b/g),
    ].map((match) => match[1] ?? match[2]);
    assert.deepEqual(registered.sort(), internalPaths, filename);
  }

  const origin = "https://fanficbinder.com";
  const expectedPaths = internalPaths.map((route) => route === "/" ? "/" : route + "/");
  const expectedUrls = expectedPaths.map((route) => origin + route);
  assert.equal(new Set(urls).size, urls.length, "Duplicate sitemap URL");
  assert.deepEqual(urls.sort(), [...expectedUrls].sort());
  assert.equal(lastmods.length, expectedUrls.length);

  const descriptions = new Set<string>();
  for (const route of routes) {
    const html = readRouteHtml(route.path);
    const expected = origin + (route.path === "/" ? "/" : route.path + "/");
    assert.equal(getCanonicalUrl(route), expected);
    assert.deepEqual([...html.matchAll(/<link rel="canonical" href="([^"]+)"/g)].map((m) => m[1]), [expected]);
    assert.deepEqual([...html.matchAll(/<meta property="og:url" content="([^"]+)"/g)].map((m) => m[1]), [expected]);
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
    assert.ok(description && !descriptions.has(description), `Missing or duplicate description on ${route.path}`);
    descriptions.add(description);

    const markup = html.match(/<script type="application\/ld\+json" data-route-json-ld="true">([^<]+)<\/script>/)?.[1];
    assert.ok(markup, `Missing JSON-LD on ${route.path}`);
    const entities = JSON.parse(markup) as Array<Record<string, unknown>>;
    const page = entities.find((entity) => entity["@type"] === "WebPage" || entity["@type"] === "CollectionPage");
    assert.equal(page?.url, expected);
    if (route.path === "/") {
      const applications = entities.filter((entity) => entity["@type"] === "SoftwareApplication" || entity["@type"] === "WebApplication");
      assert.equal(applications.length, 1, "The homepage should describe one application entity");
      assert.equal(applications[0]["@type"], "WebApplication");
      assert.equal((applications[0].offers as Record<string, unknown>).price, "0");
      assert.equal("review" in applications[0], false);
      assert.equal("aggregateRating" in applications[0], false);
    }
    for (const entity of entities) {
      if (entity["@type"] === "Article" || entity["@type"] === "HowTo") {
        assert.equal(entity.mainEntityOfPage, expected);
      }
      if (entity["@type"] === "SoftwareApplication" || entity["@type"] === "WebApplication") {
        assert.equal(entity.url, expected);
      }
    }
    const website = entities.find((entity) => entity["@type"] === "WebSite");
    if (route.path === "/") {
      assert.deepEqual(website?.potentialAction, {
        "@type": "SearchAction",
        name: "Search guides",
        target: "https://fanficbinder.com/guides/?q={search_term_string}",
        "query-input": "required name=search_term_string",
      });
    }
    const pageReferences = [...markup.matchAll(/https:\/\/fanficbinder\.com[^"#]*(?:#[^"]+)?(?=")/g)];
    for (const [reference] of pageReferences) {
      if (reference === "https://fanficbinder.com/guides/?q={search_term_string}" && route.path === "/") continue;
      assert.ok(expectedUrls.includes(reference.split("#", 1)[0]), `Noncanonical JSON-LD URL: ${reference}`);
    }
    const destinations = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]);
    for (const destination of destinations) {
      if (destination.startsWith("/") || destination.startsWith(origin + "/")) {
        const pathname = new URL(destination, origin).pathname;
        assert.ok(expectedPaths.includes(pathname), `Invalid public page link ${destination} on ${route.path}`);
      }
    }
  }

  for (const file of ["llms.txt", "llms-full.txt"]) {
    const contents = fs.readFileSync(path.join(repoRoot, "dist/public", file), "utf8");
    const references = [...contents.matchAll(/https:\/\/fanficbinder\.com[^\s]*/g)].map((m) => m[0]);
    assert.ok(references.every((url) => expectedUrls.includes(url)), `Noncanonical or unknown URL in ${file}`);
    const required = file === "llms-full.txt" ? expectedUrls : expectedUrls.filter((url) => url.startsWith(origin + "/tools/"));
    assert.ok(required.every((url) => references.includes(url)), `Missing route from ${file}`);
  }
}

function testToolsFoundation() {
  const routes = Object.values(seoRoutes);
  const ids = tools.map((tool) => tool.id);
  const destinations = tools.map((tool) => tool.href);
  assert.equal(new Set(ids).size, ids.length, "Tool identifiers must be unique");
  assert.equal(new Set(destinations).size, destinations.length, "Tool destinations must be unique");
  for (const tool of tools) {
    assert.match(tool.id, /^[a-z][a-z0-9-]*$/);
    assert.match(tool.href, /^\/(?:[a-z0-9-]+\/)*$/);
    assert.ok(routes.some((route) => (route.path === "/" ? "/" : route.path + "/") === tool.href), "Every tool needs a published SEO route");
    assert.ok(tool.name.trim() && tool.description.trim() && tool.category.trim());
    assert.ok(["book-open", "calculator", "sparkles"].includes(tool.icon));
  }
  assert.deepEqual(ids, ["converter", "reading-calculator", "bookbinding-calculators", "word-count-to-pages", "bookbinding-signature-calculator", "book-spine-calculator", "book-cover-size-calculator", "fanfiction-wrapped", "fanfiction-recommendation-card", "epub-inspector", "epub-metadata-editor", "epub-cover-changer", "cover-studio"], "Advertise only published tools");
  assert.equal(tools[0].href, "/");
  assert.match(tools[0].name, /EPUB and Reader Mode/);
  assert.deepEqual(featuredAdditionalTools.map((tool) => tool.id), ["reading-calculator", "bookbinding-calculators", "fanfiction-wrapped", "fanfiction-recommendation-card", "epub-inspector", "epub-metadata-editor", "epub-cover-changer", "cover-studio"]);
  assert.deepEqual(tools.filter((tool) => tool.category === "Bookbinding Calculators" && tool.featured).map((tool) => tool.id), ["bookbinding-calculators"], "Only the bookbinding hub is featured on the homepage");

  for (const file of ["client/src/App.tsx", "client/src/PrerenderApp.tsx"]) {
    const source = fs.readFileSync(path.join(repoRoot, file), "utf8");
    assert.match(source, /<Route path="\/tools" component=\{Tools\} \/>/);
  }
  const html = readRouteHtml("/tools");
  assert.ok(html.includes(`rel="canonical" href="${getCanonicalUrl(seoRoutes.tools)}"`));
  for (const attribute of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    assert.ok(html.includes(`${attribute} content="${seoRoutes.tools.description}"`));
  }
  assert.match(html, /<!--\$-->/, "Prerender must include App's Suspense hydration boundary");
  const main = fs.readFileSync(path.join(repoRoot, "client/src/main.tsx"), "utf8");
  assert.match(main, /case "\/tools":\s+await import\("@\/pages\/tools"\)/);
  assert.match(main, /case "\/tools\/cover-studio":\s+await import\("@\/pages\/cover-studio"\)/);
  assert.equal(countMatches(html, /<h1(?:\s[^>]*)?>/g), 1);
  assert.match(html, /aria-current="page"[^>]*>Tools<\/a>/);
  assert.match(html, /EPUB Tools/);
  for (const tool of tools) {
    assert.ok(html.includes(tool.name.replace(/&/g, "&amp;")));
    assert.ok(html.includes(tool.description));
    assert.ok(html.includes(`href="${tool.href}"`));
  }
  assert.match(html, /Reading Tools/);
  assert.match(html, /Bookbinding Calculators/);
  // Check the tools themselves, not shared header/footer/disclosure button CSS.
  const toolsContent = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  assert.ok(toolsContent, "Prerendered tools content must exist");
  const toolCopy = toolsContent.replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(toolCopy, /coming soon|disabled|Cover and Design Tools|Bookbinding Tools|Library and Organization Tools/i);
  assert.doesNotMatch(toolsContent, /<(?:a|button)\b[^>]*\s(?:aria-disabled\s*=\s*["']true["']|disabled(?:\s|=|\/?>))/i, "Tool actions must not be disabled");
  assert.match(html, /Choose the right reading format/);
  assert.match(html, /href="\/guides\/"/);
  assert.match(html, /href="\/privacy\/"/);
  assert.equal(getCanonicalUrl(seoRoutes.tools), "https://fanficbinder.com/tools/");
  const structured = getSeoJsonLd(seoRoutes.tools);
  assert.ok(structured.some((item) => item["@type"] === "CollectionPage"));
  const list = structured.find((item) => item["@type"] === "ItemList");
  assert.deepEqual(list?.itemListElement, tools.map((tool, index) => ({
    "@type": "ListItem", position: index + 1, name: tool.name, url: `https://fanficbinder.com${tool.href}`,
  })));
  for (const route of routes) {
    assert.match(readRouteHtml(route.path), /href="\/tools\/"/);
  }
  const home = readRouteHtml("/");
  assert.ok(home.indexOf("The FanFicBinder toolkit") > home.indexOf("Build your offline reading file"));
  assert.doesNotMatch(home, /Featured tools/);
  assert.ok(home.includes(`>${tools[1].name}</h3>`));
  assert.ok(home.includes(`>${tools.find((tool) => tool.id === "bookbinding-calculators")!.name}</h3>`));
  for (const tool of tools.filter((item) => item.category === "Bookbinding Calculators" && item.id !== "bookbinding-calculators")) {
    assert.ok(!home.includes(`>${tool.name}</h3>`), `${tool.id} should remain in the Tools directory, not the homepage`);
  }
  assert.ok(!home.includes(`>${tools[0].name}</h3>`), "Do not recommend the converter as an additional tool");
  for (const file of ["llms.txt", "llms-full.txt", "sitemap.xml"]) {
    assert.ok(fs.readFileSync(path.join(repoRoot, "dist/public", file), "utf8").includes("https://fanficbinder.com/tools/"));
  }
}

function testBookbindingCalculatorRoutes() {
  const routes = [
    seoRoutes.bookbindingCalculators,
    seoRoutes.wordCountToPages,
    seoRoutes.bookbindingSignatureCalculator,
    seoRoutes.bookSpineCalculator,
    seoRoutes.bookCoverSizeCalculator,
  ];
  assert.equal(new Set(routes.map((route) => route.description)).size, routes.length, "Each bookbinding page needs a unique description");
  const hubHtml = readRouteHtml(seoRoutes.bookbindingCalculators.path);
  for (const route of routes) {
    const html = readRouteHtml(route.path);
    assert.equal(countMatches(html, /<h1(?:\s[^>]*)?>/g), 1, route.path);
    assert.ok(html.includes(`rel="canonical" href="${getCanonicalUrl(route)}"`), route.path);
    for (const attribute of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
      assert.ok(html.includes(`${attribute} content="${route.description}"`), `${attribute} on ${route.path}`);
    }
    assert.match(html, /aria-label="Breadcrumb"/);
  }
  const hubData = getSeoJsonLd(seoRoutes.bookbindingCalculators);
  assert.ok(hubData.some((item) => item["@type"] === "CollectionPage"));
  const list = hubData.find((item) => item["@type"] === "ItemList");
  assert.deepEqual(list?.itemListElement, routes.slice(1).map((route, index) => ({
    "@type": "ListItem", position: index + 1, name: route.navLabel, url: getCanonicalUrl(route),
  })));
  for (const route of routes.slice(1)) assert.ok(hubHtml.includes(`href="${route.path}/"`), `Hub must link to ${route.path}`);

  const app = fs.readFileSync(path.join(repoRoot, "client/src/App.tsx"), "utf8");
  const prerenderApp = fs.readFileSync(path.join(repoRoot, "client/src/PrerenderApp.tsx"), "utf8");
  const main = fs.readFileSync(path.join(repoRoot, "client/src/main.tsx"), "utf8");
  const routeExports = ["BookbindingCalculators", "WordCountToPages", "BookbindingSignatureCalculator", "BookSpineCalculator", "BookCoverSizeCalculator"];
  for (const [index, route] of routes.entries()) {
    const pathWithoutSlash = route.path;
    assert.match(app, new RegExp(`<Route path="${pathWithoutSlash}" component=\\{${routeExports[index]}\\} \\/>`));
    assert.match(prerenderApp, new RegExp(`<Route path="${pathWithoutSlash}" component=\\{${routeExports[index]}\\} \\/>`));
    assert.match(main, new RegExp(`case "${pathWithoutSlash}":`));
  }
  assert.match(main, /await import\("@\/pages\/bookbinding-calculators"\)/);
  assert.match(readRouteHtml(seoRoutes.readingCalculator.path), /href="\/tools\/word-count-to-pages\/"/);
  assert.match(readRouteHtml(seoRoutes.epubInspector.path), /href="\/tools\/word-count-to-pages\/"/);
}

function testReadingCalculatorPage() {
  const route = seoRoutes.readingCalculator;
  const html = readRouteHtml(route.path);
  assert.equal(countMatches(html, /<h1(?:\s[^>]*)?>/g), 1);
  assert.match(html, /Fanfiction Reading Calculator/);
  assert.match(html, /for="story-words"/);
  assert.match(html, /id="story-words"[^>]*value=""/);
  assert.match(html, /for="reading-speed"/);
  assert.match(html, /Reading progress/);
  assert.match(html, /Reading deadline planner/);
  assert.match(html, /Listening time/);
  assert.match(html, /Multiple stories/);
  assert.match(html, /Share your reading stats/);
  assert.match(html, /not affiliated with Archive of Our Own/);
  assert.match(html, /not universal publishing standards/);
  assert.match(html, /href="\/tools\/word-count-to-pages\/"/);
  assert.match(html, /href="\/tools\/bookbinding-calculators\/"/);
  assert.match(html, /href="\/tools\/"/);
  assert.match(html, /href="\/"/);
  assert.ok(html.includes(`rel="canonical" href="${getCanonicalUrl(route)}"`));
  for (const attribute of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    assert.ok(html.includes(`${attribute} content="${route.description}"`));
  }
  assert.ok(getSeoJsonLd(route).some((item) => item["@type"] === "WebApplication"));
  const table = html.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1].replace(/<!--.*?-->/g, "");
  assert.ok(table);
  const rows = Array.from(table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g), (match) => match[1].replace(/<[^>]*>/g, ""));
  const counts = [1000, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000];
  assert.equal(rows.length, counts.length);
  counts.forEach((words, index) => {
    const estimate = calculateReading({ words, readingWpm: 250, dailyMinutes: 30 });
    assert.equal(rows[index], `${formatNumber(words)}${formatDuration(estimate.readingMinutes)}${formatNumber(estimate.pagesMin)}–${formatNumber(estimate.pagesMax)}`);
  });
  for (const file of ["client/src/App.tsx", "client/src/PrerenderApp.tsx"]) {
    assert.match(fs.readFileSync(path.join(repoRoot, file), "utf8"), /<Route path="\/tools\/reading-calculator" component=\{ReadingCalculator\} \/>/);
  }
  const main = fs.readFileSync(path.join(repoRoot, "client/src/main.tsx"), "utf8");
  assert.match(main, /case "\/tools\/reading-calculator":\s+await import\("@\/pages\/reading-calculator"\)/);
  for (const file of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
    assert.ok(fs.readFileSync(path.join(repoRoot, "dist/public", file), "utf8").includes(getCanonicalUrl(route)));
  }
  assert.doesNotMatch(html, /maximum-scale=1|user-scalable=no/);
}

function testRecapPrerender() {
  const route = seoRoutes.fanfictionWrapped;
  const html = readRouteHtml(route.path);
  assert.equal(countMatches(html, /<h1(?:\s[^>]*)?>/g), 1);
  assert.match(html, /Your recap studio/);
  assert.match(html, /Favorite relationship or pairing/);
  assert.match(html, /Dark Academia/);
  assert.match(html, /Romantic Fantasy/);
  assert.match(html, /Minimalist Literary/);
  assert.match(html, /Celestial/);
  assert.match(html, /not an AO3 history importer/);
  assert.match(html, /80,000/);
  assert.match(html, /No personal data is prerendered/);
  assert.match(html, /id="recap-words"[^>]*value=""/);
  assert.match(html, /id="recap-year"[^>]*value=""/);
  assert.doesNotMatch(html, /<canvas|EXAMPLE DATA|Your reading passed one million/);
  assert.ok(html.includes(`rel="canonical" href="${getCanonicalUrl(route)}"`));
  for (const attribute of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    assert.ok(html.includes(`${attribute} content="${route.description}"`));
  }
  assert.ok(getSeoJsonLd(route).some((item) => item["@type"] === "WebApplication"));
  assert.match(html, /href="\/tools\/reading-calculator\/"/);
  assert.match(readRouteHtml("/tools/reading-calculator"), /href="\/tools\/fanfiction-wrapped\/"/);
  for (const page of ["/", "/tools"]) assert.match(readRouteHtml(page), /href="\/tools\/fanfiction-wrapped\/"/);
  for (const file of ["client/src/App.tsx", "client/src/PrerenderApp.tsx"]) {
    assert.match(fs.readFileSync(path.join(repoRoot, file), "utf8"), /<Route path="\/tools\/fanfiction-wrapped" component=\{FanfictionWrapped\} \/>/);
  }
  assert.match(fs.readFileSync(path.join(repoRoot, "client/src/main.tsx"), "utf8"), /case "\/tools\/fanfiction-wrapped":\s+await import\("@\/pages\/fanfiction-wrapped"\)/);
  for (const file of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
    assert.ok(fs.readFileSync(path.join(repoRoot, "dist/public", file), "utf8").includes(getCanonicalUrl(route)));
  }
}

function testRecommendationPrerender() {
  const route = seoRoutes.recommendationCard;
  const html = readRouteHtml(route.path);
  assert.equal(countMatches(html, /<h1(?:\s[^>]*)?>/g), 1);
  for (const text of ["Story details", "Minimalist Literary", "Dark Academia", "Romantic Fantasy",
    "Fandom Editorial", "Reading Rec Card", "The Cartographer of Quiet Stars", "Tumblr or Discord"]) {
    assert.ok(html.includes(text));
  }
  assert.match(html, /id="rec-title"[^>]*value=""/);
  assert.match(html, /href="\/tools\/reading-calculator\/"/);
  assert.ok(getSeoJsonLd(route).some((item) => item["@type"] === "WebApplication"));
  assert.match(html, /<canvas[^>]*class="hidden"[^>]*>/);
  assert.doesNotMatch(html, /https:\/\/example\.com\/stories\//);
  for (const file of ["client/src/App.tsx", "client/src/PrerenderApp.tsx"]) {
    assert.match(fs.readFileSync(path.join(repoRoot, file), "utf8"), /<Route path="\/tools\/fanfiction-recommendation-card" component=\{RecommendationCard\} \/>/);
  }
  assert.match(fs.readFileSync(path.join(repoRoot, "client/src/main.tsx"), "utf8"), /case "\/tools\/fanfiction-recommendation-card":\s+await import\("@\/pages\/fanfiction-recommendation-card"\)/);
  for (const page of ["/", "/tools"]) assert.ok(readRouteHtml(page).includes(`href="${route.path}/"`));
  for (const file of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
    assert.ok(fs.readFileSync(path.join(repoRoot, "dist/public", file), "utf8").includes(getCanonicalUrl(route)));
  }
}

function testEpubInspectorPrerender() {
  const route = seoRoutes.epubInspector;
  const html = readRouteHtml(route.path);
  assert.equal(countMatches(html, /<h1(?:\s[^>]*)?>/g), 1);
  assert.match(html, /Choose EPUB file/);
  assert.match(html, /not uploaded/);
  assert.match(html, /How to count words in an EPUB/);
  assert.match(html, /href="\/tools\/reading-calculator\/"/);
  assert.ok(getSeoJsonLd(route).some((item) => item["@type"] === "WebApplication"));
  for (const page of ["/", "/tools"]) assert.ok(readRouteHtml(page).includes(`href="${route.path}/"`));
  for (const file of ["client/src/App.tsx", "client/src/PrerenderApp.tsx"]) {
    assert.match(fs.readFileSync(path.join(repoRoot, file), "utf8"), /<Route path="\/tools\/epub-inspector" component=\{EpubInspector\} \/>/);
  }
  assert.match(fs.readFileSync(path.join(repoRoot, "client/src/main.tsx"), "utf8"), /case "\/tools\/epub-inspector":\s+await import\("@\/pages\/epub-inspector"\)/);
  for (const file of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
    assert.ok(fs.readFileSync(path.join(repoRoot, "dist/public", file), "utf8").includes(getCanonicalUrl(route)));
  }
}

function testEpubMetadataEditorPrerender() {
  const route = seoRoutes.epubMetadataEditor;
  const html = readRouteHtml(route.path);
  assert.equal(countMatches(html, /<h1(?:\s[^>]*)?>/g), 1);
  assert.match(html, /EPUB Metadata Editor/);
  assert.match(html, /Your EPUB is edited on your device/);
  assert.match(html, /The original file remains unchanged/);
  assert.match(html, /How to edit EPUB metadata/);
  assert.match(html, /What you can edit/);
  assert.match(html, /does not remove DRM/);
  assert.ok(html.includes(`rel="canonical" href="${getCanonicalUrl(route)}"`));
  for (const attribute of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    assert.ok(html.includes(`${attribute} content="${route.description}"`));
  }
  assert.ok(getSeoJsonLd(route).some((item) => item["@type"] === "WebApplication"));
  for (const file of ["client/src/App.tsx", "client/src/PrerenderApp.tsx"]) {
    assert.match(fs.readFileSync(path.join(repoRoot, file), "utf8"), /<Route path="\/tools\/epub-metadata-editor" component=\{EpubMetadataEditor\} \/>/);
  }
  assert.match(fs.readFileSync(path.join(repoRoot, "client/src/main.tsx"), "utf8"), /case "\/tools\/epub-metadata-editor":\s+await import\("@\/pages\/epub-metadata-editor"\)/);
  for (const page of ["/", "/tools", "/tools/epub-inspector", "/tools/reading-calculator"]) {
    assert.ok(readRouteHtml(page).includes(`href="${route.path}/"`), `${page} should link to the EPUB metadata editor`);
  }
  for (const file of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
    assert.ok(fs.readFileSync(path.join(repoRoot, "dist/public", file), "utf8").includes(getCanonicalUrl(route)));
  }
}

function testEpubCoverChangerPrerender() {
  const route = seoRoutes.epubCoverChanger;
  const html = readRouteHtml(route.path);
  assert.equal(countMatches(html, /<h1(?:\s[^>]*)?>/g), 1);
  assert.match(html, /EPUB Cover Changer/);
  assert.match(html, /How to change an EPUB cover/);
  assert.match(html, /embedded library cover/i);
  assert.match(html, /interior cover page/i);
  assert.match(html, /JPEG and PNG/);
  assert.match(html, /Fit or Fill/);
  assert.match(html, /Transparent background/);
  assert.match(html, /WebP, GIF, SVG/);
  assert.match(html, /compatible AO3 EPUBs/);
  assert.match(html, /up to 8 MiB/);
  assert.match(html, /8 megapixels/);
  assert.match(html, /Your EPUB and cover image stay on your device/);
  assert.ok(html.includes(`rel="canonical" href="${getCanonicalUrl(route)}"`));
  for (const attribute of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    assert.ok(html.includes(`${attribute} content="${route.description}"`));
  }
  assert.ok(getSeoJsonLd(route).some((item) => item["@type"] === "WebApplication"));
  for (const file of ["client/src/App.tsx", "client/src/PrerenderApp.tsx"]) {
    assert.match(fs.readFileSync(path.join(repoRoot, file), "utf8"), /<Route path="\/tools\/epub-cover-changer" component=\{EpubCoverChanger\} \/>/);
  }
  assert.match(fs.readFileSync(path.join(repoRoot, "client/src/main.tsx"), "utf8"), /case "\/tools\/epub-cover-changer":\s+await import\("@\/pages\/epub-cover-changer"\)/);
  for (const page of ["/", "/tools", "/tools/epub-inspector", "/tools/epub-metadata-editor"]) {
    assert.ok(readRouteHtml(page).includes(`href="${route.path}/"`), `${page} should link to the EPUB Cover Changer`);
  }
  for (const file of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
    assert.ok(fs.readFileSync(path.join(repoRoot, "dist/public", file), "utf8").includes(getCanonicalUrl(route)));
  }
}

function testCoverStudioPrerender() {
  const route = seoRoutes.coverStudio;
  const html = readRouteHtml(route.path);
  const url = getCanonicalUrl(route);
  const publicDir = path.join(repoRoot, "dist/public");
  const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, ".vite/manifest.json"), "utf8"));
  const styles = manifest["src/pages/cover-studio.tsx"]?.css;
  assert.ok(Array.isArray(styles) && styles.length > 0);
  for (const stylesheet of styles) {
    assert.ok(html.slice(0, html.indexOf("</head>")).includes(`<link rel="stylesheet" href="/${stylesheet}" />`));
    assert.ok(fs.statSync(path.join(publicDir, stylesheet)).isFile());
    assert.ok(!readRouteHtml("/").includes(`/${stylesheet}`));
  }
  assert.equal(countMatches(html, /<h1(?:\s[^>]*)?>/g), 1);
  assert.ok(html.includes(`rel="canonical" href="${url}"`));
  assert.ok(html.includes(`property="og:url" content="${url}"`));
  assert.ok(html.includes(`property="og:description" content="${route.description}"`));
  assert.ok(getSeoJsonLd(route).some((item) => item["@type"] === "WebApplication" && item.url === url));
  assert.match(html, /independent of Archive of Our Own/);
  assert.match(html, /Every example uses fictional book details/);
  for (const template of COVER_TEMPLATES) {
    const image = `/cover-studio/${template.id}.webp`;
    assert.ok(html.includes(`src="${image}"`));
    const bytes = fs.readFileSync(path.join(repoRoot, "dist/public", image));
    assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
    assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
  }
  for (const page of ["/", "/tools", "/tools/epub-cover-changer"]) {
    assert.ok(readRouteHtml(page).includes(`href="${route.path}/"`));
  }
  for (const file of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
    assert.ok(fs.readFileSync(path.join(repoRoot, "dist/public", file), "utf8").includes(url));
  }
}

function testCrawlerArtifacts() {
  const robots = fs.readFileSync(path.join(repoRoot, "dist/public/robots.txt"), "utf8");
  const llms = fs.readFileSync(path.join(repoRoot, "dist/public/llms.txt"), "utf8");
  const llmsFull = fs.readFileSync(path.join(repoRoot, "dist/public/llms-full.txt"), "utf8");

  assert.equal(robots, buildRobotsTxt());
  assert.equal(llms, buildLlmsTxt());
  assert.equal(llmsFull, buildLlmsFullTxt());
  assert.match(robots, /LLM-Guide/);
  assert.match(llms, /Preferred citation pages/);
  assert.match(llmsFull, /Indexable routes/);
}

testAnalyticsUrlPrivacy(fs.readFileSync(path.join(repoRoot, "client/index.html"), "utf8"));
runReadingCalculatorTests();
runReadingCalculatorAnalyticsTests();
runFanfictionRecapTests();
await runRecapCardTests();
runRecapAnalyticsTests();
runRecommendationTests();
await runRecommendationCardTests();
runEpubSummaryTests();
await runEpubSessionTests();
await runEpubContentTests();
await runEpubPackageTests();
runEpubMetadataValidationTests();
await testChapterHelpers();
testChapterHtmlCountFallback();
testSanitizerFallback();
await testProxySecurityBoundaries();
testFetchUrlValidation();
testAo3UrlRecognition();
testAo3Normalization();
testAo3Metadata();
testAo3Manifest();
await testAo3WorkHeaderDiscovery();
testAo3ChapterExtraction();
await testAo3StructuredExtraction();
testAdapterRouting();
await testAo3Importer();
testBinderSerialization();
testBinderMigration();
testBinderDedupe();
await testInterruptedImportResume();
await testPersistenceUnavailableFallback();
testConverterHandoff();
testGuideConverterCtas();
testRelatedGuideRoutes();
testCorrectedGuideClaims();
testHomeHeadingSemantics();
testNotFoundSeo();
testPrerenderOutput();
testCanonicalPublicUrls();
testPublicDiscoveryCoverage();
testCrawlerArtifacts();
testToolsFoundation();
testBookbindingCalculatorRoutes();
testReadingCalculatorPage();
testRecapPrerender();
testRecommendationPrerender();
testEpubInspectorPrerender();
testEpubMetadataEditorPrerender();
testEpubCoverChangerPrerender();
testCoverStudioPrerender();

console.log("Targeted tests passed.");

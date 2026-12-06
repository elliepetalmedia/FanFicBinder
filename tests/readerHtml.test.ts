import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import test, { after } from "node:test";
import { createReaderModeHTML } from "../client/src/lib/exporters/readerHtml";
import { countChapterWordsAsync } from "../client/src/lib/chapter";

const { window } = new JSDOM();
Object.assign(globalThis, { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer });
after(() => window.close());

test("Reader HTML keeps descriptions and embedded images while preventing remote image requests", () => {
  const html = createReaderModeHTML(
    [{
      id: "chapter-one",
      title: "Chapter One",
      content: '<p>Distinctive story text.</p><a href="https://stories.example/image-info"><img src="https://images.example/cover.jpg" srcset="https://images.example/cover-large.jpg 2x" alt="A moonlit cover"></a><img src="data:image/png;base64,AA==" alt="Embedded art">',
      wordCount: 3,
      language: "fr-CA",
    }],
    { title: "Story", author: "Primary Author", authors: ["Primary Author", "Second Author"], language: "fr" },
  );
  const document = new JSDOM(html).window.document;

  assert.equal(document.documentElement.lang, "fr");
  assert.equal(document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content"),
    "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'");
  assert.match(document.querySelector("main > p")?.textContent ?? "", /Primary Author, Second Author/);
  assert.equal(document.querySelector('meta[name="author"]')?.getAttribute("content"), "Primary Author, Second Author");
  assert.equal(document.querySelector("article > div")?.getAttribute("lang"), "fr-CA");
  assert.match(document.querySelector("article")?.textContent ?? "", /Distinctive story text\./);

  const remoteImage = document.querySelector("img[alt='A moonlit cover']");
  assert.ok(remoteImage);
  assert.equal(remoteImage.getAttribute("src"), null);
  assert.equal(remoteImage.hasAttribute("srcset"), false);
  assert.equal(remoteImage.closest("a")?.getAttribute("href"), "https://stories.example/image-info");
  assert.equal(document.querySelector("img[alt='Embedded art']")?.getAttribute("src"), "data:image/png;base64,AA==");
  assert.equal(document.querySelectorAll("img[src^='http'], img[srcset]").length, 0);
});

test("Reader HTML allowlists only embedded raster image sources after URL sanitization", () => {
  const html = createReaderModeHTML([{
    id: "image", title: "Image", wordCount: 0,
    content: '<img src=" https://images.example/picture.jpg " alt="Remote image">',
  }], { title: "Story", author: "Author" });
  const document = new JSDOM(html).window.document;
  assert.equal(document.querySelector("img")?.getAttribute("alt"), "Remote image");
  assert.equal(document.querySelector("img")?.getAttribute("src"), null);
});

test("Reader HTML exposes its skip link on focus and focuses the reading landmark", () => {
  const html = createReaderModeHTML([
    { id: "one", title: "First", content: "<p>Story text.</p>", wordCount: 2 },
  ], { title: "Story", author: "Author" });
  const document = new JSDOM(html).window.document;
  const skipLink = document.querySelector("a[href='#content']");
  const main = document.querySelector("main#content");

  assert.ok(skipLink);
  assert.ok(main);
  assert.equal(main.getAttribute("tabindex"), "-1");
  assert.match(document.querySelector("style")?.textContent ?? "", /\.sr-only:focus\s*\{/);
  assert.match(document.querySelector("style")?.textContent ?? "", /\.sr-only:focus[\s\S]*?position:\s*fixed/);
});

test("Reader HTML resolves ordinary relative links from the source document URL", () => {
  const html = createReaderModeHTML([{
    id: "redirected", title: "Redirect", wordCount: 1,
    sourceUrl: "https://stories.example/redirected/chapter?chapter=1",
    content: '<p><a href="notes.html?part=1">Source notes</a></p>',
  }], { title: "Story", author: "Author" });
  const document = new JSDOM(html).window.document;
  assert.equal(document.querySelector("article a")?.getAttribute("href"), "https://stories.example/redirected/notes.html?part=1");
});

test("Reader HTML preserves only surviving local fragments and removes visually hidden prose", async () => {
  const sharedContent = '<p>Visible prose <span style="opacity: 0.5">faint but visible</span>.</p>' +
    '<p hidden id="hidden-note">Hidden attribute text.</p>' +
    '<p style="display: none" id="display-none">Display none text.</p>' +
    '<p style="visibility: collapse" id="collapsed">Collapsed text.</p>' +
    '<p style="content-visibility: hidden" id="content-hidden">Content hidden text.</p>' +
    '<p style="opacity: 0 !important" id="transparent">Transparent text.</p>' +
    '<p aria-hidden="true">Accessibility-only attribute, still visible.</p>' +
    '<style>p { background-image: url(https://evil.example/remote.css) }</style>' +
    '<p><a id="fnref" href="#note">[1]</a> <a href="#missing">Missing target</a></p>' +
    '<p id="note">Footnote target. <a href="#fnref">Back</a></p>' +
    '<p><a href="https://outside.example/page#note">Ordinary external link</a></p>' +
    '<p><a href="https://stories.example/chapter/1#note">Same chapter link</a> ' +
    '<a href="https://stories.example/chapter/1?edition=alternate#note">Different document link</a> ' +
    '<a href="https://reader:secret@stories.example/chapter/1#note">Credential link</a></p>' +
    '<p><a href="#transparent">Omitted target</a></p>';
  const html = createReaderModeHTML([
    { id: "first", title: "First", sourceUrl: "https://stories.example/chapter/1", content: sharedContent, wordCount: 0 },
    { id: "second", title: "Second", sourceUrl: "https://stories.example/chapter/2", content: sharedContent, wordCount: 0 },
  ], { title: "Story", author: "Author" });
  const document = new JSDOM(html).window.document;
  const articles = Array.from(document.querySelectorAll("article"));

  assert.equal(articles.length, 2);
  assert.deepEqual(Array.from(articles[0].querySelectorAll("[id]")).map((element) => element.id), [
    "chapter-1-fnref", "chapter-1-note",
  ]);
  assert.deepEqual(Array.from(articles[1].querySelectorAll("[id]")).map((element) => element.id), [
    "chapter-2-fnref", "chapter-2-note",
  ]);
  assert.equal(articles[0].querySelector('a[href="#chapter-1-note"]')?.textContent, "[1]");
  assert.equal(articles[0].querySelector('a[href="#chapter-1-fnref"]')?.textContent, "Back");
  assert.equal(articles[0].querySelector('a[href="https://outside.example/page#note"]')?.textContent, "Ordinary external link");
  assert.equal(Array.from(articles[0].querySelectorAll("a")).find((link) => link.textContent === "Same chapter link")?.getAttribute("href"), "#chapter-1-note");
  assert.equal(articles[0].querySelector('a[href="https://stories.example/chapter/1?edition=alternate#note"]')?.textContent, "Different document link");
  assert.equal(Array.from(articles[0].querySelectorAll("a")).find((link) => link.textContent === "Credential link")?.hasAttribute("href"), false);
  assert.equal(articles[0].querySelector('a[href="#missing"]'), null);
  assert.equal(articles[0].querySelector('a[href="#chapter-1-transparent"]'), null);
  assert.doesNotMatch(articles[0].textContent ?? "", /Hidden attribute text|Display none text|Collapsed text|Content hidden text|Transparent text/);
  assert.match(articles[0].textContent ?? "", /Accessibility-only attribute, still visible/);
  assert.equal(articles[0].querySelector("[aria-hidden], [style]") , null);
  assert.doesNotMatch(html, /evil\.example/);
  assert.equal(await countChapterWordsAsync(sharedContent, "en"), 29);
});

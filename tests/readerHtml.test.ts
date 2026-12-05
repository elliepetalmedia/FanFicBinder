import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import test, { after } from "node:test";
import { createReaderModeHTML } from "../client/src/lib/exporters/readerHtml";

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

test("Reader HTML resolves ordinary relative links from the source document URL", () => {
  const html = createReaderModeHTML([{
    id: "redirected", title: "Redirect", wordCount: 1,
    sourceUrl: "https://stories.example/redirected/chapter?chapter=1",
    content: '<p><a href="notes.html?part=1">Source notes</a></p>',
  }], { title: "Story", author: "Author" });
  const document = new JSDOM(html).window.document;
  assert.equal(document.querySelector("article a")?.getAttribute("href"), "https://stories.example/redirected/notes.html?part=1");
});

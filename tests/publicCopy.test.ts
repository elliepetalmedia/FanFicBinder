import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import FAQ from "../client/src/pages/faq";
import Privacy from "../client/src/pages/privacy";
import Ao3ToEpubGuide from "../client/src/pages/guides/ao3-to-epub";
import RoyalRoadToEpubGuide from "../client/src/pages/guides/royal-road-to-epub";
import ReaderModeHtmlGuide from "../client/src/pages/guides/reader-mode-html";
import { buildLlmsFullTxt, buildLlmsTxt, buildSitemapXml, getCanonicalUrl, getSeoJsonLd, seoRoutes } from "../client/src/lib/seo";

Object.defineProperty(globalThis, "React", { configurable: true, value: React });

function renderPage(path: string, Page: ComponentType): string {
  return renderToStaticMarkup(createElement(Router, { ssrPath: path }, createElement(Page)));
}

test("FAQ, privacy policy, structured FAQ data, and generated guidance agree on local binder retention", () => {
  const faqHtml = renderPage("/faq", FAQ);
  const privacyHtml = renderPage("/privacy", Privacy);
  const faqSchema = getSeoJsonLd(seoRoutes.faq).find((entry) => entry["@type"] === "FAQPage");
  assert.ok(faqSchema);
  const faqQuestions = faqSchema.mainEntity as Array<{
    name: string;
    acceptedAnswer: { text: string };
  }>;
  const privacyAnswer = faqQuestions.find((entry) => entry.name === "Is my content private?")?.acceptedAnswer.text;
  const formattingAnswer = faqQuestions.find((entry) => entry.name === "Can I change the font or layout?")?.acceptedAnswer.text;
  assert.ok(privacyAnswer);
  const generatedGuidance = buildLlmsFullTxt();
  const shortGuidance = buildLlmsTxt();

  for (const [label, copy] of [
    ["FAQ", faqHtml],
    ["Privacy Policy", privacyHtml],
    ["FAQ structured data", privacyAnswer],
    ["short generated guidance", shortGuidance],
    ["generated guidance", generatedGuidance],
  ] as const) {
    assert.ok(copy.toLowerCase().includes("no server-side binder account or content database"), `${label} omits the server-side storage boundary`);
    assert.ok(copy.includes("IndexedDB"), `${label} omits local draft storage`);
    assert.ok(copy.includes("Clear All"), `${label} omits Clear All`);
    assert.ok(/site[- ]data settings/i.test(copy), `${label} omits browser site-data fallback`);
  }
  assert.match(faqHtml, /first-party proxy/);
  assert.match(faqHtml, /Google Analytics/);
  for (const copy of [faqHtml, formattingAnswer ?? ""]) {
    assert.ok(copy.includes("generic serif or sans-serif"));
    assert.ok(copy.includes("OpenDyslexic"));
    assert.ok(copy.includes("does not embed it"));
    assert.ok(copy.includes("opening paragraph of each chapter"));
    assert.ok(copy.includes("Reading apps can override"));
  }
  assert.match(privacyHtml, /first-party proxy/);
  assert.match(privacyHtml, /Google Analytics/);
  assert.match(privacyHtml, /does not contact Ko-fi until you activate it/);
  assert.match(privacyHtml, /opens Ko-fi in a new tab/);
});

test("materially updated public guides show matching sitemap and schema dates", () => {
  const changedRoutes = [
    ["/faq", FAQ],
    ["/privacy", Privacy],
    ["/guides/ao3-to-epub", Ao3ToEpubGuide],
    ["/guides/royal-road-to-epub", RoyalRoadToEpubGuide],
    ["/guides/reader-mode-html", ReaderModeHtmlGuide],
  ] as const;
  const sitemap = buildSitemapXml();

  for (const [path, Page] of changedRoutes) {
    const route = Object.values(seoRoutes).find((candidate) => candidate.path === path);
    assert.ok(route, `missing SEO route for ${path}`);
    assert.equal(route.lastModified, "2026-12-05");
    assert.match(renderPage(path, Page), /Last updated December 5, 2026/);
    assert.ok(sitemap.includes(`<loc>${getCanonicalUrl(route)}</loc>\n    <lastmod>2026-12-05</lastmod>`));
    assert.equal(getSeoJsonLd(route).find((entry) => entry["@type"] === "WebPage")?.dateModified, "2026-12-05");
  }

  assert.equal(seoRoutes.home.lastModified, "2026-12-05");
  assert.ok(renderPage("/guides/ao3-to-epub", Ao3ToEpubGuide).toLowerCase().includes("chapter list could not be verified"));
  const readerGuide = renderPage("/guides/reader-mode-html", ReaderModeHtmlGuide);
  assert.ok(readerGuide.toLowerCase().includes("out of visible word totals"));
  assert.ok(readerGuide.toLowerCase().includes("aria-hidden"));
  assert.ok(readerGuide.toLowerCase().includes("same-chapter footnote links"));
});

import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as React from "react";
import { renderToString } from "react-dom/server";
import { Router } from "wouter";

test("prerenders the visible provider disclosure inside SSR routing context without browser globals", async () => {
  assert.equal(typeof window, "undefined");
  // tsx runs repository JSX outside Vite's JSX transform.
  const previous = Object.getOwnPropertyDescriptor(globalThis, "React");
  Object.defineProperty(globalThis, "React", { configurable: true, writable: true, value: React });
  try {
    const { AppProviders } = await import("../client/src/AppProviders");
    for (const path of ["/", "/guides/ao3-to-epub"]) {
      const markup = renderToString(React.createElement(Router, { ssrPath: path },
        React.createElement(AppProviders, { children: React.createElement("main", null, "Synthetic route") })));
      assert.match(markup, /<aside[^>]+aria-label="Privacy disclosure"/);
      assert.match(markup, /href="\/privacy\/"/);
      assert.match(markup, /<button\b[^>]*\sdisabled=""[^>]*>Got it<\/button>/, "Prerender must not offer an enabled dismiss action");
    }
    const prerender = readFileSync(new URL("../client/src/PrerenderApp.tsx", import.meta.url), "utf8");
    assert.match(prerender, /<WouterRouter ssrPath=\{path\}>[\s\S]*<AppProviders>[\s\S]*<\/AppProviders>\s*<\/WouterRouter>/);
  } finally {
    if (previous) Object.defineProperty(globalThis, "React", previous);
    else Reflect.deleteProperty(globalThis, "React");
  }
});

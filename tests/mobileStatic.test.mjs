import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const source = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("privacy disclosure is visible for first paint and prepaint preference is fail-safe", () => {
  const html = source("client/index.html");
  const script = html.match(/<script id="privacy-disclosure-prepaint">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  assert.ok(html.indexOf(script) < html.indexOf("<body>"));
  for (const remembered of [null, "false", "true", "invalid", "blocked"]) {
    const classes = new Set();
    runInNewContext(script, {
      localStorage: { getItem(key) {
        assert.equal(key, "fanficbinder-disclosure-dismissed");
        if (remembered === "blocked") throw new Error("Storage blocked");
        return remembered;
      } },
      document: { documentElement: { classList: { add: key => classes.add(key) } } },
    });
    assert.equal(classes.has("privacy-disclosure-dismissed"), remembered === "true", String(remembered));
  }
  assert.match(source("client/src/components/public/DisclosureBanner.tsx"), /useState\(true\)/);
  assert.match(source("client/src/index.css"), /html\.privacy-disclosure-dismissed \.privacy-disclosure\s*\{\s*display:\s*none/);
});

test("static 404 offers useful real routes and remains non-indexable and tracker-free", () => {
  const html=source("client/public/404.html");
  assert.match(html, /href="\/tools\/"/);
  assert.match(html, /href="\/guides\/ao3-to-epub\/"/);
  assert.match(html, /<meta name="robots" content="noindex, follow"/);
  assert.doesNotMatch(html, /<script|canonical/i);
  assert.match(html, /min-height:\s*44px/);
});

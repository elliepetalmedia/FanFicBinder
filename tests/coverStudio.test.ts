import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  COVER_STUDIO_SIZES, EMPTY_BOOK, defaultStudioDesign, getStudioArtworkPlacement,
  renderStudioCover, studioBookText, studioFieldError, studioFilename, studioPalette,
} from "../client/src/lib/coverStudio";
import { COVER_STUDIO_FAMILIES, COVER_TEMPLATES, type CoverStudioBox } from "../client/src/lib/coverStudioTemplates";
import { trackCoverStudioEvent } from "../client/src/lib/coverStudioAnalytics";

function overlap(a: CoverStudioBox, b: CoverStudioBox) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

test("the gallery covers six families with distinct artwork, safe layout regions, and valid palettes", () => {
  assert.equal(COVER_STUDIO_FAMILIES.length, 6);
  assert.equal(new Set(COVER_TEMPLATES.map(({ id }) => id)).size, 12);
  assert.equal(new Set(COVER_TEMPLATES.map(({ artStyle }) => artStyle)).size, 12);
  for (const family of COVER_STUDIO_FAMILIES) {
    assert.ok(COVER_TEMPLATES.filter((item) => item.family === family.id).length >= 2);
  }
  for (const template of COVER_TEMPLATES) {
    assert.ok(template.name && template.description && template.exampleTitle && template.fontPair.title && template.fontPair.secondary);
    const boxes = Object.values(template.textPlacement);
    if (template.imageBox) boxes.push(template.imageBox);
    for (const [index, box] of boxes.entries()) {
      assert.ok(box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0);
      assert.ok(box.x + box.width <= 800 && box.y + box.height <= 1200);
      assert.ok(boxes.slice(index + 1).every((other) => !overlap(box, other)), template.name);
    }
    assert.ok(template.palettes.length >= 2);
    template.palettes.forEach((_, palette) => {
      studioPalette(template, { ...defaultStudioDesign(template.id), palette });
    });
  }
});

test("unavailable palettes, malformed colors and low text contrast are rejected", () => {
  const template = COVER_TEMPLATES[0];
  const design = defaultStudioDesign(template.id);
  assert.throws(() => studioPalette(template, { ...design, palette: 99 }), /palette/);
  assert.throws(() => studioPalette(template, { ...design, accent: "rgb(0, 0, 0)" }), /hexadecimal/);
  assert.throws(() => studioPalette(template, { ...design, background: "#123456", primary: "#123456" }), /readable/);
  assert.equal(studioPalette(template, { ...design, accent: "#123456" }).accent, "#123456");
});

test("artwork Fit centers the full source, while Fill crops without changing aspect ratio", () => {
  const source = { width: 800, height: 400 };
  const box = { x: 100, y: 200, width: 200, height: 300 };
  assert.deepEqual(getStudioArtworkPlacement(source, box, "fit", 0, 0), {
    source: { x: 0, y: 0, width: 800, height: 400 },
    destination: { x: 100, y: 300, width: 200, height: 100 },
  });
  const left = getStudioArtworkPlacement(source, box, "fill", 0, 50);
  const right = getStudioArtworkPlacement(source, box, "fill", 100, 50);
  assert.equal(left.source.x, 0);
  assert.equal(right.source.x + right.source.width, 800);
  assert.ok(Math.abs(right.source.width / right.source.height - box.width / box.height) < 0.00001);
  assert.deepEqual(right.destination, box);
});

test("formats use safe filenames and output presets keep a 2:3 ratio", () => {
  assert.equal(studioFilename("../../CON: dusk? <3", "image/jpeg"), "con-dusk-3-cover.jpg");
  assert.equal(studioFilename(" 星の物語 ", "image/png"), "星の物語-cover.png");
  assert.equal(studioFilename("🚀", "image/png"), "book-cover.png");
  assert.match(studioFilename("a".repeat(300), "image/jpeg"), /^a{56}-cover\.jpg$/);
  assert.deepEqual(Object.values(COVER_STUDIO_SIZES), [
    { width: 800, height: 1200 }, { width: 1200, height: 1800 }, { width: 1600, height: 2400 },
  ]);
});

const { document } = new JSDOM().window;

function recordedCanvas() {
  const recorded: { text: string; x: number; y: number; font: string; direction: string }[] = [];
  const context = new Proxy({
    canvas: { ownerDocument: document },
    font: "",
    direction: "",
    letterSpacing: "",
    measureText(text: string) {
      const size = Number(this.font.match(/(\d+)px/)?.[1] ?? "20");
      return { width: Array.from(text).length * size * 0.5, actualBoundingBoxAscent: size * 0.75, actualBoundingBoxDescent: size * 0.2 };
    },
    fillText(text: string, x: number, y: number) { recorded.push({ text, x, y, font: this.font, direction: this.direction }); },
    createRadialGradient() { return { addColorStop: () => {} }; },
  }, { get: (target, key, receiver) => Reflect.get(target, key, receiver) ?? (() => {}) });
  const canvas = { width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement;
  return { recorded, canvas };
}

test("all templates render title-only covers and keep logical placement across resolutions", () => {
  for (const template of COVER_TEMPLATES) {
    const small = recordedCanvas();
    const large = recordedCanvas();
    const book = { ...EMPTY_BOOK, title: template.exampleTitle };
    const design = defaultStudioDesign(template.id);
    renderStudioCover(small.canvas, book, design, 520);
    renderStudioCover(large.canvas, book, design, 1600);
    assert.equal(small.canvas.height, 780);
    assert.equal(large.canvas.height, 2400);
    assert.equal(small.recorded.map(({ text }) => text).join(" "), book.title);
    assert.deepEqual(small.recorded, large.recorded);
    for (const { y } of large.recorded) {
      const area = template.textPlacement.title;
      assert.ok(y > area.y && y < area.y + area.height);
    }
  }
});

test("multilingual and multiline titles are kept intact and overflowing text produces an actionable error", () => {
  const canvas = recordedCanvas();
  const design = defaultStudioDesign();
  renderStudioCover(canvas.canvas, { ...EMPTY_BOOK, title: "أرشيف النجوم ✦\n星の物語" }, design, 800);
  assert.equal(canvas.recorded.map(({ text }) => text).join(" "), "أرشيف النجوم ✦ 星の物語");
  assert.equal(canvas.recorded.at(-1)?.text, "星の物語");
  assert.equal(canvas.recorded.at(-1)?.direction, "ltr");
  assert.ok(canvas.recorded.slice(0, -1).every(({ direction }) => direction === "rtl"));
  assert.throws(() => renderStudioCover(canvas.canvas, { ...EMPTY_BOOK, title: "Wide words ".repeat(33) }, design, 800), /shorten/i);
});

test("wrapped digits and punctuation keep their explicit paragraph's direction", () => {
  const canvas = recordedCanvas();
  renderStudioCover(canvas.canvas, { ...EMPTY_BOOK, title: "(أرشيف) 12345678 98765432!\n(2026) English text" }, defaultStudioDesign(), 800);
  const split = canvas.recorded.findIndex(({ text }) => text.includes("2026"));
  assert.ok(split > 1);
  assert.ok(canvas.recorded.slice(0, split).every(({ direction }) => direction === "rtl"));
  assert.ok(canvas.recorded.slice(split).every(({ direction }) => direction === "ltr"));
});

test("leading weak characters and directional marks follow HTML first-strong direction", () => {
  for (const [title, direction] of [
    ["(123) שלום next", "rtl"],
    ["(123) next שלום", "ltr"],
    ["\u200E שלום", "ltr"],
    ["\u200F Latin", "rtl"],
    ["(123) !", "ltr"],
  ]) {
    const { canvas, recorded } = recordedCanvas();
    renderStudioCover(canvas, { ...EMPTY_BOOK, title }, defaultStudioDesign(), 800);
    assert.ok(recorded.length);
    assert.ok(recorded.every((line) => line.direction === direction), title);
  }
});

test("raw field limits count Unicode code points and whitespace before filtering hidden text", () => {
  assert.equal(studioFieldError("✨😀".repeat(200)), null);
  assert.match(studioFieldError("✨😀".repeat(200) + " ") ?? "", /400 Unicode/);
  assert.match(studioFieldError("a\u0000") ?? "", /control characters/);
  for (const field of Object.keys(EMPTY_BOOK)) {
    const book = { ...EMPTY_BOOK, title: "Cover", [field]: " ".repeat(401) };
    const hidden = ["subtitle", "author", "series", "tagline"] as const;
    assert.throws(() => renderStudioCover(recordedCanvas().canvas, book, { ...defaultStudioDesign(), hidden }, 800), /400 Unicode/);
  }
});

test("visibility filters and series edits preserve entered book data and the selected design", () => {
  const design = { ...defaultStudioDesign(), hidden: ["author", "tagline"] as const };
  const book = { ...EMPTY_BOOK, title: "First", series: "Lunar Works", volume: "I", author: "A & B", tagline: "A private line" };
  assert.deepEqual(studioBookText(book, design.hidden), {
    title: "First", subtitle: "", series: "Lunar Works · Vol. I", author: "", tagline: "",
  });
  assert.equal(studioBookText({ ...book, title: "Second", volume: "II" }, design.hidden).series, "Lunar Works · Vol. II");
  assert.equal(studioBookText(book, []).author, "A & B");
  const switched = defaultStudioDesign(COVER_TEMPLATES[1].id);
  assert.equal(studioBookText(book, switched.hidden).title, book.title);
});

test("analytics sends only the fixed event and canonical location, and tolerates blocked tracking", () => {
  const calls: unknown[][] = [];
  const analytics = { gtag: (...args: unknown[]) => calls.push(args) };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: analytics,
  });
  try {
    trackCoverStudioEvent("cover_studio_design_generated");
    assert.deepEqual(calls, [["event", "cover_studio_design_generated", {
      send_to: "G-JSR0ENQPEY", page_location: "https://fanficbinder.com/tools/cover-studio/", page_referrer: "",
    }]]);
    analytics.gtag = () => { throw new Error("blocked"); };
    assert.doesNotThrow(() => trackCoverStudioEvent("cover_studio_image_download_requested"));
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});

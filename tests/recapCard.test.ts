import assert from "node:assert/strict";
import {
  canvasToPngBlob,
  fitRecapText,
  getRecapContrastRatio,
  getRecapPngFilename,
  RECAP_FORMATS,
  RECAP_THEMES,
  renderRecapCard,
  type RecapCardModel,
  wrapRecapText,
} from "../client/src/lib/recapCard";

function countGraphemes(text: string): number {
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)).length;
}

function mockCanvas() {
  let drawCalls = 0;
  let clearCalls = 0;
  const target: Record<string, unknown> = { font: "16px Arial" };
  const context = new Proxy(target as unknown as CanvasRenderingContext2D, {
    get(current, property, receiver) {
      if (property === "measureText") {
        return (text: string) => {
          const fontSize = Number.parseFloat(String(current.font).match(/([\d.]+)px/)?.[1] ?? "16");
          const width = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)).reduce(
            (total, part) => total + (part.segment.codePointAt(0)! > 0x2e7f ? 1 : 0.56) * fontSize,
            0,
          );
          return { width } as TextMetrics;
        };
      }
      if (property === "clearRect") {
        return () => {
          clearCalls += 1;
        };
      }
      const value = Reflect.get(current, property, receiver);
      if (typeof value === "function") return value;
      return (..._args: unknown[]) => {
        drawCalls += 1;
        return undefined;
      };
    },
    set(current, property, value, receiver) {
      return Reflect.set(current, property, value, receiver);
    },
  });

  const canvas = {
    width: 320,
    height: 240,
    getContext: (kind: string) => (kind === "2d" ? context : null),
    toBlob: (callback: BlobCallback, mimeType: string) => {
      assert.equal(mimeType, "image/png");
      queueMicrotask(() => callback(new Blob(["png"], { type: "image/png" })));
    },
  } as unknown as HTMLCanvasElement;

  return {
    canvas,
    drawCalls: () => drawCalls,
    clearCalls: () => clearCalls,
  };
}

function makeStats(count: number): RecapCardModel["stats"] {
  return Array.from({ length: count }, (_, index) => ({
    id: `stat-${index + 1}`,
    label: ["Stories finished", "Words read", "Fandoms explored", "Chapters read", "Estimated reading time", "Reference novel equivalents", "Average words per story", "Printed pages estimated"][index],
    value: ["127", "8.4 million", "14", "630", "about 69 days, 10 hours and 40 minutes", "105 reference novels", "66,142 words", "28,000–33,600"][index],
  }));
}

export async function runRecapCardTests(): Promise<void> {
  assert.deepEqual(RECAP_THEMES.map((theme) => theme.id), ["academia", "romantic", "literary", "celestial"]);
  assert.equal(RECAP_FORMATS.square.width, 1080);
  assert.equal(RECAP_FORMATS.square.height, 1080);
  assert.equal(RECAP_FORMATS.vertical.width, 1080);
  assert.equal(RECAP_FORMATS.vertical.height, 1920);
  for (const theme of RECAP_THEMES) {
    assert.ok(getRecapContrastRatio(theme.foreground, theme.background) >= 4.5);
    assert.ok(getRecapContrastRatio(theme.foreground, theme.surface) >= 4.5);
    assert.ok(getRecapContrastRatio(theme.muted, theme.background) >= 4.5);
    assert.ok(getRecapContrastRatio(theme.muted, theme.surface) >= 4.5);
    assert.ok(getRecapContrastRatio(theme.accent, theme.background) >= 4.5);
    assert.ok(getRecapContrastRatio(theme.accent, theme.surface) >= 4.5);
  }

  assert.deepEqual(wrapRecapText("moonlit tale beyond", 10, (text) => countGraphemes(text)), ["moonlit", "tale", "beyond"]);
  assert.deepEqual(wrapRecapText("紙紙紙紙", 2, (text) => countGraphemes(text)), ["紙紙", "紙紙"]);
  assert.deepEqual(wrapRecapText("👩‍🚀✨", 1, (text) => countGraphemes(text)), ["👩‍🚀", "✨"]);

  const fitted = fitRecapText("a rather long moonlit story", {
    width: 136,
    maxLines: 2,
    minFontSize: 10,
    maxFontSize: 20,
    measure: (text, size) => countGraphemes(text) * size * 0.56,
  });
  assert.ok(fitted.fontSize >= 10 && fitted.fontSize <= 20);
  assert.ok(fitted.lines.length <= 2);
  assert.equal(fitted.lines.join(" "), "a rather long moonlit story");
  assert.throws(
    () => fitRecapText("too wide", { width: 1, maxLines: 1, minFontSize: 10, maxFontSize: 12, measure: (_text, size) => size }),
    /does not fit this card at a readable size/i,
  );

  const segmenterDescriptor = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
  try {
    Object.defineProperty(Intl, "Segmenter", { configurable: true, writable: true, value: undefined });
    const joinedEmoji = "👩‍🚀";
    const combiningCharacter = "e\u0301";
    const joinedText = `${joinedEmoji}${combiningCharacter}`;
    const clusterWidth = (text: string) => (text === joinedEmoji || text === combiningCharacter ? 1 : 2);
    assert.deepEqual(wrapRecapText(joinedText, 1, clusterWidth), [joinedEmoji, combiningCharacter]);
    const fallbackFit = fitRecapText(joinedText, {
      width: 1,
      maxLines: 2,
      minFontSize: 10,
      maxFontSize: 12,
      measure: (text, fontSize) => clusterWidth(text) * (fontSize / 10),
    });
    assert.deepEqual(fallbackFit.lines, [joinedEmoji, combiningCharacter]);
    assert.equal(fallbackFit.fontSize, 10);
  } finally {
    if (segmenterDescriptor) Object.defineProperty(Intl, "Segmenter", segmenterDescriptor);
    else Reflect.deleteProperty(Intl, "Segmenter");
  }

  for (const theme of RECAP_THEMES) {
    for (const formatId of ["square", "vertical"] as const) {
      const { canvas, drawCalls } = mockCanvas();
      const model: RecapCardModel = {
        heading: "🌙 A Year in Stories 🌙",
        periodLabel: "January 1, 2026 – December 31, 2026",
        stats: makeStats(8),
        example: true,
      };
      renderRecapCard(canvas, model, theme.id, formatId);
      assert.equal(canvas.width, RECAP_FORMATS[formatId].width);
      assert.equal(canvas.height, RECAP_FORMATS[formatId].height);
      assert.ok(drawCalls() > 0);
    }
  }

  const longPersonalValue = "月刊読書記録".repeat(12);
  const longHeading = "✨".repeat(80);
  const longCard = mockCanvas();
  renderRecapCard(
    longCard.canvas,
    {
      heading: longHeading,
      periodLabel: "January 1, 2026 – December 31, 2026",
      stats: [{ id: "milestone", label: "Personal reading milestone", value: longPersonalValue }],
      example: false,
    },
    "literary",
    "square",
  );
  assert.equal(countGraphemes(longHeading), 80);
  assert.equal(countGraphemes(longPersonalValue), 72);

  assert.equal(getRecapPngFilename("square"), "fanficbinder-reading-recap-square.png");
  assert.equal(getRecapPngFilename("vertical"), "fanficbinder-reading-recap-vertical.png");
  assert.doesNotMatch(getRecapPngFilename("square"), /fandom|pairing|trope|heading/i);

  const exported = mockCanvas();
  renderRecapCard(exported.canvas, { heading: "Reading recap", periodLabel: "All time", stats: makeStats(1), example: false }, "celestial", "square");
  const png = await canvasToPngBlob(exported.canvas);
  assert.equal(png.type, "image/png");
  await assert.rejects(canvasToPngBlob({ width: 2, height: 2, toBlob() {} } as unknown as HTMLCanvasElement), /unsupported dimensions/i);

  const invalidCanvas = mockCanvas();
  assert.throws(
    () => renderRecapCard(invalidCanvas.canvas, { heading: "Private", periodLabel: "All time", stats: [], example: false }, "literary", "square"),
    /between one and eight statistics/i,
  );
  assert.throws(
    () => renderRecapCard(mockCanvas().canvas, { heading: "Private", periodLabel: "All time", stats: makeStats(1), example: false }, "literary", "square", "#ffffff"),
    /accessible contrast/i,
  );

  const doesNotFit = mockCanvas();
  assert.throws(
    () => renderRecapCard(
      doesNotFit.canvas,
      { heading: "Reading recap", periodLabel: "All time", stats: [{ id: "long", label: "Reading notes", value: "one\ntwo\nthree\nfour\nfive\nsix\nseven" }], example: false },
      "literary",
      "square",
    ),
    /does not fit this card at a readable size/i,
  );
  assert.equal(doesNotFit.clearCalls(), 1, "a failed layout leaves no partial card on the preview canvas");
}

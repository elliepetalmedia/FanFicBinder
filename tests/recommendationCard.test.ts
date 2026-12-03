import assert from "node:assert/strict";
import {
  getRecommendationPngFilename,
  RECOMMENDATION_FORMATS,
  RECOMMENDATION_PALETTES,
  RECOMMENDATION_TEMPLATES,
  recommendationCanvasToPngBlob,
  renderRecommendationCard,
  type RecommendationCardModel,
} from "../client/src/lib/recommendationCard";

function mockCanvas() {
  let calls = 0, clears = 0;
  const lines: Array<{ text: string; y: number; size: number }> = [];
  const state: Record<string, unknown> = { font: "16px Arial" };
  const ctx = new Proxy(state as unknown as CanvasRenderingContext2D, {
    get(target, key, receiver) {
      if (key === "measureText") return (text: string) => ({ width: Array.from(text).length * Number.parseFloat(String(target.font).match(/([\d.]+)px/)?.[1] ?? "16") * .52 } as TextMetrics);
      if (key === "clearRect") return () => { clears++; };
      if (key === "fillText") return (text: string, _x: number, y: number) => {
        lines.push({ text, y, size: Number.parseFloat(String(target.font).match(/([\d.]+)px/)?.[1] ?? "16") });
      };
      const value = Reflect.get(target, key, receiver);
      return typeof value === "function" ? value : (..._args: unknown[]) => { calls++; };
    },
    set(target, key, value, receiver) { return Reflect.set(target, key, value, receiver); },
  });
  const canvas = { width: 10, height: 10, getContext: () => ctx, toBlob: (callback: BlobCallback) => queueMicrotask(() => callback(new Blob(["png"], { type: "image/png" }))) } as unknown as HTMLCanvasElement;
  return { canvas, lines, calls: () => calls, clears: () => clears };
}

function model(overrides: Partial<RecommendationCardModel> = {}): RecommendationCardModel {
  return { title: "The Moonlit Archive", author: "Aster Vale", details: [{ label: "Status", value: "Complete" }, { label: "Fandom", value: "Original fiction" }], badges: ["slow burn", "found family"], review: "A warm, character-led story about finding home.", sourceUrl: "https://example.com/story", ...overrides };
}

export async function runRecommendationCardTests(): Promise<void> {
  assert.deepEqual(RECOMMENDATION_TEMPLATES.map((template) => template.id), ["minimalist", "academia", "romantic", "editorial", "readingRec"]);
  assert.deepEqual(Object.values(RECOMMENDATION_FORMATS).map(({ width, height }) => [width, height]), [[1080,1080],[1080,1350],[1080,1920]]);
  for (const palette of RECOMMENDATION_PALETTES) {
    const sample = mockCanvas();
    for (const template of RECOMMENDATION_TEMPLATES) for (const format of Object.keys(RECOMMENDATION_FORMATS) as (keyof typeof RECOMMENDATION_FORMATS)[]) {
      renderRecommendationCard(sample.canvas, model({ example: true }), template.id, format, palette.id);
      assert.equal(sample.canvas.width, RECOMMENDATION_FORMATS[format].width);
      assert.equal(sample.canvas.height, RECOMMENDATION_FORMATS[format].height);
    }
    assert.ok(sample.calls() > 0);
  }
  const minimal = mockCanvas();
  renderRecommendationCard(minimal.canvas, model({ author: undefined, details: [], badges: [], review: undefined, sourceUrl: undefined }), "minimalist", "square");
  const maxInfo = mockCanvas();
  renderRecommendationCard(maxInfo.canvas, model({
    details: Array.from({ length: 12 }, (_, i) => ({ label: `Detail ${i + 1}`, value: `Value ${i + 1}` })),
    badges: Array.from({ length: 12 }, (_, i) => `tag ${i}`),
    review: "A short review.\nA second paragraph.",
    example: true,
  }), "editorial", "vertical");
  assert.ok(maxInfo.lines.some(({ text }) => text === "Value 12"));
  const denseLink = mockCanvas();
  renderRecommendationCard(denseLink.canvas, model({
    title: "A very long title that needs several lines at its natural size with a little more text",
    sourceUrl: `https://example.com/story/${"long-path".repeat(22)}`,
  }), "minimalist", "vertical");
  const credit = denseLink.lines.find(({ text }) => text.includes("Made with FanFicBinder"));
  assert.ok(credit);
  assert.ok(denseLink.lines.slice(0, -1).every(({ y, size }) => y + size < credit.y), JSON.stringify(denseLink.lines));
  const titleLines = denseLink.lines.filter(({ size }) => size > 40);
  assert.ok(titleLines.length >= 2);
  assert.ok(titleLines.slice(1).every((line, index) => line.y - titleLines[index].y >= titleLines[index].size));
  assert.throws(() => renderRecommendationCard(mockCanvas().canvas, model({ title: "" }), "minimalist", "square"), /story title/i);
  assert.throws(() => renderRecommendationCard(mockCanvas().canvas, model({ sourceUrl: "javascript:alert(1)" }), "minimalist", "square"), /HTTP or HTTPS/i);
  assert.throws(() => renderRecommendationCard(mockCanvas().canvas, model({ sourceUrl: "https://user:pass@example.com" }), "minimalist", "square"), /credentials/i);
  assert.throws(() => renderRecommendationCard(mockCanvas().canvas, model({ title: "x\u0000" }), "minimalist", "square"), /control characters/i);
  assert.throws(() => renderRecommendationCard(mockCanvas().canvas, model(), "minimalist", "square", "paper", "#ffffff"), /accessible contrast/i);
  const failed = mockCanvas();
  assert.throws(() => renderRecommendationCard(failed.canvas, model({ review: "A review. ".repeat(90) }), "minimalist", "square"), /Shorten|does not fit/i);
  assert.equal(failed.clears(), 1);
  assert.equal(getRecommendationPngFilename("portrait"), "fanficbinder-recommendation-portrait.png");
  const pngCanvas = mockCanvas();
  renderRecommendationCard(pngCanvas.canvas, model(), "academia", "portrait");
  assert.equal((await recommendationCanvasToPngBlob(pngCanvas.canvas)).type, "image/png");
  await assert.rejects(recommendationCanvasToPngBlob({ width: 2, height: 2, toBlob() {} } as unknown as HTMLCanvasElement), /unsupported dimensions/i);
}



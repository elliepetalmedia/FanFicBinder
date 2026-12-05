import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import test, { after } from "node:test";
import { MetadataPanel } from "../client/src/components/home/MetadataPanel";
import { KofiButton } from "../client/src/components/home/KofiButton";

const { window } = new JSDOM("", { url: "https://example.test/" });
Object.defineProperties(globalThis, {
  window: { configurable: true, value: window },
  document: { configurable: true, value: window.document },
  HTMLElement: { configurable: true, value: window.HTMLElement },
  Element: { configurable: true, value: window.Element },
  MouseEvent: { configurable: true, value: window.MouseEvent },
  React: { configurable: true, value: React },
  IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
});
after(() => window.close());

function relativeLuminance(red: number, green: number, blue: number): number {
  const linear = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

function contrast(first: [number, number, number], second: [number, number, number]): number {
  const values = [relativeLuminance(...first), relativeLuminance(...second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function hsl(hue: number, saturation: number, lightness: number): [number, number, number] {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const section = hue / 60;
  const secondary = chroma * (1 - Math.abs(section % 2 - 1));
  const rgb = section < 1 ? [chroma, secondary, 0]
    : section < 2 ? [secondary, chroma, 0]
      : section < 3 ? [0, chroma, secondary]
        : section < 4 ? [0, secondary, chroma]
          : section < 5 ? [secondary, 0, chroma]
            : [chroma, 0, secondary];
  const offset = lightness - chroma / 2;
  return rgb.map((value) => Math.round((value + offset) * 255)) as [number, number, number];
}

test("cover upload stays visibly focusable and cover removal is visible and operable", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let uploadCount = 0;
  let removeCount = 0;
  const props = {
    bookTitle: "Story",
    authorName: "Author",
    language: "",
    coverPreview: null as string | null,
    isCoverProcessing: false,
    onBookTitleChange: () => undefined,
    onAuthorNameChange: () => undefined,
    onLanguageChange: () => undefined,
    onCoverUpload: () => { uploadCount += 1; },
    onRemoveCover: () => { removeCount += 1; },
  };

  await act(async () => root.render(<MetadataPanel {...props} />));
  const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
  const label = container.querySelector<HTMLLabelElement>('label[for="cover-image"]')!;
  assert.equal(input.id, "cover-image");
  assert.equal(input.tabIndex, 0);
  assert.match(input.className, /peer sr-only/);
  assert.match(label.className, /peer-focus-visible:outline/);
  input.focus();
  assert.equal(document.activeElement, input);
  Object.defineProperty(input, "files", { configurable: true, value: [new window.File(["image"], "cover.png", { type: "image/png" })] });
  await act(async () => input.dispatchEvent(new window.Event("change", { bubbles: true })));
  assert.equal(uploadCount, 1);

  await act(async () => root.render(<MetadataPanel {...props} coverPreview="blob:cover" />));
  const removeButton = container.querySelector<HTMLButtonElement>('button[aria-label="Remove cover image"]')!;
  assert.match(removeButton.textContent ?? "", /Remove cover/);
  assert.doesNotMatch(removeButton.className, /opacity-0|group-hover/);
  await act(async () => removeButton.dispatchEvent(new window.MouseEvent("click", { bubbles: true })));
  assert.equal(removeCount, 1);
  await act(async () => root.unmount());
  container.remove();
});

test("destructive and Ko-fi fallback text colors meet WCAG AA contrast", () => {
  const css = renderToStaticMarkup(<KofiButton />);
  assert.match(css, /bg-\[#ff7a14\]/);
  assert.match(css, /text-\[#1c1c1e\]/);
  assert.ok(contrast([255, 122, 20], [28, 28, 30]) >= 4.5);

  const theme = fs.readFileSync(path.resolve("client/src/index.css"), "utf8");
  const readToken = (name: string) => {
    const match = theme.match(new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`));
    assert.ok(match, `missing ${name} theme token`);
    return hsl(Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100);
  };
  const destructiveBackground = readToken("destructive");
  const destructiveForeground = readToken("destructive-foreground");
  const darkSurface = readToken("background");
  assert.ok(contrast(destructiveBackground, destructiveForeground) >= 4.5);
  assert.ok(contrast(destructiveBackground, darkSurface) >= 4.5);
});

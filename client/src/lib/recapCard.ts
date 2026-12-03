import { splitRecapGraphemes as graphemes } from "./recapText";

/** Browser-native, deterministic rendering for FanFicBinder recap cards. */

export interface RecapCardStat {
  id: string;
  label: string;
  value: string;
}

export interface RecapCardModel {
  heading: string;
  periodLabel: string;
  stats: readonly RecapCardStat[];
  example: boolean;
}

export const RECAP_THEMES = [
  {
    id: "academia",
    name: "Dark Academia",
    description: "A midnight reading room with warm parchment lettering and hand-drawn botanicals.",
    background: "#171b18",
    surface: "#222922",
    foreground: "#f1eadb",
    muted: "#c8c0ae",
    accent: "#d7b66e",
    line: "#786d51",
  },
  {
    id: "romantic",
    name: "Romantic Fantasy",
    description: "A plum-toned storybook framed with fine arches, petals, and starlight.",
    background: "#2b2031",
    surface: "#3b2c43",
    foreground: "#f8edf0",
    muted: "#d7c5d2",
    accent: "#edb0c6",
    line: "#8d708b",
  },
  {
    id: "literary",
    name: "Minimalist Literary",
    description: "Quiet cream paper, ink-dark type, and the spare marks of a favorite book.",
    background: "#f3eee3",
    surface: "#e8dfcf",
    foreground: "#292923",
    muted: "#5f5b51",
    accent: "#8b4338",
    line: "#b9ad99",
  },
  {
    id: "celestial",
    name: "Celestial",
    description: "A deep blue night sky crossed by quiet orbital lines and golden stars.",
    background: "#151d3b",
    surface: "#202a4c",
    foreground: "#f0f2ff",
    muted: "#c7cce5",
    accent: "#edd17b",
    line: "#66729c",
  },
] as const;

export type RecapThemeId = (typeof RECAP_THEMES)[number]["id"];

export const RECAP_FORMATS = {
  square: { width: 1080, height: 1080, label: "Square · 1080 × 1080" },
  vertical: { width: 1080, height: 1920, label: "Vertical · 1080 × 1920" },
} as const;

export type RecapFormatId = keyof typeof RECAP_FORMATS;

const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = 'Arial, "Helvetica Neue", sans-serif';
const MAX_HEADING_GRAPHEMES = 80;
const MAX_PERIOD_GRAPHEMES = 60;
const MAX_STAT_LABEL_GRAPHEMES = 60;
const MAX_STAT_VALUE_GRAPHEMES = 100;
const MIN_ACCENT_CONTRAST = 4.5;

type TextMeasure = (text: string) => number;

export interface FitRecapTextOptions {
  width: number;
  maxLines: number;
  minFontSize: number;
  maxFontSize: number;
  measure: (text: string, fontSize: number) => number;
}

export interface FitRecapTextResult {
  fontSize: number;
  lines: string[];
}

class RecapTextTooWideError extends RangeError {
  constructor() {
    super("A text grapheme is wider than the available card area.");
  }
}

/**
 * Wrap text at word boundaries and then at grapheme boundaries for long words
 * and scripts without spaces. It never drops text.
 */
export function wrapRecapText(text: string, maxWidth: number, measureText: TextMeasure): string[] {
  if (typeof text !== "string") throw new TypeError("Recap text must be a string.");
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) throw new RangeError("Text width must be positive.");
  if (typeof measureText !== "function") throw new TypeError("A text measurement function is required.");

  const fits = (candidate: string) => {
    const width = measureText(candidate);
    if (!Number.isFinite(width) || width < 0) throw new RangeError("Text measurement must return a finite, non-negative width.");
    return width <= maxWidth + 0.01;
  };

  const output: string[] = [];
  const paragraphs = text.replace(/\r\n?/g, "\n").split("\n");
  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      output.push("");
      continue;
    }

    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (fits(candidate)) {
        line = candidate;
        continue;
      }

      if (line) {
        output.push(line);
        line = "";
      }

      if (fits(word)) {
        line = word;
        continue;
      }

      for (const part of graphemes(word)) {
        const piece = line + part;
        if (fits(piece)) {
          line = piece;
        } else {
          if (!line) throw new RecapTextTooWideError();
          output.push(line);
          line = part;
          if (!fits(line)) throw new RecapTextTooWideError();
        }
      }
    }
    output.push(line);
  }

  return output.length > 0 ? output : [""];
}

/** Select the largest whole-pixel font size that fits without truncation. */
export function fitRecapText(text: string, options: FitRecapTextOptions): FitRecapTextResult {
  const { width, maxLines, minFontSize, maxFontSize, measure } = options;
  if (!Number.isFinite(width) || width <= 0) throw new RangeError("Text width must be positive.");
  if (!Number.isInteger(maxLines) || maxLines < 1) throw new RangeError("At least one text line must be available.");
  if (!Number.isInteger(minFontSize) || !Number.isInteger(maxFontSize) || minFontSize < 1 || maxFontSize < minFontSize) {
    throw new RangeError("Font size limits are invalid.");
  }
  if (typeof measure !== "function") throw new TypeError("A text measurement function is required.");

  for (let fontSize = maxFontSize; fontSize >= minFontSize; fontSize -= 1) {
    try {
      const lines = wrapRecapText(text, width, (line) => measure(line, fontSize));
      if (lines.length <= maxLines) return { fontSize, lines };
    } catch (error) {
      if (!(error instanceof RecapTextTooWideError)) throw error;
    }
  }

  throw new RangeError("Recap text does not fit this card at a readable size. Shorten the heading or statistic and try again.");
}

/** WCAG relative-luminance contrast ratio for two six-digit hex colors. */
export function getRecapContrastRatio(first: string, second: string): number {
  const luminance = (hex: string) => {
    if (!/^#[\da-f]{6}$/i.test(hex)) throw new RangeError("Colors must use six-digit hexadecimal notation.");
    const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
    const [red, green, blue] = channels.map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const firstLuminance = luminance(first);
  const secondLuminance = luminance(second);
  const lighter = Math.max(firstLuminance, secondLuminance);
  const darker = Math.min(firstLuminance, secondLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function themeFor(themeId: RecapThemeId) {
  const theme = RECAP_THEMES.find((candidate) => candidate.id === themeId);
  if (!theme) throw new RangeError("Choose one of the available recap themes.");
  return theme;
}

function validateModel(model: RecapCardModel): void {
  if (!model || typeof model !== "object" || typeof model.heading !== "string" || typeof model.periodLabel !== "string") {
    throw new RangeError("Recap details are incomplete. Check the heading and reading period.");
  }
  if (typeof model.example !== "boolean" || !Array.isArray(model.stats) || model.stats.length < 1 || model.stats.length > 8) {
    throw new RangeError("Choose between one and eight statistics for the recap card.");
  }
  if (graphemes(model.heading).length > MAX_HEADING_GRAPHEMES || graphemes(model.periodLabel).length > MAX_PERIOD_GRAPHEMES) {
    throw new RangeError("Shorten the heading or reading period to fit the recap card.");
  }

  const ids = new Set<string>();
  for (const stat of model.stats) {
    if (!stat || typeof stat.id !== "string" || !stat.id || typeof stat.label !== "string" || typeof stat.value !== "string") {
      throw new RangeError("Recap statistics need a label and value.");
    }
    if (ids.has(stat.id)) throw new RangeError("Recap statistics must have unique identifiers.");
    ids.add(stat.id);
    if (!stat.label.trim() || !stat.value.trim()) throw new RangeError("Recap statistics need a label and value.");
    if (graphemes(stat.label).length > MAX_STAT_LABEL_GRAPHEMES || graphemes(stat.value).length > MAX_STAT_VALUE_GRAPHEMES) {
      throw new RangeError("Shorten a statistic label or value to fit the recap card.");
    }
  }
}

function parseAccent(accent: string | undefined, theme: (typeof RECAP_THEMES)[number]): string {
  const selected = accent ?? theme.accent;
  if (typeof selected !== "string" || !/^#[\da-f]{6}$/i.test(selected)) {
    throw new RangeError("Accent colors must use six-digit hexadecimal notation.");
  }
  if (
    getRecapContrastRatio(selected, theme.background) < MIN_ACCENT_CONTRAST ||
    getRecapContrastRatio(selected, theme.surface) < MIN_ACCENT_CONTRAST
  ) {
    throw new RangeError("Choose an accent color with accessible contrast against this theme.");
  }
  return selected;
}

function fontString(size: number, family: string, weight = 400): string {
  return `${weight} ${size}px ${family}`;
}

function fitCanvasText(
  context: CanvasRenderingContext2D,
  text: string,
  width: number,
  maxLines: number,
  minFontSize: number,
  maxFontSize: number,
  family: string,
  weight = 400,
): FitRecapTextResult {
  return fitRecapText(text, {
    width,
    maxLines,
    minFontSize,
    maxFontSize,
    measure: (line, size) => {
      context.font = fontString(size, family, weight);
      return context.measureText(line).width;
    },
  });
}

function drawLines(
  context: CanvasRenderingContext2D,
  lines: readonly string[],
  centerX: number,
  top: number,
  lineHeight: number,
  font: string,
  color: string,
): number {
  context.font = font;
  context.fillStyle = color;
  context.textAlign = "center";
  context.textBaseline = "top";
  lines.forEach((line, index) => context.fillText(line, centerX, top + index * lineHeight));
  return top + lines.length * lineHeight;
}

function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function drawLeaf(context: CanvasRenderingContext2D, x: number, y: number, angle: number, size: number, color: string): void {
  context.save();
  context.translate(x, y);
  context.rotate(angle);
  context.beginPath();
  context.moveTo(0, 0);
  context.bezierCurveTo(size * 0.45, -size * 0.55, size * 1.1, -size * 0.48, size * 1.2, 0);
  context.bezierCurveTo(size * 0.75, size * 0.45, size * 0.3, size * 0.38, 0, 0);
  context.strokeStyle = color;
  context.lineWidth = 1.4;
  context.stroke();
  context.beginPath();
  context.moveTo(0, 0);
  context.lineTo(size, 0);
  context.stroke();
  context.restore();
}

function drawSprig(context: CanvasRenderingContext2D, x: number, y: number, scale: number, color: string): void {
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);
  context.beginPath();
  context.moveTo(0, 80);
  context.bezierCurveTo(12, 58, -12, 34, 0, 0);
  context.strokeStyle = color;
  context.lineWidth = 1.5;
  context.stroke();
  drawLeaf(context, 0, 61, -0.95, 15, color);
  drawLeaf(context, -2, 43, 0.1, 14, color);
  drawLeaf(context, -1, 26, -0.9, 12, color);
  context.restore();
}

function drawStar(context: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  context.beginPath();
  context.moveTo(x, y - radius);
  context.lineTo(x + radius * 0.24, y - radius * 0.24);
  context.lineTo(x + radius, y);
  context.lineTo(x + radius * 0.24, y + radius * 0.24);
  context.lineTo(x, y + radius);
  context.lineTo(x - radius * 0.24, y + radius * 0.24);
  context.lineTo(x - radius, y);
  context.lineTo(x - radius * 0.24, y - radius * 0.24);
  context.closePath();
  context.fillStyle = color;
  context.fill();
}

function drawRosette(context: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  context.save();
  context.strokeStyle = color;
  context.lineWidth = 1.4;
  for (let petal = 0; petal < 6; petal += 1) {
    context.beginPath();
    context.ellipse(x, y - radius * 0.55, radius * 0.28, radius * 0.58, 0, 0, Math.PI * 2);
    context.stroke();
    context.translate(x, y);
    context.rotate(Math.PI / 3);
    context.translate(-x, -y);
  }
  context.beginPath();
  context.arc(x, y, radius * 0.16, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
  context.restore();
}

function drawBackground(context: CanvasRenderingContext2D, themeId: RecapThemeId, theme: (typeof RECAP_THEMES)[number], accent: string, width: number, height: number): void {
  context.fillStyle = theme.background;
  context.fillRect(0, 0, width, height);
  context.save();
  context.strokeStyle = theme.line;
  context.lineWidth = 1;
  context.globalAlpha = 0.7;

  if (themeId === "academia") {
    context.strokeRect(28, 28, width - 56, height - 56);
    context.strokeRect(38, 38, width - 76, height - 76);
    drawSprig(context, 52, 78, 0.95, accent);
    context.save();
    context.translate(width, 0);
    context.scale(-1, 1);
    drawSprig(context, 52, 78, 0.95, accent);
    context.restore();
    drawSprig(context, 52, height - 166, 0.8, theme.line);
    context.save();
    context.translate(width, 0);
    context.scale(-1, 1);
    drawSprig(context, 52, height - 166, 0.8, theme.line);
    context.restore();
  } else if (themeId === "romantic") {
    context.strokeRect(30, 30, width - 60, height - 60);
    context.strokeRect(42, 42, width - 84, height - 84);
    drawRosette(context, 54, 112, 13, accent);
    drawRosette(context, width - 54, 112, 13, accent);
    drawStar(context, 62, height - 78, 8, accent);
    drawStar(context, width - 62, height - 78, 8, accent);
  } else if (themeId === "literary") {
    context.strokeRect(28, 28, width - 56, height - 56);
    context.strokeRect(48, 48, width - 96, height - 96);
    context.beginPath();
    context.moveTo(84, 76);
    context.lineTo(84, height - 76);
    context.moveTo(96, 76);
    context.lineTo(96, height - 76);
    context.strokeStyle = theme.line;
    context.stroke();
    drawRosette(context, 73, 74, 10, accent);
    drawRosette(context, 73, height - 74, 10, accent);
  } else {
    context.strokeRect(28, 28, width - 56, height - 56);
    context.beginPath();
    context.ellipse(66, height * 0.46, 38, height * 0.33, -0.18, -1.22, 1.22);
    context.strokeStyle = theme.line;
    context.stroke();
    context.beginPath();
    context.ellipse(width - 66, height * 0.56, 38, height * 0.33, 0.18, Math.PI - 1.22, Math.PI + 1.22);
    context.strokeStyle = theme.line;
    context.stroke();
    const stars = [
      [0.08, 0.15, 5], [0.92, 0.15, 6], [0.08, 0.34, 4], [0.92, 0.38, 4],
      [0.08, 0.57, 5], [0.92, 0.63, 4], [0.08, 0.8, 5], [0.92, 0.82, 5],
      [0.15, 0.08, 3], [0.85, 0.08, 4], [0.15, 0.92, 4], [0.85, 0.92, 4],
    ] as const;
    for (const [x, y, radius] of stars) drawStar(context, width * x, height * y, radius, accent);
  }
  context.restore();
}

function drawHeader(
  context: CanvasRenderingContext2D,
  model: RecapCardModel,
  themeId: RecapThemeId,
  theme: (typeof RECAP_THEMES)[number],
  accent: string,
  width: number,
  formatId: RecapFormatId,
): number {
  const vertical = formatId === "vertical";
  const centerX = width / 2;
  const top = vertical ? 102 : 76;
  const heading = model.heading.trim() || "My reading recap";
  const category = model.example ? "EXAMPLE RECAP" : "A READING RECAP";

  context.font = fontString(20, SANS, 700);
  context.fillStyle = accent;
  context.textAlign = "center";
  context.textBaseline = "top";
  context.fillText(category, centerX, top);
  if (themeId === "celestial") drawStar(context, centerX - 116, top + 8, 5, accent);
  if (themeId === "academia") {
    const categoryHalfWidth = context.measureText(category).width / 2;
    context.beginPath();
    context.moveTo(centerX - categoryHalfWidth - 36, top + 12);
    context.lineTo(centerX - categoryHalfWidth - 14, top + 12);
    context.moveTo(centerX + categoryHalfWidth + 14, top + 12);
    context.lineTo(centerX + categoryHalfWidth + 36, top + 12);
    context.strokeStyle = theme.line;
    context.stroke();
  }

  const headingTop = top + 31;
  const headingFit = fitCanvasText(context, heading, width - 2 * (vertical ? 92 : 76), 3, 24, vertical ? 72 : 66, SERIF, 600);
  const headingLineHeight = headingFit.fontSize * 1.08;
  const headingBottom = drawLines(
    context,
    headingFit.lines,
    centerX,
    headingTop,
    headingLineHeight,
    fontString(headingFit.fontSize, SERIF, 600),
    theme.foreground,
  );

  const periodTop = headingBottom + (vertical ? 18 : 14);
  const periodFit = fitCanvasText(context, model.periodLabel, width - 2 * (vertical ? 96 : 82), 2, 20, 24, SANS, 500);
  const periodLineHeight = periodFit.fontSize * 1.18;
  const periodBottom = drawLines(
    context,
    periodFit.lines,
    centerX,
    periodTop,
    periodLineHeight,
    fontString(periodFit.fontSize, SANS, 500),
    theme.muted,
  );

  const dividerY = periodBottom + (vertical ? 33 : 27);
  context.beginPath();
  context.moveTo(width * 0.27, dividerY);
  context.lineTo(width * 0.73, dividerY);
  context.strokeStyle = theme.line;
  context.lineWidth = 1.1;
  context.stroke();
  if (themeId === "literary") {
    context.fillStyle = accent;
    context.fillRect(centerX - 4, dividerY - 3, 8, 8);
  } else if (themeId === "celestial") {
    drawStar(context, centerX, dividerY, 8, accent);
  } else if (themeId === "romantic") {
    drawRosette(context, centerX, dividerY, 10, accent);
  } else {
    context.beginPath();
    context.arc(centerX, dividerY, 4, 0, Math.PI * 2);
    context.fillStyle = accent;
    context.fill();
  }
  return dividerY + (vertical ? 38 : 31);
}

interface CardBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function drawStatPanel(
  context: CanvasRenderingContext2D,
  bounds: CardBounds,
  themeId: RecapThemeId,
  theme: (typeof RECAP_THEMES)[number],
  accent: string,
): void {
  const { x, y, width, height } = bounds;
  if (themeId === "literary") {
    context.beginPath();
    context.moveTo(x + 8, y + 4);
    context.lineTo(x + width - 8, y + 4);
    context.moveTo(x + 8, y + height - 4);
    context.lineTo(x + width - 8, y + height - 4);
    context.strokeStyle = theme.line;
    context.lineWidth = 1.3;
    context.stroke();
    context.fillStyle = accent;
    context.fillRect(x + 5, y + 1, 6, 6);
    context.fillRect(x + width - 11, y + height - 7, 6, 6);
    return;
  }

  roundedRect(context, x, y, width, height, themeId === "romantic" ? 22 : 9);
  context.fillStyle = theme.surface;
  context.fill();
  context.strokeStyle = themeId === "academia" ? theme.line : `${theme.line}`;
  context.lineWidth = themeId === "celestial" ? 1.1 : 1.35;
  context.stroke();

  if (themeId === "academia") {
    context.beginPath();
    context.moveTo(x + 22, y + 18);
    context.lineTo(x + 22, y + 42);
    context.moveTo(x + width - 22, y + height - 18);
    context.lineTo(x + width - 22, y + height - 42);
    context.strokeStyle = accent;
    context.stroke();
  } else if (themeId === "romantic") {
    context.beginPath();
    context.moveTo(x + width * 0.43, y + 2);
    context.quadraticCurveTo(x + width / 2, y + 9, x + width * 0.57, y + 2);
    context.strokeStyle = accent;
    context.lineWidth = 1.2;
    context.stroke();
  }
}

function statBounds(model: RecapCardModel, formatId: RecapFormatId, dataTop: number, dataBottom: number): CardBounds[] {
  const vertical = formatId === "vertical";
  const count = model.stats.length;
  const oneColumn = count === 1 || (vertical && count <= 4);
  const columns = oneColumn ? 1 : 2;
  const rows = Math.ceil(count / columns);
  const marginX = vertical ? 82 : 72;
  const gapX = columns === 1 ? 0 : 22;
  const gapY = rows >= 3 ? (vertical ? 22 : 14) : (vertical ? 28 : 20);
  const cardWidth = (1080 - marginX * 2 - gapX * (columns - 1)) / columns;
  const cardHeight = (dataBottom - dataTop - gapY * (rows - 1)) / rows;
  if (cardHeight <= 80 || cardWidth <= 150) throw new RangeError("The selected statistics do not fit this recap format.");

  return model.stats.map((_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    return {
      x: marginX + column * (cardWidth + gapX),
      y: dataTop + row * (cardHeight + gapY),
      width: cardWidth,
      height: cardHeight,
    };
  });
}

function drawStat(
  context: CanvasRenderingContext2D,
  stat: RecapCardStat,
  bounds: CardBounds,
  themeId: RecapThemeId,
  theme: (typeof RECAP_THEMES)[number],
  accent: string,
  compact: boolean,
): void {
  drawStatPanel(context, bounds, themeId, theme, accent);
  const outerPadding = compact ? 12 : 24;
  const textWidth = bounds.width - outerPadding * 2 - (themeId === "academia" ? 14 : 0);
  const centerX = bounds.x + bounds.width / 2;
  const labelFit = fitCanvasText(context, stat.label, textWidth, 3, compact ? 20 : 24, compact ? 26 : 30, SANS, 600);
  const labelHeight = labelFit.lines.length * labelFit.fontSize * 1.12;
  const labelValueGap = compact ? 9 : 16;
  const valueTopPadding = outerPadding;
  const valueBottomPadding = outerPadding;
  const availableValueHeight = bounds.height - valueTopPadding - valueBottomPadding - labelHeight - labelValueGap;
  const minValueSize = 22;
  const valueLineHeightAt = (fontSize: number) => fontSize * (compact ? 1.04 : 1.1);
  const maxValueLines = Math.max(1, Math.min(6, Math.floor(availableValueHeight / valueLineHeightAt(minValueSize))));
  let valueMaxFontSize = compact ? 68 : 96;
  let valueFit = fitCanvasText(context, stat.value, textWidth, maxValueLines, minValueSize, valueMaxFontSize, SERIF, 600);
  while (
    valueFit.fontSize > minValueSize &&
    valueFit.lines.length * valueLineHeightAt(valueFit.fontSize) > availableValueHeight + 0.1
  ) {
    valueMaxFontSize = valueFit.fontSize - 1;
    valueFit = fitCanvasText(context, stat.value, textWidth, maxValueLines, minValueSize, valueMaxFontSize, SERIF, 600);
  }
  const valueLineHeight = valueLineHeightAt(valueFit.fontSize);
  const valueHeight = valueFit.lines.length * valueLineHeight;
  const blockHeight = labelHeight + labelValueGap + valueHeight;
  if (blockHeight > bounds.height - valueTopPadding - valueBottomPadding + 0.1) {
    throw new RangeError("A recap statistic does not fit this card at a readable size. Shorten its text or choose fewer statistics.");
  }

  const blockTop = bounds.y + (bounds.height - blockHeight) / 2;
  drawLines(
    context,
    labelFit.lines,
    centerX,
    blockTop,
    labelFit.fontSize * 1.12,
    fontString(labelFit.fontSize, SANS, 600),
    theme.muted,
  );
  const valueTop = blockTop + labelHeight + labelValueGap;
  drawLines(
    context,
    valueFit.lines,
    centerX,
    valueTop,
    valueLineHeight,
    fontString(valueFit.fontSize, SERIF, 600),
    theme.foreground,
  );
}

function drawFooter(context: CanvasRenderingContext2D, theme: (typeof RECAP_THEMES)[number], width: number, height: number): void {
  const lineY = height - 117;
  context.beginPath();
  context.moveTo(width * 0.34, lineY);
  context.lineTo(width * 0.66, lineY);
  context.strokeStyle = theme.line;
  context.lineWidth = 1;
  context.stroke();
  context.font = fontString(20, SERIF, 500);
  context.fillStyle = theme.foreground;
  context.textAlign = "center";
  context.textBaseline = "top";
  context.fillText("Made with FanFicBinder", width / 2, height - 93);
  context.font = fontString(18, SANS, 500);
  context.fillStyle = theme.muted;
  context.fillText("fanficbinder.com", width / 2, height - 67);
}

/**
 * Render a complete card. This same pure model and function power both the
 * preview and the exported PNG; no user data leaves the current browser.
 */
export function renderRecapCard(
  canvas: HTMLCanvasElement,
  model: RecapCardModel,
  themeId: RecapThemeId,
  formatId: RecapFormatId,
  accent?: string,
): void {
  validateModel(model);
  const theme = themeFor(themeId);
  const format = RECAP_FORMATS[formatId];
  if (!format) throw new RangeError("Choose the square or vertical recap format.");
  const selectedAccent = parseAccent(accent, theme);
  if (!canvas || typeof canvas.getContext !== "function") throw new TypeError("A browser canvas is required to render a recap card.");

  canvas.width = format.width;
  canvas.height = format.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not create a 2D canvas for the recap card.");

  try {
    drawBackground(context, themeId, theme, selectedAccent, format.width, format.height);
    const dataTop = drawHeader(context, model, themeId, theme, selectedAccent, format.width, formatId);
    const footerLineY = format.height - 117;
    const dataBottom = footerLineY - (formatId === "vertical" ? 28 : 22);
    const bounds = statBounds(model, formatId, dataTop, dataBottom);
    const compact = model.stats.length >= 5;
    bounds.forEach((box, index) => drawStat(context, model.stats[index], box, themeId, theme, selectedAccent, compact));
    drawFooter(context, theme, format.width, format.height);
  } catch (error) {
    context.clearRect(0, 0, format.width, format.height);
    throw error;
  }
}

/** A filename derived only from the chosen card format, never from user text. */
export function getRecapPngFilename(formatId: RecapFormatId): string {
  if (formatId === "square") return "fanficbinder-reading-recap-square.png";
  if (formatId === "vertical") return "fanficbinder-reading-recap-vertical.png";
  throw new RangeError("Choose the square or vertical recap format.");
}

/** Encode the current recap canvas as a PNG and reject a failed browser encode. */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  if (!canvas || typeof canvas.toBlob !== "function") return Promise.reject(new TypeError("A browser canvas is required to export a recap card."));
  const knownFormat = Object.values(RECAP_FORMATS).some((format) => format.width === canvas.width && format.height === canvas.height);
  if (!knownFormat) return Promise.reject(new RangeError("The recap canvas has unsupported dimensions."));

  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (!blob || blob.type !== "image/png") {
          reject(new Error("The browser could not create a PNG recap image. Try again or choose another format."));
          return;
        }
        resolve(blob);
      }, "image/png");
    } catch {
      reject(new Error("The browser could not create a PNG recap image. Try again or choose another format."));
    }
  });
}

import { encodeCoverCanvas, type CoverImageFormat, type DecodedCoverImage } from "./coverImage";
import { drawCoverStudioArtwork } from "./coverStudioArt";
import { COVER_TEMPLATES, type CoverStudioTemplate } from "./coverStudioTemplates";
import { getRecapContrastRatio, wrapRecapText } from "./recapCard";

const filenameSeparators = new RegExp("[^\\p{L}\\p{N}\\p{M}]+", "gu");
const letter = new RegExp("\\p{L}", "u");
const rightToLeft = new RegExp("[\\p{Script=Hebrew}\\p{Script=Arabic}\\p{Script=Syriac}\\p{Script=Thaana}\\p{Script=Nko}]", "u");

export const COVER_STUDIO_SIZES = {
  small: { width: 800, height: 1200 },
  standard: { width: 1200, height: 1800 },
  large: { width: 1600, height: 2400 },
} as const;

export type StudioSize = keyof typeof COVER_STUDIO_SIZES;

export interface BookDetails {
  title: string;
  subtitle: string;
  author: string;
  series: string;
  volume: string;
  tagline: string;
}

export const EMPTY_BOOK: BookDetails = { title: "", subtitle: "", author: "", series: "", volume: "", tagline: "" };
export const STUDIO_FIELD_LIMIT = 400;

/** Check the raw field, including spaces and fields hidden in the design. */
export function studioFieldError(text: string): string | null {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (++count > STUDIO_FIELD_LIMIT) return `Use ${STUDIO_FIELD_LIMIT} Unicode characters or fewer, including spaces and line breaks.`;
    if (text.codePointAt(index)! > 0xffff) index += 1;
  }
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(text)
    ? "Remove control characters from this field." : null;
}
export const OPTIONAL_TEXT = ["subtitle", "author", "series", "tagline"] as const;
export type OptionalText = (typeof OPTIONAL_TEXT)[number];

const FONT_PAIRS = {
  literary: { label: "Literary serif", title: "Georgia, serif", secondary: "Arial, sans-serif" },
  editorial: { label: "Editorial sans", title: "Arial, sans-serif", secondary: "Georgia, serif" },
  technical: { label: "Technical mono", title: "'Courier New', monospace", secondary: "Arial, sans-serif" },
} as const;

export const STUDIO_FONT_CHOICES = Object.entries(FONT_PAIRS) as [keyof typeof FONT_PAIRS, (typeof FONT_PAIRS)[keyof typeof FONT_PAIRS]][];

export interface StudioDesign {
  templateId: CoverStudioTemplate["id"];
  palette: number;
  background?: string;
  primary?: string;
  accent?: string;
  font: "template" | keyof typeof FONT_PAIRS;
  titleScale: number;
  authorScale: number;
  alignment: "template" | "left" | "center" | "right";
  letterSpacing: number;
  titlePosition: "center" | "higher" | "lower";
  showDecorations: boolean;
  showFrame: boolean;
  hidden: readonly OptionalText[];
  fit: "fit" | "fill";
  cropX: number;
  cropY: number;
  artworkOpacity: number;
}

export function defaultStudioDesign(templateId: StudioDesign["templateId"] = COVER_TEMPLATES[0].id): StudioDesign {
  return {
    templateId, palette: 0, font: "template", titleScale: 100, authorScale: 100,
    alignment: "template", letterSpacing: 0, titlePosition: "center",
    showDecorations: true, showFrame: true, hidden: [],
    fit: "fill", cropX: 50, cropY: 50, artworkOpacity: 100,
  };
}

export function studioPalette(template: CoverStudioTemplate, design: StudioDesign) {
  const palette = template.palettes[design.palette];
  if (!palette) throw new RangeError("Choose a palette available for this template.");
  const background = design.background ?? palette.background;
  const primary = design.primary ?? palette.primary;
  const accent = design.accent ?? palette.accent;
  if (![background, primary, accent].every((value) => /^#[\da-f]{6}$/i.test(value))) {
    throw new RangeError("Use a six-digit hexadecimal color for each custom color.");
  }
  if (getRecapContrastRatio(primary, background) < 4.5) {
    throw new RangeError("Choose a lighter or darker text or background color so the cover text is readable.");
  }
  return { background, primary, accent };
}

type CoverBox = { x: number; y: number; width: number; height: number };

export function getStudioArtworkPlacement(
  source: { width: number; height: number },
  box: CoverBox,
  fit: StudioDesign["fit"],
  cropX: number,
  cropY: number,
) {
  const horizontalScale = box.width / source.width;
  const verticalScale = box.height / source.height;
  if (fit === "fit") {
    const scale = Math.min(horizontalScale, verticalScale);
    const width = source.width * scale;
    const height = source.height * scale;
    return {
      source: { x: 0, y: 0, width: source.width, height: source.height },
      destination: { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height },
    };
  }
  const scale = Math.max(horizontalScale, verticalScale);
  const width = box.width / scale;
  const height = box.height / scale;
  return {
    source: { x: (source.width - width) * cropX / 100, y: (source.height - height) * cropY / 100, width, height },
    destination: box,
  };
}

export function studioFilename(title: string, format: CoverImageFormat): string {
  const clean = Array.from(title.normalize("NFC").replace(filenameSeparators, "-").replace(/^-+|-+$/g, "").toLowerCase())
    .slice(0, 56).join("").replace(/-+$/, "");
  return `${clean ? `${clean}-cover` : "book-cover"}.${format === "image/jpeg" ? "jpg" : "png"}`;
}

export function studioBookText(book: BookDetails, hidden: StudioDesign["hidden"]) {
  const visible = (field: OptionalText) => hidden.includes(field) ? "" : book[field].trim();
  const series = hidden.includes("series") ? "" : [book.series.trim(), book.volume.trim() && `Vol. ${book.volume.trim()}`].filter(Boolean).join(" · ");
  return { title: book.title.trim(), subtitle: visible("subtitle"), author: visible("author"), tagline: visible("tagline"), series };
}

interface TextStyle {
  font: string;
  weight: number;
  italic?: boolean;
  size: number;
  minSize: number;
  spacing: number;
  maxLines: number;
}

function textDirection(text: string): CanvasDirection {
  const firstLetter = text.match(letter)?.[0];
  return firstLetter && rightToLeft.test(firstLetter) ? "rtl" : "ltr";
}

function setTextStyle(context: CanvasRenderingContext2D, style: TextStyle, size: number) {
  context.font = `${style.italic ? "italic " : ""}${style.weight} ${size}px ${style.font}`;
  if ("letterSpacing" in context) context.letterSpacing = `${style.spacing}px`;
}

function fitText(context: CanvasRenderingContext2D, label: string, value: string, box: CoverBox, style: TextStyle) {
  const paragraphs = value.split(/\r\n?|\n/).map((text) => ({ text, direction: textDirection(text) }));
  for (let size = style.size; size >= style.minSize; size -= 1) {
    setTextStyle(context, style, size);
    const measure = (line: string) => {
      const metrics = context.measureText(line);
      return Math.max(metrics.width, (metrics.actualBoundingBoxLeft || 0) + (metrics.actualBoundingBoxRight || 0));
    };
    // Keep padding for glyph overhangs and one-pixel rounding differences across browsers.
    const innerWidth = box.width - 12;
    let lines: { text: string; direction: CanvasDirection }[];
    try {
      lines = paragraphs.flatMap(({ text, direction }) => {
        context.direction = direction;
        return wrapRecapText(text, innerWidth, measure).map((line) => ({ text: line, direction }));
      });
    } catch (error) {
      if (error instanceof RangeError) continue;
      throw error;
    }
    if (lines.length > style.maxLines) continue;
    const metrics = lines.map(({ text, direction }) => {
      context.direction = direction;
      return context.measureText(text);
    });
    const ascent = Math.max(size * 0.8, ...metrics.map((line) => line.actualBoundingBoxAscent || 0));
    const descent = Math.max(size * 0.23, ...metrics.map((line) => line.actualBoundingBoxDescent || 0));
    const step = Math.max(size * 1.12, ascent + descent + size * 0.04);
    const height = ascent + descent + (lines.length - 1) * step;
    if (height <= box.height) return { lines, size, ascent, step, height, style };
  }
  throw new RangeError(`The ${label} does not fit at a readable size. Shorten it, hide optional text, or choose another template.`);
}

function drawTextGroup(
  context: CanvasRenderingContext2D,
  box: CoverBox,
  parts: readonly { label: string; value: string; style: TextStyle }[],
  position: StudioDesign["titlePosition"] = "center",
) {
  const visible = parts.filter(({ value }) => value);
  const gap = 16;
  const blocks = visible.map(({ label, value, style }, index) => {
    const fraction = box.height < 200 ? 0.58 : 0.73;
    const height = visible.length === 1 ? box.height : (box.height - gap) * (index === 0 ? fraction : 1 - fraction);
    return fitText(context, label, value, { ...box, height }, style);
  });
  const height = blocks.reduce((total, block) => total + block.height, 0) + Math.max(0, blocks.length - 1) * gap;
  const x = context.textAlign === "left" ? box.x + 6 : context.textAlign === "right" ? box.x + box.width - 6 : box.x + box.width / 2;
  let y = box.y + (box.height - height) * (position === "higher" ? 0.16 : position === "lower" ? 0.84 : 0.5);
  for (const block of blocks) {
    setTextStyle(context, block.style, block.size);
    block.lines.forEach(({ text, direction }, index) => {
      context.direction = direction;
      context.fillText(text, x, y + block.ascent + index * block.step);
    });
    y += block.height + gap;
  }
}

/** Draws both preview and export in the same logical 800 × 1200 coordinate space. */
export function renderStudioCover(
  canvas: HTMLCanvasElement,
  book: BookDetails,
  design: StudioDesign,
  width: number,
  artwork?: DecodedCoverImage | null,
) {
  if (!Number.isInteger(width) || width < 2 || width > 1600 || width % 2 !== 0) {
    throw new RangeError("Choose a supported cover size.");
  }
  const template = COVER_TEMPLATES.find(({ id }) => id === design.templateId);
  if (!template) throw new RangeError("Choose an available cover template.");
  for (const [field, value] of Object.entries(book)) {
    const error = studioFieldError(value);
    if (error) throw new RangeError(`${field[0].toUpperCase()}${field.slice(1)}. ${error}`);
  }
  const values = studioBookText(book, design.hidden);
  const palette = studioPalette(template, design);
  const scale = width / 800;
  canvas.width = width;
  canvas.height = width * 1.5;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("A browser with Canvas support is required to create a cover.");
  context.scale(scale, scale);
  drawCoverStudioArtwork(context, template, { ...palette, showDecorations: design.showDecorations, showFrame: design.showFrame });

  if (artwork && template.imageBox) {
    const { source, destination } = getStudioArtworkPlacement(artwork, template.imageBox, design.fit, design.cropX, design.cropY);
    context.save();
    context.globalAlpha = design.artworkOpacity / 100;
    context.imageSmoothingQuality = "high";
    context.drawImage(artwork.bitmap, source.x, source.y, source.width, source.height, destination.x, destination.y, destination.width, destination.height);
    context.restore();
  }

  const fonts = design.font === "template" ? template.fontPair : FONT_PAIRS[design.font];
  const secondary = {
    font: fonts.secondary, weight: template.secondaryWeight ?? 500,
    minSize: 20, size: 28, spacing: 0.8, maxLines: 2,
  };
  const { title, top, bottom } = template.textPlacement;
  context.fillStyle = palette.primary;
  context.textAlign = design.alignment === "template" ? template.alignment : design.alignment;
  context.textBaseline = "alphabetic";
  drawTextGroup(context, top, [{ label: "series information", value: values.series, style: secondary }]);
  drawTextGroup(context, title, [
    { label: "title", value: values.title || "Untitled", style: {
      font: fonts.title, weight: template.titleWeight ?? 700,
      italic: design.font === "template" && template.titleStyle === "italic",
      minSize: 39, size: Math.round(Math.min(109, title.width / 4.75) * design.titleScale / 100),
      spacing: design.letterSpacing, maxLines: 5,
    } },
    { label: "subtitle", value: values.subtitle, style: { ...secondary, spacing: 0, size: 32 } },
  ], design.titlePosition);
  drawTextGroup(context, bottom, [
    { label: "author", value: values.author, style: { ...secondary, size: Math.round(36 * design.authorScale / 100) } },
    { label: "tagline", value: values.tagline, style: { ...secondary, size: 25, minSize: 18, spacing: 0 } },
  ]);
}

export async function exportStudioCover(
  book: BookDetails,
  design: StudioDesign,
  size: StudioSize,
  format: CoverImageFormat,
  artwork: DecodedCoverImage | null,
  signal?: AbortSignal,
) {
  const canvas = document.createElement("canvas");
  const { width, height } = COVER_STUDIO_SIZES[size];
  try {
    renderStudioCover(canvas, book, design, width, artwork);
    const prepared = await encodeCoverCanvas(canvas, { width, height, format, quality: 0.9 }, signal);
    return { ...prepared, file: new File([prepared.blob], studioFilename(book.title, prepared.format), { type: prepared.format }) };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

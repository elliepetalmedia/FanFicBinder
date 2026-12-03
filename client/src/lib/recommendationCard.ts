/** Local Canvas rendering for the fanfiction recommendation card studio. */

export const RECOMMENDATION_TEMPLATES = [
  { id: "minimalist", name: "Minimalist Literary", description: "Quiet typography and generous paper-like space." },
  { id: "academia", name: "Dark Academia", description: "Ink-dark panels, bookish lines, and warm gold details." },
  { id: "romantic", name: "Romantic Fantasy", description: "Soft botanical flourishes and a dreamy palette." },
  { id: "editorial", name: "Fandom Editorial", description: "A magazine-inspired title and metadata layout." },
  { id: "readingRec", name: "Reading Rec Card", description: "A compact, bold layout for quick social recommendations." },
] as const;
export type RecommendationTemplateId = (typeof RECOMMENDATION_TEMPLATES)[number]["id"];

export const RECOMMENDATION_FORMATS = {
  square: { width: 1080, height: 1080, label: "Square · 1080 × 1080" },
  portrait: { width: 1080, height: 1350, label: "Portrait · 1080 × 1350" },
  vertical: { width: 1080, height: 1920, label: "Vertical story · 1080 × 1920" },
} as const;
export type RecommendationFormatId = keyof typeof RECOMMENDATION_FORMATS;

export const RECOMMENDATION_PALETTES = [
  { id: "paper", name: "Paper & ink", background: "#f5f0e7", surface: "#eae1d2", foreground: "#292923", muted: "#565249", accent: "#874239", line: "#b8aa94" },
  { id: "midnight", name: "Midnight library", background: "#191b20", surface: "#292c33", foreground: "#f2eee5", muted: "#d2c9bb", accent: "#e6bd72", line: "#77716a" },
  { id: "rose", name: "Rose dusk", background: "#332632", surface: "#483647", foreground: "#fff0f1", muted: "#e2ced9", accent: "#f0a9c4", line: "#a77792" },
  { id: "ocean", name: "Indigo night", background: "#17213a", surface: "#253252", foreground: "#f0f3ff", muted: "#ccd4ed", accent: "#e6cd7a", line: "#7180a7" },
] as const;
export type RecommendationPaletteId = (typeof RECOMMENDATION_PALETTES)[number]["id"];

export interface RecommendationCardModel {
  title: string;
  author?: string;
  review?: string;
  details: readonly { label: string; value: string }[];
  badges?: readonly string[];
  sourceUrl?: string;
  example?: boolean;
}

const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = 'Arial, "Helvetica Neue", sans-serif';
const MAX_TEXT_LINES = 80;
type Context = CanvasRenderingContext2D;
type LineBox = { x: number; y: number; width: number; maxLines: number; maxSize: number; minSize: number; font: string; color: string; weight?: number; align?: CanvasTextAlign; lineHeight?: number };

function graphemes(text: string): string[] {
  const Segmenter = (Intl as typeof Intl & { Segmenter?: new (...args: never[]) => { segment: (value: string) => Iterable<{ segment: string }> } }).Segmenter;
  if (Segmenter) return Array.from(new Segmenter(undefined, { granularity: "grapheme" } as never).segment(text), (part) => part.segment);
  return Array.from(text);
}

function wrap(context: Context, text: string, width: number, maxLines: number, font: string, weight: number, maxSize: number, minSize: number) {
  for (let size = maxSize; size >= minSize; size--) {
    context.font = `${weight} ${size}px ${font}`;
    const result: string[] = [];
    let line = "";
    let failed = false;
    for (const paragraph of text.split(/\r?\n/)) {
      const words = paragraph.trim().split(/\s+/).filter(Boolean);
      if (!words.length) { result.push(""); continue; }
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (context.measureText(candidate).width <= width) { line = candidate; continue; }
        if (line) result.push(line);
        line = "";
        if (context.measureText(word).width <= width) { line = word; continue; }
        for (const cluster of graphemes(word)) {
          const piece = line + cluster;
          if (context.measureText(piece).width <= width) line = piece;
          else if (!line || context.measureText(cluster).width > width) { failed = true; break; }
          else { result.push(line); line = cluster; }
        }
        if (failed) break;
      }
      if (failed) break;
      result.push(line); line = "";
    }
    if (!failed && result.length <= maxLines && result.length <= MAX_TEXT_LINES) return { lines: result, size };
  }
  throw new RangeError("Selected recommendation text does not fit at a readable size. Shorten it or hide optional fields.");
}

function drawText(context: Context, text: string, box: LineBox): number {
  const fitted = wrap(context, text, box.width, box.maxLines, box.font, box.weight ?? 400, box.maxSize, box.minSize);
  const lineHeight = fitted.size * (box.lineHeight ?? 1.24);
  context.font = `${box.weight ?? 400} ${fitted.size}px ${box.font}`;
  context.fillStyle = box.color;
  context.textAlign = box.align ?? "left";
  context.textBaseline = "top";
  fitted.lines.forEach((line, index) => context.fillText(line, box.x, box.y + index * lineHeight));
  return fitted.lines.length * lineHeight;
}

function contrast(first: string, second: string): number {
  const lum = (hex: string) => {
    if (!/^#[\da-f]{6}$/i.test(hex)) throw new RangeError("Colors must be six-digit hexadecimal values.");
    const c = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
  };
  const a = lum(first), b = lum(second);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

function drawFrame(context: Context, template: RecommendationTemplateId, palette: (typeof RECOMMENDATION_PALETTES)[number], accent: string, width: number, height: number) {
  context.fillStyle = palette.background;
  context.fillRect(0, 0, width, height);
  context.strokeStyle = palette.line;
  context.lineWidth = 2;
  context.strokeRect(28, 28, width - 56, height - 56);
  if (template === "minimalist") {
    context.fillStyle = accent; context.fillRect(72, 72, 8, height - 144);
    context.strokeStyle = palette.line; context.beginPath(); context.moveTo(112, 106); context.lineTo(width - 112, 106); context.stroke();
  } else if (template === "academia") {
    context.strokeStyle = accent; context.lineWidth = 3; context.strokeRect(50, 50, width - 100, height - 100);
    context.globalAlpha = .18; context.fillStyle = accent; context.fillRect(52, 52, width - 104, 20); context.globalAlpha = 1;
  } else if (template === "romantic") {
    context.strokeStyle = accent; context.lineWidth = 2;
    for (const [x, y] of [[74, 74], [width - 74, 74], [74, height - 74], [width - 74, height - 74]]) {
      for (let petal = 0; petal < 6; petal++) {
        const angle = petal * Math.PI / 3;
        context.beginPath(); context.ellipse(x + Math.cos(angle) * 10, y + Math.sin(angle) * 10, 5, 11, angle, 0, Math.PI * 2); context.stroke();
      }
      context.beginPath(); context.arc(x, y, 3, 0, Math.PI * 2); context.fillStyle = accent; context.fill();
    }
  } else if (template === "editorial") {
    context.fillStyle = accent; context.fillRect(56, 56, width - 112, 12);
    context.fillRect(56, height - 50, width - 112, 8);
  } else {
    context.fillStyle = palette.surface; context.beginPath(); context.roundRect(58, 58, width - 116, height - 116, 36); context.fill();
    context.fillStyle = accent; context.fillRect(58, 58, width - 116, 24);
    context.strokeStyle = accent; context.lineWidth = 3; context.beginPath(); context.arc(width - 88, height - 91, 11, 0, Math.PI * 2); context.stroke();
  }
}

function validateModel(model: RecommendationCardModel): void {
  if (!model || typeof model.title !== "string" || !model.title.trim()) throw new RangeError("Add a story title before generating a card.");
  if (!Array.isArray(model.details) || model.details.length > 20 || !Array.isArray(model.badges ?? [])) throw new RangeError("The recommendation has too many metadata fields.");
  const fields = [model.title, model.author ?? "", model.review ?? "", model.sourceUrl ?? "", ...model.details.flatMap((item) => [item.label, item.value]), ...(model.badges ?? [])];
  if (fields.some((field) => typeof field !== "string" || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(field))) throw new RangeError("Remove control characters from the recommendation text.");
  if (graphemes(model.title).length > 120 || graphemes(model.author ?? "").length > 80 || graphemes(model.review ?? "").length > 900 || (model.badges?.length ?? 0) > 12 || model.details.some((item) => !item.label.trim() || !item.value.trim() || graphemes(item.label).length > 36 || graphemes(item.value).length > 1200) || (model.badges ?? []).some((tag) => !tag.trim() || graphemes(tag).length > 48)) {
    throw new RangeError("Shorten the title, author, review, tags, or metadata to fit the recommendation card.");
  }
  if (model.sourceUrl) {
    let parsed: URL;
    try { parsed = new URL(model.sourceUrl); } catch { throw new RangeError("Enter a valid HTTP or HTTPS story link."); }
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) throw new RangeError("Only HTTP or HTTPS story links without embedded credentials can appear on the card.");
  }
}

/** Draws the complete visible model. Text is measured and wrapped, never truncated. */
export function renderRecommendationCard(canvas: HTMLCanvasElement, model: RecommendationCardModel, templateId: RecommendationTemplateId, formatId: RecommendationFormatId, paletteId: RecommendationPaletteId = "paper", customAccent?: string): void {
  validateModel(model);
  const template = RECOMMENDATION_TEMPLATES.find((item) => item.id === templateId);
  const format = RECOMMENDATION_FORMATS[formatId];
  const palette = RECOMMENDATION_PALETTES.find((item) => item.id === paletteId);
  if (!template || !format || !palette) throw new RangeError("Choose an available card template, format, and palette.");
  const accent = customAccent ?? palette.accent;
  if (contrast(accent, palette.background) < 4.5 || contrast(accent, palette.surface) < 4.5) throw new RangeError("Choose an accent color with accessible contrast against the selected palette.");
  if (!canvas || typeof canvas.getContext !== "function") throw new TypeError("A browser canvas is required to render a recommendation card.");
  canvas.width = format.width; canvas.height = format.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not create a 2D canvas.");
  try {
    drawFrame(context, templateId, palette, accent, format.width, format.height);
    const margin = templateId === "readingRec" ? 92 : 112;
    const contentWidth = format.width - margin * 2;
    const align: CanvasTextAlign = templateId === "editorial" || templateId === "readingRec" || templateId === "minimalist" ? "left" : "center";
    const textX = align === "left" ? margin : format.width / 2;
    const footerTop = format.height - 106;
    const sourceUrlText = model.sourceUrl?.replace(/^https?:\/\//, "");
    let y = templateId === "editorial" ? 104 : 128;
    const spacing = templateId === "readingRec" ? 14 : 22;
    const blocks: Array<{ text: string; font: string; weight: number; width: number; maxLines: number; maxSize: number; minSize: number; lineHeight?: number; color: string; before: number; after: number }> = [];
    if (model.example) blocks.push({ text: "FICTIONAL EXAMPLE", font: SANS, weight: 700, width: contentWidth, maxLines: 1, maxSize: 22, minSize: 16, color: accent, before: 0, after: spacing });
    blocks.push({ text: model.title, font: SERIF, weight: 700, width: contentWidth, maxLines: 4, maxSize: 82, minSize: 30, lineHeight: 1.14, color: palette.foreground, before: 0, after: spacing });
    if (model.author) blocks.push({ text: `by ${model.author}`, font: SANS, weight: 500, width: contentWidth, maxLines: 2, maxSize: 32, minSize: 20, color: palette.muted, before: 0, after: spacing });
    const badgeText = model.badges?.length ? model.badges.map((tag) => `#${tag}`).join("   ·   ") : "";
    if (badgeText) blocks.push({ text: badgeText, font: SANS, weight: 600, width: contentWidth, maxLines: 8, maxSize: 24, minSize: 16, color: accent, before: 0, after: spacing });
    const plannedBlocks = blocks.map((block) => {
      const fitted = wrap(context, block.text, block.width, block.maxLines, block.font, block.weight, block.maxSize, block.minSize);
      const lineHeight = fitted.size * (block.lineHeight ?? 1.24);
      return { ...block, height: fitted.lines.length * lineHeight };
    });
    const headerHeight = plannedBlocks.reduce((height, block) => height + block.height + block.after, 0);
    const columns = (formatId === "square" || templateId === "editorial") && model.details.length >= 4 ? 2 : 1;
    const rows = Math.ceil(model.details.length / columns);
    const cellWidth = columns === 1 ? contentWidth : (contentWidth - 24) / 2;
    const labelSize = 18, valueSize = 23;
    const plannedDetails = model.details.map((detail) => {
      const labelLines = wrap(context, detail.label.toLocaleUpperCase(), cellWidth - 40, 2, SANS, 700, labelSize, 15);
      const valueLines = wrap(context, detail.value, cellWidth - 40, 16, SANS, 500, valueSize, 16);
      return { labelHeight: labelLines.lines.length * labelLines.size * 1.24, valueHeight: valueLines.lines.length * valueLines.size * 1.24 };
    });
    const detailRowHeights = Array.from({ length: rows }, (_, row) => Math.max(70, ...plannedDetails.slice(row * columns, (row + 1) * columns).map((detail) => detail.labelHeight + detail.valueHeight + 38)));
    const detailsHeight = detailRowHeights.reduce((total, height) => total + height, 0) + Math.max(0, rows - 1) * 12;
    const sourceLines = sourceUrlText ? wrap(context, `Read the original · ${sourceUrlText}`, contentWidth, 6, SANS, 400, 20, 18) : undefined;
    const sourceHeight = sourceLines ? sourceLines.lines.length * sourceLines.size * 1.24 + spacing : 0;
    const reviewBlock = model.review ? wrap(context, model.review, contentWidth, 8, SERIF, 400, 27, 18) : undefined;
    const reviewHeight = reviewBlock ? reviewBlock.lines.length * reviewBlock.size * 1.24 + 44 : 0;
    const dividerAndGap = 18;
    const totalContentHeight = headerHeight + detailsHeight + sourceHeight + reviewHeight + dividerAndGap;
    if (y + totalContentHeight > footerTop) {
      throw new RangeError("Selected content exceeds this format. Hide optional fields, shorten the text, or choose a taller format.");
    }
    const spareHeight = footerTop - y - totalContentHeight;
    y += spareHeight * (model.details.length <= 2 && !model.review ? 0.42 : 0.12);
    if (model.example) {
      const block = plannedBlocks.shift()!;
      y += drawText(context, block.text, { x: textX, y, width: block.width, maxLines: block.maxLines, maxSize: block.maxSize, minSize: block.minSize, font: block.font, weight: block.weight, color: block.color, align }) + block.after;
    }
    const titleAndAuthor = [model.title, model.author ? `by ${model.author}` : ""].filter(Boolean);
    for (const blockText of titleAndAuthor) {
      const block = plannedBlocks.shift()!;
      y += drawText(context, blockText, { x: textX, y, width: block.width, maxLines: block.maxLines, maxSize: block.maxSize, minSize: block.minSize, font: block.font, weight: block.weight, color: block.color, align, lineHeight: block.lineHeight }) + block.after;
    }
    if (badgeText) {
      const block = plannedBlocks.shift()!;
      y += drawText(context, badgeText, { x: textX, y, width: block.width, maxLines: block.maxLines, maxSize: block.maxSize, minSize: block.minSize, font: block.font, weight: block.weight, color: block.color, align }) + block.after;
    }
    context.strokeStyle = palette.line; context.lineWidth = 2; context.beginPath(); context.moveTo(margin, y); context.lineTo(format.width - margin, y); context.stroke(); y += dividerAndGap;
    model.details.forEach((detail, index) => {
      const row = Math.floor(index / columns), col = index % columns;
      const thisCellWidth = columns === 1 ? contentWidth : cellWidth;
      const x = margin + col * (thisCellWidth + 24);
      const cellY = y + detailRowHeights.slice(0, row).reduce((total, height) => total + height + 12, 0);
      const detailPlan = plannedDetails[index];
      if (templateId !== "minimalist") {
        context.fillStyle = palette.surface; context.globalAlpha = templateId === "readingRec" ? .85 : .72;
        context.beginPath(); context.roundRect(x, cellY + 2, thisCellWidth, detailRowHeights[row] - 6, templateId === "editorial" ? 4 : 16); context.fill(); context.globalAlpha = 1;
      }
      drawText(context, detail.label.toLocaleUpperCase(), { x: x + 20, y: cellY + 12, width: thisCellWidth - 40, maxLines: 2, maxSize: labelSize, minSize: 15, font: SANS, weight: 700, color: palette.muted });
      drawText(context, detail.value, { x: x + 20, y: cellY + 20 + detailPlan.labelHeight, width: thisCellWidth - 40, maxLines: 16, maxSize: valueSize, minSize: 16, font: SANS, weight: 500, color: palette.foreground });
    });
    y += detailsHeight;
    if (model.review) {
      y += 8;
      drawText(context, "WHY I RECOMMEND IT · PERSONAL OPINION", { x: textX, y, width: contentWidth, maxLines: 1, maxSize: 19, minSize: 15, font: SANS, weight: 700, color: accent, align }); y += 28;
      y += drawText(context, model.review, { x: textX, y, width: contentWidth, maxLines: 8, maxSize: 27, minSize: 18, font: SERIF, weight: 400, color: palette.foreground, align }) + 8;
    }
    if (sourceUrlText && sourceLines) {
      drawText(context, `Read the original · ${sourceUrlText}`, { x: textX, y: y + spacing, width: contentWidth, maxLines: 6, maxSize: 20, minSize: 18, font: SANS, weight: 400, color: palette.muted, align });
    }
    drawText(context, "Made with FanFicBinder · fanficbinder.com", { x: format.width / 2, y: format.height - 86, width: contentWidth, maxLines: 1, maxSize: 21, minSize: 16, font: SANS, weight: 500, color: palette.muted, align: "center" });
  } catch (error) {
    context.clearRect(0, 0, format.width, format.height);
    throw error;
  }
}

export function getRecommendationPngFilename(formatId: RecommendationFormatId): string {
  if (!(formatId in RECOMMENDATION_FORMATS)) throw new RangeError("Choose an available recommendation card format.");
  return `fanficbinder-recommendation-${formatId}.png`;
}

export function recommendationCanvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  if (!canvas || typeof canvas.toBlob !== "function") return Promise.reject(new TypeError("A browser canvas is required to export the recommendation card."));
  if (!Object.values(RECOMMENDATION_FORMATS).some((format) => format.width === canvas.width && format.height === canvas.height)) return Promise.reject(new RangeError("The recommendation canvas has unsupported dimensions."));
  return new Promise((resolve, reject) => {
    try { canvas.toBlob((blob) => blob?.type === "image/png" ? resolve(blob) : reject(new Error("The browser could not create a PNG recommendation card.")), "image/png"); }
    catch { reject(new Error("The browser could not create a PNG recommendation card.")); }
  });
}

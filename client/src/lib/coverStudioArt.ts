import type { CoverStudioDesignSettings, CoverStudioTemplate } from "./coverStudioTemplates";

const ART_WIDTH = 800;
const ART_HEIGHT = 1200;

function stroke(context: CanvasRenderingContext2D, color: string, width = 1): void {
  context.strokeStyle = color;
  context.lineWidth = width * 1.65;
  context.lineCap = "round";
  context.lineJoin = "round";
}

function line(context: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, color: string, width = 1): void {
  stroke(context, color, width);
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
}

function circle(context: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, fill = false, width = 1): void {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  if (fill) {
    context.fillStyle = color;
    context.fill();
  } else {
    stroke(context, color, width);
    context.stroke();
  }
}

function leaf(context: CanvasRenderingContext2D, x: number, y: number, angle: number, length: number, color: string): void {
  context.save();
  context.translate(x, y);
  context.rotate(angle);
  context.beginPath();
  context.moveTo(0, 0);
  context.quadraticCurveTo(length * 0.45, -length * 0.48, length, 0);
  context.quadraticCurveTo(length * 0.45, length * 0.48, 0, 0);
  stroke(context, color, 1.5);
  context.stroke();
  context.restore();
}

function sprig(context: CanvasRenderingContext2D, x: number, y: number, scale: number, direction: 1 | -1, color: string): void {
  context.save();
  context.translate(x, y);
  context.scale(direction * scale, scale);
  stroke(context, color, 1.6);
  context.beginPath();
  context.moveTo(0, 0);
  context.bezierCurveTo(12, -35, -8, -82, 10, -139);
  context.stroke();
  leaf(context, 1, -27, -0.36, 29, color);
  leaf(context, -1, -47, Math.PI + 0.42, 32, color);
  leaf(context, 2, -70, -0.36, 30, color);
  leaf(context, 1, -94, Math.PI + 0.35, 27, color);
  leaf(context, 5, -118, -0.38, 23, color);
  circle(context, 12, -144, 6, color, false, 1.4);
  context.restore();
}

function star(context: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  context.save();
  context.translate(x, y);
  stroke(context, color, 1.35);
  context.beginPath();
  context.moveTo(0, -radius);
  context.lineTo(0, radius);
  context.moveTo(-radius, 0);
  context.lineTo(radius, 0);
  context.moveTo(-radius * 0.58, -radius * 0.58);
  context.lineTo(radius * 0.58, radius * 0.58);
  context.moveTo(radius * 0.58, -radius * 0.58);
  context.lineTo(-radius * 0.58, radius * 0.58);
  context.stroke();
  context.restore();
}

function drawFrame(context: CanvasRenderingContext2D, template: CoverStudioTemplate, settings: CoverStudioDesignSettings): void {
  const accent = settings.accent;
  const primary = settings.primary;
  if (template.artStyle === "clothbound-archival") {
    context.globalAlpha = 0.52;
    stroke(context, accent, 1);
    context.strokeRect(48, 48, 704, 1104);
    context.globalAlpha = 0.68;
    context.strokeRect(58, 58, 684, 1084);
    context.globalAlpha = 0.4;
    context.strokeRect(68, 68, 664, 1064);
    context.globalAlpha = 1;
    return;
  }
  if (template.artStyle === "astral-archive" || template.artStyle === "pressed-garden") {
    context.globalAlpha = 0.68;
    stroke(context, accent, 1);
    context.strokeRect(54, 54, 692, 1092);
    for (const x of [54, 746]) {
      for (const y of [54, 1146]) {
        line(context, x - 14, y, x + 14, y, primary, 1.1);
        line(context, x, y - 14, x, y + 14, primary, 1.1);
      }
    }
    context.globalAlpha = 1;
    return;
  }
  if (template.artStyle === "ribbon-arch" || template.artStyle === "celestial-tide") {
    context.globalAlpha = 0.76;
    for (const y of [48, 1152]) {
      line(context, 85, y, 362, y, accent);
      line(context, 438, y, 715, y, accent);
      circle(context, 400, y, 8, accent, false);
    }
    context.globalAlpha = 1;
    return;
  }
  if (template.artStyle === "editorial-orbit" || template.artStyle === "signal-lattice") {
    line(context, 48, 54, 48, 1146, accent, 2);
    line(context, 48, 54, 92, 54, accent, 2);
    line(context, 48, 1146, 92, 1146, accent, 2);
    if (template.artStyle === "signal-lattice") {
      line(context, 752, 54, 752, 1146, primary, 0.8);
      context.globalAlpha = 0.4;
      for (let y = 78; y < 1140; y += 20) line(context, 742, y, 752, y, primary, 0.8);
      context.globalAlpha = 1;
    }
    return;
  }
  context.globalAlpha = 0.68;
  stroke(context, accent, 1.4);
  context.strokeRect(36, 36, 728, 1128);
  context.globalAlpha = 0.35;
  context.strokeRect(43, 43, 714, 1114);
  context.globalAlpha = 1;

  const markY = [54, 1146];
  for (const y of markY) {
    context.beginPath();
    context.moveTo(388, y);
    context.lineTo(400, y + (y < 600 ? -12 : 12));
    context.lineTo(412, y);
    stroke(context, primary, 1.1);
    context.stroke();
    circle(context, 400, y, 2.2, accent, true);
  }
}

function drawGildedBotanical(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  const { accent, primary } = settings;
  sprig(context, 72, 1010, 0.82, 1, accent);
  sprig(context, 728, 1010, 0.82, -1, accent);
  sprig(context, 72, 330, 0.62, -1, primary);
  sprig(context, 728, 330, 0.62, 1, primary);
  line(context, 188, 304, 612, 304, accent, 1.4);
  line(context, 188, 896, 612, 896, accent, 1.4);
  circle(context, 400, 304, 4, accent, true);
  circle(context, 400, 896, 4, accent, true);
  context.globalAlpha = 0.4;
  context.beginPath();
  context.ellipse(400, 600, 286, 344, 0, 0, Math.PI * 2);
  stroke(context, accent, 1);
  context.stroke();
  context.globalAlpha = 1;
}

function drawClothbound(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  context.save();
  context.globalAlpha = 0.075;
  stroke(context, settings.primary, 0.65);
  for (let x = 10; x < 800; x += 9) line(context, x, 70, x, 1130, settings.primary, 0.65);
  context.globalAlpha = 0.06;
  for (let y = 10; y < 1200; y += 9) line(context, 70, y, 730, y, settings.primary, 0.65);
  context.restore();

  const cx = 400;
  const cy = 272;
  context.save();
  context.globalAlpha = 0.76;
  stroke(context, settings.accent, 1.4);
  context.beginPath();
  context.moveTo(cx, cy - 104);
  context.bezierCurveTo(cx + 34, cy - 52, cx + 82, cy - 30, cx + 96, cy);
  context.bezierCurveTo(cx + 82, cy + 30, cx + 34, cy + 52, cx, cy + 104);
  context.bezierCurveTo(cx - 34, cy + 52, cx - 82, cy + 30, cx - 96, cy);
  context.bezierCurveTo(cx - 82, cy - 30, cx - 34, cy - 52, cx, cy - 104);
  context.stroke();
  context.globalAlpha = 0.36;
  context.beginPath();
  context.ellipse(cx, cy, 64, 92, 0, 0, Math.PI * 2);
  context.stroke();
  circle(context, cx, cy, 5, settings.primary, true);
  line(context, 255, 866, 545, 866, settings.accent, 1.2);
  context.restore();
}

function drawAstralArchive(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  const cx = 400;
  const cy = 444;
  context.save();
  context.globalAlpha = 0.38;
  [114, 168, 224].forEach((radius, index) => circle(context, cx, cy, radius, index === 1 ? settings.accent : settings.primary, false, 1));
  line(context, cx - 252, cy, cx + 252, cy, settings.primary, 1);
  line(context, cx, cy - 250, cx, cy + 250, settings.primary, 1);
  context.beginPath();
  context.ellipse(cx, cy, 246, 97, -0.52, 0, Math.PI * 2);
  stroke(context, settings.accent, 1.3);
  context.stroke();
  context.beginPath();
  context.ellipse(cx, cy, 246, 97, 0.54, 0, Math.PI * 2);
  context.stroke();
  context.restore();

  const points = [[0, -178], [98, -91], [152, 4], [69, 126], [-72, 148], [-154, 22], [-95, -85], [0, -178]];
  context.save();
  context.translate(cx, cy);
  context.globalAlpha = 0.75;
  stroke(context, settings.accent, 1.5);
  context.beginPath();
  context.moveTo(points[0][0], points[0][1]);
  for (const [x, y] of points.slice(1)) context.lineTo(x, y);
  context.stroke();
  for (const [x, y] of points.slice(0, -1)) circle(context, x, y, 3.4, settings.primary, true);
  star(context, 0, 0, 14, settings.primary);
  context.restore();
  star(context, 160, 276, 8, settings.accent);
  star(context, 625, 570, 7, settings.primary);
  circle(context, 194, 545, 2.4, settings.primary, true);
  circle(context, 574, 276, 2.2, settings.accent, true);
}

function drawPressedGarden(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  const { primary, accent } = settings;
  context.save();
  context.globalAlpha = 0.78;
  sprig(context, 282, 612, 1.72, 1, primary);
  sprig(context, 504, 616, 1.53, -1, accent);
  line(context, 236, 624, 570, 624, primary, 1);
  context.globalAlpha = 0.68;
  circle(context, 400, 410, 84, accent, false, 1.2);
  circle(context, 400, 410, 73, primary, false, 0.8);
  context.restore();
  const labels = [[224, 310], [560, 328], [220, 526], [570, 550]];
  labels.forEach(([x, y], index) => {
    line(context, x, y, x + (index % 2 ? -34 : 34), y - 12, accent, 1);
    circle(context, x, y, 3, accent, true);
  });
}

function drawMoonflower(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  const cx = 400;
  const cy = 567;
  context.save();
  context.translate(cx, cy);
  context.globalAlpha = 0.16;
  const glow = context.createRadialGradient(0, 0, 16, 0, 0, 290);
  glow.addColorStop(0, settings.accent);
  glow.addColorStop(1, settings.background);
  context.fillStyle = glow;
  context.fillRect(-310, -310, 620, 620);
  context.globalAlpha = 0.86;
  for (let petal = 0; petal < 12; petal += 1) {
    context.save();
    context.rotate((Math.PI * 2 * petal) / 12);
    context.beginPath();
    context.moveTo(0, -8);
    context.bezierCurveTo(-52, -82, -58, -172, 0, -236);
    context.bezierCurveTo(58, -172, 52, -82, 0, -8);
    stroke(context, petal % 3 === 0 ? settings.accent : settings.primary, 1.5);
    context.stroke();
    context.restore();
  }
  circle(context, 0, 0, 57, settings.accent, false, 1.6);
  circle(context, 0, 0, 26, settings.primary, false, 1);
  for (let seed = 0; seed < 16; seed += 1) {
    const angle = (Math.PI * 2 * seed) / 16;
    circle(context, Math.cos(angle) * 40, Math.sin(angle) * 40, 2.6, settings.accent, true);
  }
  context.restore();

  sprig(context, 180, 876, 0.72, 1, settings.accent);
  sprig(context, 620, 876, 0.72, -1, settings.accent);
  for (const [x, y, r] of [[168, 400, 3], [640, 468, 4], [216, 740, 2], [596, 704, 2.5], [310, 850, 2]] as const) {
    star(context, x, y, r * 2.1, settings.primary);
  }
}

function drawCelestialTide(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  const y = 286;
  const xs = [224, 312, 400, 488, 576];
  xs.forEach((x, index) => {
    const radius = index === 2 ? 38 : 28;
    circle(context, x, y, radius, settings.accent, false, 1.4);
    if (index === 0 || index === 4) circle(context, x + (index === 0 ? 13 : -13), y, radius, settings.background, true);
    if (index === 1) {
      context.save();
      context.beginPath();
      context.rect(x, y - radius - 2, radius + 4, radius * 2 + 4);
      context.clip();
      circle(context, x, y, radius, settings.accent, true);
      context.restore();
    }
    if (index === 3) {
      context.save();
      context.beginPath();
      context.rect(x - radius - 2, y - radius - 2, radius + 4, radius * 2 + 4);
      context.clip();
      circle(context, x, y, radius, settings.accent, true);
      context.restore();
    }
    circle(context, x, y, 2, settings.primary, true);
  });
  context.save();
  context.globalAlpha = 0.58;
  context.beginPath();
  context.ellipse(400, 600, 346, 484, -0.22, Math.PI * 1.07, Math.PI * 1.93);
  stroke(context, settings.accent, 1.1);
  context.stroke();
  context.restore();
  star(context, 137, 511, 6, settings.primary);
  star(context, 662, 728, 5, settings.accent);
}

function drawSunspire(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  const cx = 400;
  const cy = 548;
  const halo = context.createRadialGradient(cx, cy, 48, cx, cy, 310);
  halo.addColorStop(0, settings.accent);
  halo.addColorStop(1, settings.background);
  context.save();
  context.globalAlpha = 0.14;
  context.fillStyle = halo;
  context.fillRect(80, 230, 640, 640);
  context.restore();
  context.save();
  context.globalAlpha = 0.5;
  for (let ray = 0; ray < 24; ray += 1) {
    const angle = (Math.PI * 2 * ray) / 24;
    const inner = ray % 2 === 0 ? 218 : 232;
    const outer = ray % 2 === 0 ? 292 : 270;
    line(context, cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner, cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer, settings.accent, ray % 2 === 0 ? 1.5 : 0.8);
  }
  circle(context, cx, cy, 206, settings.accent, false, 1.3);
  circle(context, cx, cy, 194, settings.primary, false, 0.8);
  context.restore();

  context.save();
  context.globalAlpha = 0.88;
  context.fillStyle = settings.background;
  context.beginPath();
  context.moveTo(232, 824);
  context.lineTo(280, 726);
  context.lineTo(325, 726);
  context.lineTo(344, 622);
  context.lineTo(376, 594);
  context.lineTo(376, 508);
  context.lineTo(400, 472);
  context.lineTo(424, 508);
  context.lineTo(424, 594);
  context.lineTo(456, 622);
  context.lineTo(475, 726);
  context.lineTo(520, 726);
  context.lineTo(568, 824);
  context.closePath();
  context.fill();
  stroke(context, settings.accent, 1.4);
  context.stroke();
  line(context, 218, 824, 582, 824, settings.accent, 1.5);
  context.restore();
  circle(context, 400, 466, 4, settings.primary, true);
}

function drawHeraldry(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  const cx = 400;
  const cy = 470;
  context.save();
  context.globalAlpha = 0.82;
  stroke(context, settings.accent, 2);
  context.beginPath();
  context.moveTo(cx, cy - 190);
  context.lineTo(cx + 142, cy - 146);
  context.lineTo(cx + 124, cy + 58);
  context.quadraticCurveTo(cx + 96, cy + 150, cx, cy + 206);
  context.quadraticCurveTo(cx - 96, cy + 150, cx - 124, cy + 58);
  context.lineTo(cx - 142, cy - 146);
  context.closePath();
  context.stroke();

  context.beginPath();
  context.moveTo(cx, cy - 158);
  context.lineTo(cx + 115, cy - 120);
  context.lineTo(cx + 100, cy + 43);
  context.quadraticCurveTo(cx + 78, cy + 125, cx, cy + 174);
  context.quadraticCurveTo(cx - 78, cy + 125, cx - 100, cy + 43);
  context.lineTo(cx - 115, cy - 120);
  context.closePath();
  context.globalAlpha = 0.55;
  context.stroke();
  line(context, cx - 100, cy - 24, cx + 100, cy - 24, settings.accent, 1.1);
  line(context, cx, cy - 150, cx, cy + 140, settings.accent, 1.1);
  context.restore();
  star(context, cx, cy - 94, 36, settings.primary);
  circle(context, cx, cy + 53, 34, settings.accent, false, 1.5);
  circle(context, cx, cy + 53, 18, settings.primary, false, 1);
  line(context, 250, 716, 550, 716, settings.accent, 1.2);
  for (let x = 278; x <= 522; x += 20) circle(context, x, 716, 2, settings.accent, true);
}

function drawOrbitalAtlas(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  const cx = 400;
  const cy = 411;
  context.save();
  context.globalAlpha = 0.64;
  context.translate(cx, cy);
  for (const [rx, ry, rotation] of [[112, 238, -0.2], [188, 288, 0.36], [262, 202, -0.72], [314, 122, 0.17]] as const) {
    context.beginPath();
    context.ellipse(0, 0, rx, ry, rotation, 0.12, Math.PI * 1.88);
    stroke(context, rotation === 0.36 ? settings.accent : settings.primary, rx > 200 ? 0.9 : 1.25);
    context.stroke();
  }
  circle(context, 0, 0, 59, settings.accent, false, 1.5);
  circle(context, 0, 0, 47, settings.primary, false, 0.8);
  circle(context, 0, 0, 24, settings.accent, true);
  context.restore();

  circle(context, 590, 258, 13, settings.primary, true);
  circle(context, 590, 258, 20, settings.accent, false, 1);
  circle(context, 256, 603, 7, settings.accent, true);
  circle(context, 256, 603, 13, settings.primary, false, 0.8);
  line(context, 112, 678, 688, 678, settings.accent, 0.8);
  for (let x = 124; x < 688; x += 28) line(context, x, 672, x, x % 3 === 0 ? 684 : 680, settings.primary, 0.8);
}

function drawSignalLattice(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  context.save();
  context.globalAlpha = 0.16;
  for (let x = 88; x < 712; x += 28) {
    line(context, x, 196, x, 360, settings.primary, 0.55);
    line(context, x, 816, x, 1000, settings.primary, 0.55);
  }
  for (let y = 196; y < 360; y += 28) line(context, 88, y, 712, y, settings.primary, 0.55);
  for (let y = 816; y < 1000; y += 28) line(context, 88, y, 712, y, settings.primary, 0.55);
  context.restore();

  const cx = 400;
  const cy = 258;
  context.save();
  context.globalAlpha = 0.7;
  stroke(context, settings.accent, 1.2);
  context.strokeRect(cx - 118, cy - 118, 236, 236);
  context.strokeRect(cx - 92, cy - 92, 184, 184);
  context.globalAlpha = 0.32;
  context.beginPath();
  context.arc(cx, cy, 68, 0, Math.PI * 2);
  context.stroke();
  line(context, cx - 118, cy, cx - 92, cy, settings.primary, 2);
  line(context, cx + 92, cy, cx + 118, cy, settings.primary, 2);
  line(context, cx, cy - 118, cx, cy - 92, settings.primary, 2);
  line(context, cx, cy + 92, cx, cy + 118, settings.primary, 2);
  context.restore();
  for (let index = 0; index < 8; index += 1) {
    const y = 390 + index * 70;
    const x = index % 2 === 0 ? 72 : 728;
    line(context, x - (index % 2 === 0 ? 58 : 0), y, x + (index % 2 === 0 ? 0 : 58), y, settings.accent, 2);
    circle(context, x, y, 4, settings.primary, true);
  }
}

function drawEditorialOrbit(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  context.save();
  context.globalAlpha = 0.94;
  context.fillStyle = settings.accent;
  context.beginPath();
  context.arc(570, 612, 168, 0, Math.PI * 2);
  context.fill();
  context.globalAlpha = 0.56;
  context.beginPath();
  context.arc(570, 612, 194, -Math.PI * 0.18, Math.PI * 0.88);
  stroke(context, settings.primary, 1.4);
  context.stroke();
  context.restore();

  line(context, 112, 500, 112, 796, settings.primary, 2);
  line(context, 112, 796, 282, 796, settings.primary, 2);
  circle(context, 112, 500, 4, settings.accent, true);
  circle(context, 112, 796, 4, settings.primary, true);
  line(context, 422, 836, 690, 836, settings.accent, 1.4);
}

function drawRibbonArch(context: CanvasRenderingContext2D, settings: CoverStudioDesignSettings): void {
  context.save();
  context.globalAlpha = 0.86;
  context.beginPath();
  context.moveTo(194, 646);
  context.lineTo(194, 444);
  context.bezierCurveTo(194, 282, 272, 196, 400, 196);
  context.bezierCurveTo(528, 196, 606, 282, 606, 444);
  context.lineTo(606, 646);
  context.closePath();
  stroke(context, settings.accent, 2);
  context.stroke();
  context.globalAlpha = 0.56;
  context.beginPath();
  context.moveTo(228, 646);
  context.lineTo(228, 450);
  context.bezierCurveTo(228, 310, 290, 234, 400, 234);
  context.bezierCurveTo(510, 234, 572, 310, 572, 450);
  context.lineTo(572, 646);
  stroke(context, settings.primary, 1.1);
  context.stroke();
  context.restore();

  context.save();
  context.globalAlpha = 0.34;
  context.beginPath();
  context.moveTo(188, 548);
  context.bezierCurveTo(318, 482, 454, 634, 612, 544);
  context.bezierCurveTo(542, 672, 340, 690, 188, 548);
  context.closePath();
  context.fillStyle = settings.accent;
  context.fill();
  context.restore();
  circle(context, 400, 214, 4, settings.primary, true);
}

/**
 * Draws the cover background and original decorative art in a stable 800×1200
 * coordinate space. The caller paints optional user artwork afterwards, then
 * paints all text from the same template layout used by the preview and export.
 */
export function drawCoverStudioArtwork(
  context: CanvasRenderingContext2D,
  template: CoverStudioTemplate,
  settings: CoverStudioDesignSettings,
  width = ART_WIDTH,
  height = ART_HEIGHT,
): void {
  if (!context || width <= 0 || height <= 0) throw new RangeError("A valid canvas context and dimensions are required.");
  context.save();
  context.scale(width / ART_WIDTH, height / ART_HEIGHT);
  context.fillStyle = settings.background;
  context.fillRect(0, 0, ART_WIDTH, ART_HEIGHT);

  if (settings.showDecorations) {
    switch (template.artStyle) {
      case "gilded-botanical": drawGildedBotanical(context, settings); break;
      case "clothbound-archival": drawClothbound(context, settings); break;
      case "astral-archive": drawAstralArchive(context, settings); break;
      case "pressed-garden": drawPressedGarden(context, settings); break;
      case "moonflower": drawMoonflower(context, settings); break;
      case "celestial-tide": drawCelestialTide(context, settings); break;
      case "sunspire": drawSunspire(context, settings); break;
      case "relic-heraldry": drawHeraldry(context, settings); break;
      case "orbital-atlas": drawOrbitalAtlas(context, settings); break;
      case "signal-lattice": drawSignalLattice(context, settings); break;
      case "editorial-orbit": drawEditorialOrbit(context, settings); break;
      case "ribbon-arch": drawRibbonArch(context, settings); break;
    }
  }
  if (settings.showFrame) drawFrame(context, template, settings);
  context.restore();
}

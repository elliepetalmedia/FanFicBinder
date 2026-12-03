import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import {
  COVER_IMAGE_LIMITS,
  CoverImageError,
  createCoverSettings,
  decodeCoverImage,
  renderCoverImage,
  validateCoverPreviewPng,
  type CoverImageFormat,
} from "../client/src/lib/coverImage";

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function uint32be(value: number): Uint8Array {
  return Uint8Array.of(value >>> 24, value >>> 16, value >>> 8, value);
}

function pngChunk(name: string, data: Uint8Array): Uint8Array {
  const type = new TextEncoder().encode(name);
  return concat([uint32be(data.length), type, data, uint32be(crc32(concat([type, data])))]);
}

function makePng(width = 12, height = 18, animated = false, colorProfile?: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  header.set(uint32be(width));
  header.set(uint32be(height), 4);
  header[8] = 8;
  header[9] = 6;
  return concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    pngChunk("IHDR", header),
    ...(colorProfile ? [pngChunk("iCCP", concat([new TextEncoder().encode("bounded-profile"), Uint8Array.of(0, 0), colorProfile]))] : []),
    ...(animated ? [pngChunk("acTL", Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 0))] : []),
    pngChunk("IDAT", Uint8Array.of(0)),
    pngChunk("IEND", new Uint8Array()),
  ]);
}

function makeJpeg(width = 12, height = 18): Uint8Array {
  return Uint8Array.of(
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >>> 8) & 0xff, height & 0xff, (width >>> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0xff, 0xda,
  );
}

function installBitmapDecoder(
  decode: (source: ImageBitmapSource, options?: ImageBitmapOptions) => Promise<ImageBitmap>,
) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
  Object.defineProperty(globalThis, "createImageBitmap", { configurable: true, value: decode });
  return () => {
    if (original) Object.defineProperty(globalThis, "createImageBitmap", original);
    else Reflect.deleteProperty(globalThis, "createImageBitmap");
  };
}

function bitmap(width: number, height: number, onClose = () => {}): ImageBitmap {
  return { width, height, close: onClose } as unknown as ImageBitmap;
}

test("decodes actual JPEG bytes regardless of the declared MIME type and closes once", async () => {
  let decodeOptions: ImageBitmapOptions | undefined;
  let closeCount = 0;
  const restore = installBitmapDecoder(async (_source, options) => {
    decodeOptions = options;
    return bitmap(18, 12, () => closeCount++);
  });
  try {
    const file = new Blob([makeJpeg()], { type: "image/png" });
    const image = await decodeCoverImage(file);
    assert.equal(image.format, "image/jpeg");
    assert.equal(image.width, 18);
    assert.equal(image.height, 12);
    assert.equal(image.sourceBytes, file.size);
    assert.equal(decodeOptions?.imageOrientation, "from-image");
    assert.equal(decodeOptions?.colorSpaceConversion, "default");
    image.close();
    image.close();
    assert.equal(closeCount, 1);
  } finally {
    restore();
  }
});

test("bounds compressed PNG color profiles while retaining valid profiles for color-aware decoding", async () => {
  let decoderCalls = 0;
  let receivedProfile = false;
  const restore = installBitmapDecoder(async (source) => {
    decoderCalls += 1;
    receivedProfile = new TextDecoder().decode(new Uint8Array(await (source as Blob).arrayBuffer())).includes("iCCP");
    return bitmap(12, 18);
  });
  const profile = new Uint8Array(128);
  profile.set(Uint8Array.of(0, 0, 0, 128));
  profile.set(new TextEncoder().encode("acsp"), 36);
  try {
    const validPng = makePng(12, 18, false, new Uint8Array(deflateSync(profile)));
    const image = await decodeCoverImage(new Blob([validPng]));
    assert.equal(receivedProfile, true);
    image.close();
    await validateCoverPreviewPng(validPng);
    await validateCoverPreviewPng(makeJpeg());

    const oversizedProfile = new Uint8Array(COVER_IMAGE_LIMITS.maxPngColorProfileBytes + 1);
    oversizedProfile.set(Uint8Array.of(0, 16, 0, 1));
    oversizedProfile.set(new TextEncoder().encode("acsp"), 36);
    const oversizedPng = makePng(12, 18, false, new Uint8Array(deflateSync(oversizedProfile)));
    await assert.rejects(decodeCoverImage(new Blob([oversizedPng])),
      (error: unknown) => error instanceof CoverImageError && error.code === "image-limit");
    await assert.rejects(validateCoverPreviewPng(oversizedPng),
      (error: unknown) => error instanceof CoverImageError && error.code === "image-limit");
    assert.equal(decoderCalls, 1);
  } finally {
    restore();
  }
});

test("validates PNG bytes, animation markers, unsupported formats, and invalid image dimensions before decoding", async () => {
  let calls = 0;
  const restore = installBitmapDecoder(async () => {
    calls += 1;
    return bitmap(12, 18);
  });
  try {
    const valid = await decodeCoverImage(new Blob([makePng()], { type: "text/html" }));
    assert.equal(valid.format, "image/png");
    valid.close();
    await assert.rejects(decodeCoverImage(new Blob([makePng(12, 18, true)])), (error: unknown) =>
      error instanceof CoverImageError && error.code === "unsupported-format");
    await assert.rejects(decodeCoverImage(new Blob([new TextEncoder().encode("<svg/>")], { type: "image/svg+xml" })),
      (error: unknown) => error instanceof CoverImageError && error.code === "unsupported-format");
    await assert.rejects(decodeCoverImage(new Blob([makePng(4_096, 4_096)])),
      (error: unknown) => error instanceof CoverImageError && error.code === "image-limit");
    assert.equal(calls, 1);
  } finally {
    restore();
  }
});

test("rejects oversized, malformed, and browser-misdecoded images with bounded errors", async () => {
  const restore = installBitmapDecoder(async () => bitmap(0, 12));
  try {
    await assert.rejects(decodeCoverImage(new Blob([new Uint8Array(COVER_IMAGE_LIMITS.maxInputBytes + 1)])),
      (error: unknown) => error instanceof CoverImageError && error.code === "image-limit");
    await assert.rejects(decodeCoverImage(new Blob([Uint8Array.of(0xff, 0xd8)])),
      (error: unknown) => error instanceof CoverImageError && error.code === "invalid-image");
    await assert.rejects(decodeCoverImage(new Blob([makePng()])),
      (error: unknown) => error instanceof CoverImageError && error.code === "image-limit");
  } finally {
    restore();
  }
  const restoreMismatch = installBitmapDecoder(async () => bitmap(13, 18));
  try {
    await assert.rejects(decodeCoverImage(new Blob([makePng(12, 18)])),
      (error: unknown) => error instanceof CoverImageError && error.code === "invalid-image");
  } finally {
    restoreMismatch();
  }
});

test("closes a bitmap that resolves after its decode request is cancelled", async () => {
  let finish: ((value: ImageBitmap) => void) | undefined;
  let closed = 0;
  const restore = installBitmapDecoder(() => new Promise((resolve) => { finish = resolve; }));
  const controller = new AbortController();
  try {
    const pending = decodeCoverImage(new Blob([makePng()]), { signal: controller.signal });
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    await assert.rejects(pending, (error: unknown) => error instanceof CoverImageError && error.code === "cancelled");
    finish?.(bitmap(12, 18, () => closed++));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closed, 1);
  } finally {
    restore();
  }
});

test("creates frozen settings for cover ratios and avoids upscaling", () => {
  const small = createCoverSettings({ width: 400, height: 600 }, {
    aspect: "2:3", resolution: "small", fit: "fit", format: "image/png",
  });
  assert.deepEqual([small.width, small.height], [400, 600]);
  assert.equal(Object.isFrozen(small), true);

  const enlarged = createCoverSettings({ width: 400, height: 600 }, {
    aspect: "2:3", resolution: "small", fit: "fit", format: "image/png", allowUpscaling: true,
  });
  assert.deepEqual([enlarged.width, enlarged.height], [800, 1_200]);

  const landscapeFill = createCoverSettings({ width: 1_600, height: 900 }, {
    aspect: "2:3", resolution: "standard", fit: "fill", cropX: 1, cropY: 0.5, format: "image/jpeg",
  });
  assert.deepEqual([landscapeFill.width, landscapeFill.height], [600, 900]);
  assert.equal(landscapeFill.background, "#FFFFFF");

  const existing = createCoverSettings({ width: 1_200, height: 1_800 }, {
    aspect: "existing", existingAspectRatio: 0.75, resolution: "high", fit: "fill", format: "image/png",
  });
  assert.deepEqual([existing.width, existing.height], [1_199, 1_599]);
  assert.equal(existing.aspectRatio, 0.75);
});

test("fit keeps the largest canvas that avoids enlargement and fill matches the rounded output ratio", async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const drawn: unknown[][] = [];
  let canvas: { width: number; height: number };
  canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ clearRect() {}, fillRect() {}, drawImage: (...args: unknown[]) => drawn.push(args) }),
    toBlob(callback: BlobCallback) {
      callback(new Blob([makePng(canvas.width, canvas.height)], { type: "image/png" }));
    },
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
  try {
    const landscape = { bitmap: bitmap(180, 120), width: 180, height: 120, format: "image/png" as CoverImageFormat, sourceBytes: 1, close() {} };
    const fit = createCoverSettings(landscape, { aspect: "2:3", resolution: "small", fit: "fit", format: "image/png" });
    assert.deepEqual([fit.width, fit.height], [180, 270]);
    await renderCoverImage(landscape, fit);
    assert.deepEqual(drawn.pop()?.slice(1), [0, 75, 180, 120]);

    const panoramic = { bitmap: bitmap(1, 4_096), width: 1, height: 4_096, format: "image/png" as CoverImageFormat, sourceBytes: 1, close() {} };
    const fill = createCoverSettings(panoramic, {
      aspect: "existing", existingAspectRatio: 1 / 4_096, resolution: "small", fit: "fill", cropY: 0, format: "image/png",
    });
    assert.deepEqual([fill.width, fill.height], [1, 1_200]);
    await renderCoverImage(panoramic, fill);
    assert.deepEqual(drawn.pop()?.slice(1), [0, 0, 1, 1_200, 0, 0, 1, 1_200]);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("rejects invalid aspect, crop, output, and transparency combinations", async () => {
  const source = { width: 800, height: 1_200 };
  const base = { aspect: "2:3" as const, resolution: "standard" as const, fit: "fill" as const, format: "image/png" as const };
  assert.throws(() => createCoverSettings(source, { ...base, aspect: "existing", existingAspectRatio: 0 }), CoverImageError);
  assert.throws(() => createCoverSettings(source, { ...base, cropX: 1.1 }), CoverImageError);
  assert.throws(() => createCoverSettings(source, { ...base, format: "image/jpeg", background: null }), CoverImageError);
  assert.throws(() => createCoverSettings(source, { ...base, quality: 0.99 }), CoverImageError);
  assert.throws(() => createCoverSettings({ width: 4_096, height: 4_096 }, { ...base, allowUpscaling: true }), CoverImageError);
  const valid = createCoverSettings(source, { ...base, allowUpscaling: true });
  const forged = { ...valid, width: 1_200, height: 800 };
  const decoded = { bitmap: bitmap(source.width, source.height), ...source, format: "image/png" as CoverImageFormat, sourceBytes: 1, close() {} };
  await assert.rejects(renderCoverImage(decoded, forged), CoverImageError);
});

test("uses fit geometry and transparent PNG output without distortion", async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  let clear: number[] = [];
  let fill: number[] = [];
  let draw: unknown[] = [];
  let outputType = "";
  let outputQuality: number | undefined;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      clearRect: (...args: number[]) => { clear = args; },
      fillRect: (...args: number[]) => { fill = args; },
      drawImage: (...args: unknown[]) => { draw = args; },
      set fillStyle(_value: string) {},
    }),
    toBlob(callback: BlobCallback, type?: string, quality?: number) {
      outputType = type ?? "";
      outputQuality = quality;
      callback(new Blob([makePng(canvas.width, canvas.height)], { type: "image/png" }));
    },
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
  try {
    const source = { bitmap: bitmap(400, 600), width: 400, height: 600, format: "image/png" as CoverImageFormat, sourceBytes: 1, close() {} };
    const settings = createCoverSettings({ width: source.width, height: source.height }, {
      aspect: "2:3", resolution: "small", fit: "fit", format: "image/png", allowUpscaling: true,
    });
    const rendered = await renderCoverImage(source, settings);
    assert.deepEqual([rendered.width, rendered.height], [800, 1_200]);
    assert.equal(rendered.format, "image/png");
    assert.equal(outputType, "image/png");
    assert.equal(outputQuality, undefined);
    assert.deepEqual(clear, [0, 0, 800, 1_200]);
    assert.deepEqual(draw.slice(1), [0, 0, 800, 1_200]);
    assert.deepEqual(fill, []);
    assert.equal(canvas.width, 0);
    assert.equal(canvas.height, 0);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("fills and crops landscape sources, composites JPEG backgrounds, and validates the encoded format", async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const drawCalls: unknown[][] = [];
  const fillColors: string[] = [];
  let outputType = "";
  let outputQuality: number | undefined;
  let canvas: { width: number; height: number };
  canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      clearRect() {},
      fillRect() {},
      drawImage: (...args: unknown[]) => drawCalls.push(args),
      set fillStyle(value: string) { fillColors.push(value); },
    }),
    toBlob(callback: BlobCallback, type?: string, quality?: number) {
      outputType = type ?? "";
      outputQuality = quality;
      callback(new Blob([makeJpeg(canvas.width, canvas.height)], { type: "image/jpeg" }));
    },
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
  try {
    const source = { bitmap: bitmap(1_200, 600), width: 1_200, height: 600, format: "image/jpeg" as CoverImageFormat, sourceBytes: 1, close() {} };
    const settings = createCoverSettings({ width: source.width, height: source.height }, {
      aspect: "2:3", resolution: "standard", fit: "fill", cropX: 0.75, cropY: 0,
      format: "image/jpeg", background: "#102030", quality: 0.82,
    });
    const rendered = await renderCoverImage(source, settings);
    assert.deepEqual([rendered.width, rendered.height], [400, 600]);
    assert.equal(outputType, "image/jpeg");
    assert.equal(outputQuality, 0.82);
    assert.deepEqual(fillColors, ["#102030"]);
    assert.equal(drawCalls.length, 1);
    assert.deepEqual(drawCalls[0].slice(1), [600, 0, 400, 600, 0, 0, 400, 600]);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("rejects oversized encoded images and promptly releases canvas resources when rendering is cancelled", async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const source = { bitmap: bitmap(400, 600), width: 400, height: 600, format: "image/png" as CoverImageFormat, sourceBytes: 1, close() {} };
  const settings = createCoverSettings({ width: source.width, height: source.height }, {
    aspect: "2:3", resolution: "small", fit: "fit", format: "image/png", allowUpscaling: true,
  });
  let canvas: { width: number; height: number };
  canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ clearRect() {}, fillRect() {}, drawImage() {}, imageSmoothingEnabled: true, imageSmoothingQuality: "high" }),
    toBlob(callback: BlobCallback) {
      callback(new Blob([new Uint8Array(COVER_IMAGE_LIMITS.maxOutputBytes + 1)], { type: "image/png" }));
    },
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
  try {
    await assert.rejects(renderCoverImage(source, settings), (error: unknown) =>
      error instanceof CoverImageError && error.code === "output-limit");
    assert.equal(canvas.width, 0);
    assert.equal(canvas.height, 0);

    let complete: BlobCallback | undefined;
    canvas.toBlob = (callback) => { complete = callback; };
    const controller = new AbortController();
    const pending = renderCoverImage(source, settings, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, (error: unknown) => error instanceof CoverImageError && error.code === "cancelled");
    assert.equal(canvas.width, 0);
    assert.equal(canvas.height, 0);
    complete?.(new Blob([makePng(800, 1_200)], { type: "image/png" }));
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

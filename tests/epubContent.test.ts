import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { countEpubWords, createSafeCoverThumbnail, EPUB_CONTENT_LIMITS, inspectSafeRasterHeader } from "../client/src/lib/epubContent";

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((total, part) => total + part.byteLength, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function writeUint32BE(value: number): Uint8Array {
  return Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    crc ^= bytes[index];
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(name: string, data: Uint8Array): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const crcInput = concatBytes([nameBytes, data]);
  return concatBytes([writeUint32BE(data.byteLength), nameBytes, data, writeUint32BE(crc32(crcInput))]);
}

function makePng(width: number, height: number, animated = false, colorProfile?: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  header.set(writeUint32BE(width), 0);
  header.set(writeUint32BE(height), 4);
  header[8] = 8;
  header[9] = 6;
  const scanline = new Uint8Array(width * 4 + 1);
  const pixels = Buffer.alloc(scanline.byteLength * height);
  for (let y = 0; y < height; y += 1) pixels.set(scanline, y * scanline.byteLength);
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    pngChunk("IHDR", header),
  ];
  if (colorProfile) {
    parts.push(pngChunk("iCCP", concatBytes([
      new TextEncoder().encode("bounded-profile"), Uint8Array.of(0, 0), colorProfile,
    ])));
  }
  if (animated) parts.push(pngChunk("acTL", Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 0)));
  parts.push(pngChunk("IDAT", new Uint8Array(deflateSync(pixels))));
  parts.push(pngChunk("IEND", new Uint8Array()));
  return concatBytes(parts);
}

function makeJpeg(width: number, height: number): Uint8Array {
  return Uint8Array.of(
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >>> 8) & 0xff, height & 0xff,
    (width >>> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xda,
  );
}

function webpChunk(name: string, data: Uint8Array): Uint8Array {
  return concatBytes([
    new TextEncoder().encode(name),
    Uint8Array.of(data.byteLength & 0xff, (data.byteLength >>> 8) & 0xff, (data.byteLength >>> 16) & 0xff, (data.byteLength >>> 24) & 0xff),
    data,
    ...(data.byteLength & 1 ? [Uint8Array.of(0)] : []),
  ]);
}

function makeWebp(width: number, height: number, animated = false): Uint8Array {
  const extended = new Uint8Array(10);
  extended[0] = animated ? 0x02 : 0;
  const widthMinusOne = width - 1;
  const heightMinusOne = height - 1;
  extended[4] = widthMinusOne & 0xff;
  extended[5] = (widthMinusOne >>> 8) & 0xff;
  extended[6] = (widthMinusOne >>> 16) & 0xff;
  extended[7] = heightMinusOne & 0xff;
  extended[8] = (heightMinusOne >>> 8) & 0xff;
  extended[9] = (heightMinusOne >>> 16) & 0xff;
  const frame = new Uint8Array(10);
  frame[3] = 0x9d;
  frame[4] = 0x01;
  frame[5] = 0x2a;
  frame[6] = width & 0xff;
  frame[7] = (width >>> 8) & 0x3f;
  frame[8] = height & 0xff;
  frame[9] = (height >>> 8) & 0x3f;
  const chunks = concatBytes([webpChunk("VP8X", extended), webpChunk("VP8 ", frame)]);
  const riffSize = 4 + chunks.byteLength;
  return concatBytes([
    new TextEncoder().encode("RIFF"),
    Uint8Array.of(riffSize & 0xff, (riffSize >>> 8) & 0xff, (riffSize >>> 16) & 0xff, (riffSize >>> 24) & 0xff),
    new TextEncoder().encode("WEBP"),
    chunks,
  ]);
}

export async function runEpubContentTests(): Promise<void> {
  assert.equal(countEpubWords("They’re reading 123 books.", "en"), 4);
  assert.ok(countEpubWords("東京はきれいです。", "ja") > 0);
  assert.ok([1, 2].includes(countEpubWords("well-read", "en")));
  assert.throws(() => countEpubWords("x".repeat(32_769), "en"), /bounded segments/);

  const segmenter = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
  try {
    Object.defineProperty(Intl, "Segmenter", { configurable: true, writable: true, value: undefined });
    assert.equal(countEpubWords("They’re well-read 12,345 中文"), 5);
  } finally {
    if (segmenter) Object.defineProperty(Intl, "Segmenter", segmenter);
  }

  assert.deepEqual(inspectSafeRasterHeader(makePng(120, 240)), { format: "image/png", width: 120, height: 240 });
  assert.deepEqual(inspectSafeRasterHeader(makeJpeg(120, 240)), { format: "image/jpeg", width: 120, height: 240 });
  assert.deepEqual(inspectSafeRasterHeader(makeWebp(120, 240)), { format: "image/webp", width: 120, height: 240 });
  const png = makePng(2, 3);
  assert.throws(() => inspectSafeRasterHeader(concatBytes([png.subarray(0, 33), png.subarray(8)])), /conflicting dimensions/);
  const jpeg = makeJpeg(2, 3);
  assert.throws(() => inspectSafeRasterHeader(concatBytes([jpeg.subarray(0, jpeg.length - 2), jpeg.subarray(2)])), /conflicting dimensions/);
  const webp = makeWebp(2, 3);
  webp[24] = 2;
  assert.throws(() => inspectSafeRasterHeader(webp), /conflicting dimensions/);
  assert.throws(() => inspectSafeRasterHeader(makePng(5_000, 1)), /dimensions/);
  assert.throws(() => inspectSafeRasterHeader(makePng(1, 1, true)), /Animated PNG/);
  assert.throws(() => inspectSafeRasterHeader(makeWebp(1, 1, true)), /Animated/);
  assert.throws(() => inspectSafeRasterHeader(new Uint8Array(EPUB_CONTENT_LIMITS.maxCoverBytes + 1)), /size limit/);
  assert.throws(() => inspectSafeRasterHeader(Uint8Array.of(0x89, 0x50, 0x4e, 0x47)), /unsupported/);

  const originalDecoder = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
  let decoderCalls = 0;
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    value: async () => {
      decoderCalls += 1;
      throw new Error("native image decoder should not run");
    },
  });
  try {
    const invalidProfile = new Uint8Array(deflateSync(Uint8Array.of(1, 2, 3)));
    const preview = await createSafeCoverThumbnail(makePng(1, 1, false, invalidProfile));
    assert.equal(decoderCalls, 0);
    assert.match(preview.note ?? "", /could not be decoded safely/);
  } finally {
    if (originalDecoder) Object.defineProperty(globalThis, "createImageBitmap", originalDecoder);
    else Reflect.deleteProperty(globalThis, "createImageBitmap");
  }

  const profile = new Uint8Array(128);
  profile.set(Uint8Array.of(0, 0, 0, 128));
  profile.set(new TextEncoder().encode("acsp"), 36);
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalPreviewDecoder = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
  let previewDecoderCalls = 0;
  let closeCount = 0;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage() {} }),
    toBlob(callback: BlobCallback) {
      callback(new Blob(["thumbnail"], { type: "image/png" }));
    },
  } as unknown as HTMLCanvasElement;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: () => canvas },
  });
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    value: async () => {
      previewDecoderCalls += 1;
      return { width: 1, height: 1, close: () => closeCount++ } as unknown as ImageBitmap;
    },
  });
  try {
    const preview = await createSafeCoverThumbnail(makePng(1, 1, false, new Uint8Array(deflateSync(profile))));
    assert.equal(previewDecoderCalls, 1);
    assert.ok(preview.blob instanceof Blob);
    assert.deepEqual([preview.width, preview.height], [1, 1]);
    assert.equal(closeCount, 1);
    assert.deepEqual([canvas.width, canvas.height], [0, 0]);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
    if (originalPreviewDecoder) Object.defineProperty(globalThis, "createImageBitmap", originalPreviewDecoder);
    else Reflect.deleteProperty(globalThis, "createImageBitmap");
  }
}

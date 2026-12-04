import { EPUB_CONTENT_LIMITS, inspectSafeRasterHeader, type SafeRasterHeader } from "./epubContent";

export type CoverImageFormat = "image/jpeg" | "image/png";
export type CoverAspect = "original" | "2:3" | "existing";
export type CoverResolution = "small" | "standard" | "high";
export type CoverFit = "fit" | "fill";

export type CoverImageErrorCode =
  | "unsupported-format"
  | "color-profile-unsupported"
  | "invalid-image"
  | "image-limit"
  | "decode-failed"
  | "decode-timeout"
  | "encoding-timeout"
  | "encoding-failed"
  | "output-limit"
  | "invalid-settings"
  | "cancelled";

const ERROR_MESSAGES: Record<CoverImageErrorCode, string> = {
  "unsupported-format": "Choose a JPEG or PNG image. Animated and SVG images are not supported.",
  "color-profile-unsupported": "This browser cannot safely process the embedded PNG color profile. Try another PNG or a JPEG.",
  "invalid-image": "This image is malformed or could not be read.",
  "image-limit": "This image exceeds the supported size or dimension limits.",
  "decode-failed": "This browser could not decode the image safely.",
  "decode-timeout": "Image decoding exceeded the safe processing time limit.",
  "encoding-timeout": "Cover rendering exceeded the safe processing time limit.",
  "encoding-failed": "The adjusted cover could not be encoded as the selected image format.",
  "output-limit": "The generated cover exceeds the 8 MiB output limit. Choose a smaller resolution or another format.",
  "invalid-settings": "The cover adjustment settings are invalid.",
  cancelled: "Image processing was cancelled.",
};

export class CoverImageError extends Error {
  readonly code: CoverImageErrorCode;

  constructor(code: CoverImageErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "CoverImageError";
    this.code = code;
  }
}

export interface DecodedCoverImage {
  readonly bitmap: ImageBitmap;
  readonly width: number;
  readonly height: number;
  readonly format: CoverImageFormat;
  readonly sourceBytes: number;
  close(): void;
}

export interface CoverSettingsOptions {
  aspect: CoverAspect;
  existingAspectRatio?: number;
  resolution: CoverResolution;
  fit: CoverFit;
  cropX?: number;
  cropY?: number;
  background?: string | null;
  format: CoverImageFormat;
  quality?: number;
  allowUpscaling?: boolean;
}

export interface CoverRenderSettings {
  readonly aspect: CoverAspect;
  readonly aspectRatio: number;
  readonly width: number;
  readonly height: number;
  readonly resolution: CoverResolution;
  readonly fit: CoverFit;
  readonly cropX: number;
  readonly cropY: number;
  readonly background: string | null;
  readonly format: CoverImageFormat;
  readonly quality: number;
  readonly allowUpscaling: boolean;
}

export interface PreparedCoverImage {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  readonly format: CoverImageFormat;
  readonly bytes: number;
}

export interface CoverProcessingOptions {
  signal?: AbortSignal;
}

export const COVER_IMAGE_LIMITS = Object.freeze({
  maxInputBytes: EPUB_CONTENT_LIMITS.maxCoverBytes,
  maxDimension: EPUB_CONTENT_LIMITS.maxCoverDimension,
  maxPixels: EPUB_CONTENT_LIMITS.maxCoverPixels,
  maxDecodedBytes: 32 * 1024 * 1024,
  maxOutputBytes: EPUB_CONTENT_LIMITS.maxCoverBytes,
  maxProcessingMs: EPUB_CONTENT_LIMITS.coverDecodeMs,
  maxOutputDimension: 4_096,
  maxOutputPixels: 4_000_000,
  maxPngColorProfileBytes: 1024 * 1024,
});

const RESOLUTION_LONG_EDGE: Record<CoverResolution, number> = {
  small: 1_200,
  standard: 1_800,
  high: 2_400,
};
const PROFILE_DECOMPRESSION_CHUNK_BYTES = 4 * 1024;

function abortIfNeeded(signal?: AbortSignal): void {
  if (signal?.aborted) throw new CoverImageError("cancelled");
}

function safeHeader(bytes: Uint8Array): Omit<SafeRasterHeader, "format"> & { format: CoverImageFormat } {
  try {
    const header = inspectSafeRasterHeader(bytes);
    if (header.format !== "image/jpeg" && header.format !== "image/png") {
      throw new CoverImageError("unsupported-format");
    }
    if (header.width * header.height * 4 > COVER_IMAGE_LIMITS.maxDecodedBytes) {
      throw new CoverImageError("image-limit");
    }
    return { format: header.format as CoverImageFormat, width: header.width, height: header.height };
  } catch (error) {
    if (error instanceof CoverImageError) throw error;
    if (error instanceof RangeError && /size|dimension/.test(error.message)) throw new CoverImageError("image-limit");
    if (error instanceof Error && /unsupported for safe preview|Animated/.test(error.message)) throw new CoverImageError("unsupported-format");
    throw new CoverImageError("invalid-image");
  }
}

async function validatePngColorProfiles(bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const length = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const start = offset + 8;
    const end = start + length;
    if (type === "iCCP") {
      let nameEnd = start;
      while (nameEnd < end && bytes[nameEnd] !== 0 && nameEnd - start <= 79) nameEnd += 1;
      if (nameEnd >= end || nameEnd - start > 79 || bytes[nameEnd + 1] !== 0 || nameEnd + 2 >= end) {
        throw new CoverImageError("invalid-image");
      }
      if (typeof DecompressionStream === "undefined") throw new CoverImageError("color-profile-unsupported");
      const compressed = bytes.subarray(nameEnd + 2, end);
      let decompressor: DecompressionStream;
      try {
        decompressor = new DecompressionStream("deflate");
      } catch {
        throw new CoverImageError("color-profile-unsupported");
      }
      let stream: ReadableStream<Uint8Array>;
      try {
        let compressedOffset = 0;
        const compressedStream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (signal?.aborted) {
              controller.error(new CoverImageError("cancelled"));
              return;
            }
            if (compressedOffset >= compressed.byteLength) {
              controller.close();
              return;
            }
            const end = Math.min(compressedOffset + PROFILE_DECOMPRESSION_CHUNK_BYTES, compressed.byteLength);
            controller.enqueue(compressed.subarray(compressedOffset, end));
            compressedOffset = end;
          },
        });
        stream = compressedStream.pipeThrough(decompressor);
      } catch {
        throw new CoverImageError("invalid-image");
      }
      const reader = stream.getReader();
      const cancel = () => { void reader.cancel().catch(() => {}); };
      signal?.addEventListener("abort", cancel, { once: true });
      let total = 0;
      let declaredSize: number | undefined;
      const prefix = new Uint8Array(4);
      try {
        while (true) {
          abortIfNeeded(signal);
          const { done, value } = await reader.read();
          if (done) break;
          const available = Math.min(value.byteLength, 4 - total);
          if (available > 0) prefix.set(value.subarray(0, available), total);
          total += value.byteLength;
          if (total > COVER_IMAGE_LIMITS.maxPngColorProfileBytes) {
            throw new CoverImageError("image-limit");
          }
          if (declaredSize === undefined && total >= 4) {
            declaredSize = new DataView(prefix.buffer).getUint32(0, false);
            if (declaredSize < 128) throw new CoverImageError("invalid-image");
            if (declaredSize > COVER_IMAGE_LIMITS.maxPngColorProfileBytes) throw new CoverImageError("image-limit");
          }
          if (declaredSize !== undefined && total > declaredSize) throw new CoverImageError("invalid-image");
        }
      } catch (error) {
        cancel();
        if (error instanceof CoverImageError) throw error;
        if (signal?.aborted) throw new CoverImageError("cancelled");
        throw new CoverImageError("invalid-image");
      } finally {
        signal?.removeEventListener("abort", cancel);
        reader.releaseLock();
      }
      if (declaredSize === undefined || total !== declaredSize) throw new CoverImageError("invalid-image");
    }
    offset = end + 4;
    if (type === "IEND") break;
  }
}

/** Preflights a local PNG before any native image preview decoder is called. */
export async function validateCoverPreviewPng(bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
  const isPng = bytes.byteLength >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
    bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (!isPng) return;
  abortIfNeeded(signal);
  safeHeader(bytes);
  await validatePngColorProfiles(bytes, signal);
  abortIfNeeded(signal);
}

function waitForBitmap(
  file: Blob,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<ImageBitmap> {
  if (typeof createImageBitmap !== "function") return Promise.reject(new CoverImageError("decode-failed"));
  abortIfNeeded(signal);

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      callback();
    };
    const abort = () => finish(() => reject(new CoverImageError("cancelled")));
    const timeout = setTimeout(() => finish(() => reject(new CoverImageError("decode-timeout"))), timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });

    let decoding: Promise<ImageBitmap>;
    try {
      decoding = createImageBitmap(file, { imageOrientation: "from-image", colorSpaceConversion: "default" });
    } catch {
      finish(() => reject(new CoverImageError("decode-failed")));
      return;
    }
    decoding.then((bitmap) => {
      if (settled || signal?.aborted) {
        bitmap.close();
        if (!settled) finish(() => reject(new CoverImageError("cancelled")));
        return;
      }
      finish(() => resolve(bitmap));
    }, () => finish(() => reject(new CoverImageError("decode-failed"))));
  });
}

/** Checks actual JPEG/PNG bytes before invoking the browser image decoder. */
export async function decodeCoverImage(file: Blob, options: CoverProcessingOptions = {}): Promise<DecodedCoverImage> {
  if (file.size <= 0 || file.size > COVER_IMAGE_LIMITS.maxInputBytes) throw new CoverImageError("image-limit");
  abortIfNeeded(options.signal);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), COVER_IMAGE_LIMITS.maxProcessingMs);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    abortIfNeeded(options.signal);
    const header = safeHeader(bytes);
    if (header.format === "image/png") await validatePngColorProfiles(bytes, controller.signal);
    abortIfNeeded(options.signal);
    const typedImage = new Blob([bytes], { type: header.format });
    const bitmap = await waitForBitmap(typedImage, controller.signal, COVER_IMAGE_LIMITS.maxProcessingMs);
    try {
      abortIfNeeded(options.signal);
      if (!Number.isSafeInteger(bitmap.width) || !Number.isSafeInteger(bitmap.height) ||
          bitmap.width < 1 || bitmap.height < 1 || bitmap.width > COVER_IMAGE_LIMITS.maxDimension ||
          bitmap.height > COVER_IMAGE_LIMITS.maxDimension || bitmap.width * bitmap.height > COVER_IMAGE_LIMITS.maxPixels ||
          bitmap.width * bitmap.height * 4 > COVER_IMAGE_LIMITS.maxDecodedBytes) {
        throw new CoverImageError("image-limit");
      }
      if (!((bitmap.width === header.width && bitmap.height === header.height) ||
            (bitmap.width === header.height && bitmap.height === header.width))) {
        throw new CoverImageError("invalid-image");
      }
      let open = true;
      return {
        bitmap,
        width: bitmap.width,
        height: bitmap.height,
        format: header.format,
        sourceBytes: file.size,
        close() {
          if (!open) return;
          open = false;
          bitmap.close();
        },
      };
    } catch (error) {
      bitmap.close();
      throw error;
    }
  } catch (error) {
    if (options.signal?.aborted) throw new CoverImageError("cancelled");
    if (controller.signal.aborted) throw new CoverImageError("decode-timeout");
    if (error instanceof CoverImageError) throw error;
    throw new CoverImageError("invalid-image");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

function validateRatio(value: number): number {
  if (!Number.isFinite(value) || value < 1 / COVER_IMAGE_LIMITS.maxDimension || value > COVER_IMAGE_LIMITS.maxDimension) {
    throw new CoverImageError("invalid-settings");
  }
  return value;
}

function targetSize(aspectRatio: number, longEdge: number): { width: number; height: number } {
  return aspectRatio <= 1
    ? { width: Math.max(1, Math.round(longEdge * aspectRatio)), height: longEdge }
    : { width: longEdge, height: Math.max(1, Math.round(longEdge / aspectRatio)) };
}

function cropSize(width: number, height: number, aspectRatio: number, fit: CoverFit): { width: number; height: number } {
  if (fit === "fit") return { width, height };
  const sourceRatio = width / height;
  return sourceRatio > aspectRatio
    ? { width: height * aspectRatio, height }
    : { width, height: width / aspectRatio };
}

/** Creates immutable crop and output settings shared by preview and export. */
export function createCoverSettings(
  source: { readonly width: number; readonly height: number },
  options: CoverSettingsOptions,
): Readonly<CoverRenderSettings> {
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 1 || source.height < 1 ||
      source.width > COVER_IMAGE_LIMITS.maxDimension || source.height > COVER_IMAGE_LIMITS.maxDimension ||
      source.width * source.height > COVER_IMAGE_LIMITS.maxPixels || source.width * source.height * 4 > COVER_IMAGE_LIMITS.maxDecodedBytes) {
    throw new CoverImageError("image-limit");
  }
  const aspectRatio = validateRatio(options.aspect === "original" ? source.width / source.height
    : options.aspect === "2:3" ? 2 / 3
      : options.aspect === "existing" && options.existingAspectRatio !== undefined ? options.existingAspectRatio : NaN);
  if (!(options.fit === "fit" || options.fit === "fill") ||
      !Object.prototype.hasOwnProperty.call(RESOLUTION_LONG_EDGE, options.resolution) ||
      !(options.format === "image/jpeg" || options.format === "image/png")) {
    throw new CoverImageError("invalid-settings");
  }
  const cropX = options.cropX ?? 0.5;
  const cropY = options.cropY ?? 0.5;
  if (!Number.isFinite(cropX) || !Number.isFinite(cropY) || cropX < 0 || cropX > 1 || cropY < 0 || cropY > 1) {
    throw new CoverImageError("invalid-settings");
  }
  const background = options.background === undefined ? (options.format === "image/jpeg" ? "#FFFFFF" : null) : options.background;
  if (background !== null && !/^#[0-9A-Fa-f]{6}$/.test(background)) throw new CoverImageError("invalid-settings");
  if (options.format === "image/jpeg" && background === null) throw new CoverImageError("invalid-settings");
  const quality = options.quality ?? 0.88;
  if (!Number.isFinite(quality) || quality < 0.5 || quality > 0.95) throw new CoverImageError("invalid-settings");
  const allowUpscaling = options.allowUpscaling ?? false;
  if (typeof allowUpscaling !== "boolean") throw new CoverImageError("invalid-settings");

  const desired = targetSize(aspectRatio, RESOLUTION_LONG_EDGE[options.resolution]);
  const outputCap = Math.min(
    1,
    COVER_IMAGE_LIMITS.maxOutputDimension / Math.max(desired.width, desired.height),
    Math.sqrt(COVER_IMAGE_LIMITS.maxOutputPixels / (desired.width * desired.height)),
  );
  const nominal = {
    width: Math.max(1, Math.floor(desired.width * outputCap)),
    height: Math.max(1, Math.floor(desired.height * outputCap)),
  };
  const nominalRatio = nominal.width / nominal.height;
  const visible = cropSize(source.width, source.height, nominalRatio, options.fit);
  const scale = allowUpscaling ? 1 : options.fit === "fit"
    ? Math.min(1, Math.max(source.width / nominal.width, source.height / nominal.height))
    : Math.min(1, visible.width / nominal.width, visible.height / nominal.height);
  let width = Math.max(1, Math.floor(nominal.width * scale));
  let height = Math.max(1, Math.floor(nominal.height * scale));
  if (options.fit === "fill" && !allowUpscaling) {
    const roundedRatio = width / height;
    const roundedCrop = cropSize(source.width, source.height, roundedRatio, "fill");
    const roundedScale = Math.min(1, roundedCrop.width / width, roundedCrop.height / height);
    width = Math.max(1, Math.floor(width * roundedScale));
    height = Math.max(1, Math.floor(height * roundedScale));
  }
  if (width > COVER_IMAGE_LIMITS.maxOutputDimension || height > COVER_IMAGE_LIMITS.maxOutputDimension || width * height > COVER_IMAGE_LIMITS.maxOutputPixels) {
    throw new CoverImageError("image-limit");
  }
  return Object.freeze({
    aspect: options.aspect,
    aspectRatio,
    width,
    height,
    resolution: options.resolution,
    fit: options.fit,
    cropX,
    cropY,
    background,
    format: options.format,
    quality,
    allowUpscaling,
  });
}

function assertSettings(source: DecodedCoverImage, settings: Readonly<CoverRenderSettings>): void {
  if (!Number.isSafeInteger(settings.width) || !Number.isSafeInteger(settings.height) ||
      settings.width < 1 || settings.height < 1 || settings.width > COVER_IMAGE_LIMITS.maxOutputDimension ||
      settings.height > COVER_IMAGE_LIMITS.maxOutputDimension || settings.width * settings.height > COVER_IMAGE_LIMITS.maxOutputPixels ||
      !Number.isFinite(settings.aspectRatio) || settings.aspectRatio < 1 / COVER_IMAGE_LIMITS.maxDimension ||
      settings.aspectRatio > COVER_IMAGE_LIMITS.maxDimension ||
      !(settings.aspect === "original" || settings.aspect === "2:3" || settings.aspect === "existing") ||
      !(settings.resolution === "small" || settings.resolution === "standard" || settings.resolution === "high") ||
      !(settings.fit === "fit" || settings.fit === "fill") ||
      !(settings.format === "image/jpeg" || settings.format === "image/png") ||
      (settings.background !== null && !/^#[0-9A-Fa-f]{6}$/.test(settings.background)) ||
      (settings.format === "image/jpeg" && settings.background === null) ||
      !Number.isFinite(settings.quality) || settings.quality < 0.5 || settings.quality > 0.95 ||
      !Number.isFinite(settings.cropX) || settings.cropX < 0 || settings.cropX > 1 ||
      !Number.isFinite(settings.cropY) || settings.cropY < 0 || settings.cropY > 1) {
    throw new CoverImageError("invalid-settings");
  }
  if ((settings.aspect === "2:3" && settings.aspectRatio !== 2 / 3) ||
      (settings.aspect === "original" && settings.aspectRatio !== source.width / source.height)) {
    throw new CoverImageError("invalid-settings");
  }
  const expected = createCoverSettings(source, {
    aspect: settings.aspect,
    existingAspectRatio: settings.aspectRatio,
    resolution: settings.resolution,
    fit: settings.fit,
    cropX: settings.cropX,
    cropY: settings.cropY,
    background: settings.background,
    format: settings.format,
    quality: settings.quality,
    allowUpscaling: settings.allowUpscaling,
  });
  if (expected.width !== settings.width || expected.height !== settings.height) throw new CoverImageError("invalid-settings");
}

function outputHasSignature(bytes: Uint8Array, format: CoverImageFormat): boolean {
  if (format === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
}

function encodeCanvas(canvas: HTMLCanvasElement, settings: Pick<CoverRenderSettings, "format" | "quality">, signal?: AbortSignal): Promise<Blob> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      callback();
    };
    const abort = () => finish(() => reject(new CoverImageError("cancelled")));
    const timeout = setTimeout(() => finish(() => reject(new CoverImageError("encoding-timeout"))), COVER_IMAGE_LIMITS.maxProcessingMs);
    if (signal?.aborted) {
      finish(() => reject(new CoverImageError("cancelled")));
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    try {
      canvas.toBlob((blob) => {
        if (blob) finish(() => resolve(blob));
        else finish(() => reject(new CoverImageError("encoding-failed")));
      }, settings.format, settings.format === "image/jpeg" ? settings.quality : undefined);
    } catch {
      finish(() => reject(new CoverImageError("encoding-failed")));
    }
  });
}

/** Encodes a finished cover canvas and checks the actual raster header against the requested output. */
export async function encodeCoverCanvas(
  canvas: HTMLCanvasElement,
  settings: Pick<CoverRenderSettings, "format" | "quality" | "width" | "height">,
  signal?: AbortSignal,
): Promise<PreparedCoverImage> {
  abortIfNeeded(signal);
  if (canvas.width !== settings.width || canvas.height !== settings.height ||
      settings.width < 1 || settings.height < 1 ||
      Math.max(settings.width, settings.height) > COVER_IMAGE_LIMITS.maxOutputDimension ||
      settings.width * settings.height > COVER_IMAGE_LIMITS.maxOutputPixels) {
    throw new CoverImageError("invalid-settings");
  }
  const blob = await encodeCanvas(canvas, settings, signal);
  abortIfNeeded(signal);
  if (blob.size > COVER_IMAGE_LIMITS.maxOutputBytes) throw new CoverImageError("output-limit");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  abortIfNeeded(signal);
  if (blob.type !== settings.format || !outputHasSignature(bytes, settings.format)) {
    throw new CoverImageError("encoding-failed");
  }
  const header = safeHeader(bytes);
  if (header.format !== settings.format || header.width !== settings.width || header.height !== settings.height) {
    throw new CoverImageError("encoding-failed");
  }
  return Object.freeze({ blob, width: header.width, height: header.height, format: header.format, bytes: blob.size });
}

/** Applies the preview geometry, then exports a metadata-stripped JPEG or PNG. */
export async function renderCoverImage(
  source: DecodedCoverImage,
  settings: Readonly<CoverRenderSettings>,
  options: CoverProcessingOptions = {},
): Promise<PreparedCoverImage> {
  assertSettings(source, settings);
  abortIfNeeded(options.signal);
  if (typeof document === "undefined") throw new CoverImageError("encoding-failed");
  const canvas = document.createElement("canvas");
  canvas.width = settings.width;
  canvas.height = settings.height;
  try {
    const context = canvas.getContext("2d", { alpha: settings.format === "image/png" });
    if (!context) throw new CoverImageError("encoding-failed");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.clearRect(0, 0, settings.width, settings.height);
    if (settings.background) {
      context.fillStyle = settings.background;
      context.fillRect(0, 0, settings.width, settings.height);
    }
    const bitmap = source.bitmap;
    if (settings.fit === "fit") {
      const scale = Math.min(settings.width / bitmap.width, settings.height / bitmap.height);
      const width = bitmap.width * scale;
      const height = bitmap.height * scale;
      context.drawImage(bitmap, (settings.width - width) / 2, (settings.height - height) / 2, width, height);
    } else {
      const visible = cropSize(bitmap.width, bitmap.height, settings.width / settings.height, "fill");
      const x = (bitmap.width - visible.width) * settings.cropX;
      const y = (bitmap.height - visible.height) * settings.cropY;
      context.drawImage(bitmap, x, y, visible.width, visible.height, 0, 0, settings.width, settings.height);
    }
    return await encodeCoverCanvas(canvas, settings, options.signal);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export type PngColorProfileErrorCode = "invalid-image" | "unsupported" | "image-limit" | "cancelled";

export class PngColorProfileError extends Error {
  constructor(readonly code: PngColorProfileErrorCode) {
    super(code);
    this.name = "PngColorProfileError";
  }
}

const DECOMPRESSION_CHUNK_BYTES = 4 * 1024;

function abortIfNeeded(signal?: AbortSignal): void {
  if (signal?.aborted) throw new PngColorProfileError("cancelled");
}

/** Bounds ICC profile decompression before a browser image decoder sees a PNG. */
export async function preflightPngColorProfile(
  bytes: Uint8Array,
  maxProfileBytes: number,
  signal?: AbortSignal,
): Promise<void> {
  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    abortIfNeeded(signal);
    const length = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const start = offset + 8;
    const end = start + length;
    if (type === "iCCP") {
      let nameEnd = start;
      while (nameEnd < end && bytes[nameEnd] !== 0 && nameEnd - start <= 79) nameEnd += 1;
      if (nameEnd >= end || nameEnd - start > 79 || bytes[nameEnd + 1] !== 0 || nameEnd + 2 >= end) {
        throw new PngColorProfileError("invalid-image");
      }
      if (typeof DecompressionStream === "undefined") throw new PngColorProfileError("unsupported");

      const compressed = bytes.subarray(nameEnd + 2, end);
      let decompressor: DecompressionStream;
      try {
        decompressor = new DecompressionStream("deflate");
      } catch {
        throw new PngColorProfileError("unsupported");
      }

      let stream: ReadableStream<Uint8Array>;
      try {
        let compressedOffset = 0;
        const compressedStream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (signal?.aborted) {
              controller.error(new PngColorProfileError("cancelled"));
              return;
            }
            if (compressedOffset >= compressed.byteLength) {
              controller.close();
              return;
            }
            const chunkEnd = Math.min(compressedOffset + DECOMPRESSION_CHUNK_BYTES, compressed.byteLength);
            controller.enqueue(compressed.subarray(compressedOffset, chunkEnd));
            compressedOffset = chunkEnd;
          },
        });
        stream = compressedStream.pipeThrough(decompressor);
      } catch {
        throw new PngColorProfileError("invalid-image");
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
          if (total > maxProfileBytes) throw new PngColorProfileError("image-limit");
          if (declaredSize === undefined && total >= 4) {
            declaredSize = new DataView(prefix.buffer).getUint32(0, false);
            if (declaredSize < 128) throw new PngColorProfileError("invalid-image");
            if (declaredSize > maxProfileBytes) throw new PngColorProfileError("image-limit");
          }
          if (declaredSize !== undefined && total > declaredSize) throw new PngColorProfileError("invalid-image");
        }
      } catch (error) {
        cancel();
        if (error instanceof PngColorProfileError) throw error;
        if (signal?.aborted) throw new PngColorProfileError("cancelled");
        throw new PngColorProfileError("invalid-image");
      } finally {
        signal?.removeEventListener("abort", cancel);
        reader.releaseLock();
      }
      abortIfNeeded(signal);
      if (declaredSize === undefined || total !== declaredSize) throw new PngColorProfileError("invalid-image");
    }
    offset = end + 4;
    if (type === "IEND") break;
  }
}

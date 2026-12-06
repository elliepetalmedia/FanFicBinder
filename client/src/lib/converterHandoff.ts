/**
 * Guide to converter handoff. The source URL stays in this tab's session
 * storage until the homepage consumes it once or the handoff expires.
 */

export const CONVERTER_PATH = "/";
export const CONVERTER_HANDOFF_STORAGE_KEY = "fanficbinder-converter-handoff";
export const CONVERTER_HANDOFF_MAX_AGE_MS = 5 * 60 * 1000;

type ConverterHandoffStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function toValidHttpUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isValidConverterUrl(value: string): boolean {
  return toValidHttpUrl(value) !== null;
}

/** Store a validated URL for this tab. Returns false when session storage is unavailable. */
export function storeConverterHandoff(
  rawUrl: string,
  storage?: ConverterHandoffStorage,
  createdAt = Date.now(),
): boolean {
  const url = toValidHttpUrl(rawUrl);
  if (!url) {
    throw new Error("Enter a full URL starting with http:// or https://.");
  }

  let target: ConverterHandoffStorage | undefined;
  try {
    target = storage ?? window.sessionStorage;
    target.removeItem(CONVERTER_HANDOFF_STORAGE_KEY);
    target.setItem(CONVERTER_HANDOFF_STORAGE_KEY, JSON.stringify({ url, createdAt }));
    return true;
  } catch {
    try {
      target?.removeItem(CONVERTER_HANDOFF_STORAGE_KEY);
    } catch {
      // Storage may be unavailable or full.
    }
    return false;
  }
}

/** Read and immediately remove a fresh, valid handoff from this tab. */
export function consumeConverterHandoff(
  storage?: ConverterHandoffStorage,
  now = Date.now(),
): string | null {
  try {
    const target = storage ?? window.sessionStorage;
    const stored = target.getItem(CONVERTER_HANDOFF_STORAGE_KEY);
    if (stored === null) return null;
    target.removeItem(CONVERTER_HANDOFF_STORAGE_KEY);

    const record: unknown = JSON.parse(stored);
    if (typeof record !== "object" || record === null) return null;
    const handoff = record as { url?: unknown; createdAt?: unknown };
    if (typeof handoff.createdAt !== "number" || !Number.isSafeInteger(handoff.createdAt)) return null;
    const age = now - handoff.createdAt;
    if (age < 0 || age >= CONVERTER_HANDOFF_MAX_AGE_MS) return null;
    return typeof handoff.url === "string" ? toValidHttpUrl(handoff.url) : null;
  } catch {
    return null;
  }
}

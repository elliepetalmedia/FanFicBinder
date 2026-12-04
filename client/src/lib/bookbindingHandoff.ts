/**
 * A deliberately short-lived, single-use value transfer between calculator
 * routes in the current browser tab. Nothing is written to a URL or storage.
 */
import {
  MAX_PUBLICATION_PAGES,
  MAX_SIGNATURE_PLANNING_PAGES,
  MAX_SPINE_WIDTH_MM,
} from "./bookbinding";

export const BOOKBINDING_HANDOFF_MAX_AGE_MS = 5 * 60 * 1000;

export type BookbindingHandoff =
  | {
      destination: "signature";
      publicationPages: number;
      source: "estimated" | "known";
    }
  | {
      destination: "spine";
      paddedPublicationPages: number;
      source: "estimated" | "known";
    }
  | {
      destination: "cover";
      spineWidthMm: number;
    };

export type BookbindingHandoffDestination = BookbindingHandoff["destination"];

let pendingHandoff: { value: BookbindingHandoff; expiresAt: number } | null = null;

function isValidPageCount(value: unknown, maximum: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= maximum;
}

function isValidHandoff(value: unknown): value is BookbindingHandoff {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const handoff = value as Record<string, unknown>;
  const keys = Object.keys(handoff).sort();
  if (handoff.destination === "signature") {
    return keys.length === 3 &&
      keys[0] === "destination" && keys[1] === "publicationPages" && keys[2] === "source" &&
      isValidPageCount(handoff.publicationPages, MAX_SIGNATURE_PLANNING_PAGES) &&
      (handoff.source === "estimated" || handoff.source === "known");
  }
  if (handoff.destination === "spine") {
    return keys.length === 3 && keys[0] === "destination" && keys[1] === "paddedPublicationPages" && keys[2] === "source" &&
      isValidPageCount(handoff.paddedPublicationPages, MAX_PUBLICATION_PAGES) &&
      (handoff.source === "estimated" || handoff.source === "known");
  }
  if (handoff.destination === "cover") {
    return keys.length === 2 && keys[0] === "destination" && keys[1] === "spineWidthMm" &&
      typeof handoff.spineWidthMm === "number" && Number.isFinite(handoff.spineWidthMm) &&
      handoff.spineWidthMm > 0 && handoff.spineWidthMm <= MAX_SPINE_WIDTH_MM;
  }
  return false;
}

/** Store only validated numeric planning data for an explicit next calculator. */
export function storeBookbindingHandoff(
  value: BookbindingHandoff,
  now = Date.now(),
): boolean {
  pendingHandoff = null;
  if (!Number.isSafeInteger(now) || !isValidHandoff(value)) return false;
  const validated: BookbindingHandoff = value.destination === "signature"
    ? { destination: value.destination, publicationPages: value.publicationPages, source: value.source }
    : value.destination === "spine"
      ? {
          destination: value.destination,
          paddedPublicationPages: value.paddedPublicationPages,
          source: value.source,
        }
      : { destination: value.destination, spineWidthMm: value.spineWidthMm };
  pendingHandoff = { value: validated, expiresAt: now + BOOKBINDING_HANDOFF_MAX_AGE_MS };
  return true;
}

/** Consume the handoff once. A wrong or expired destination clears it as well. */
export function consumeBookbindingHandoff(
  destination: BookbindingHandoffDestination,
  now = Date.now(),
): BookbindingHandoff | null {
  const current = pendingHandoff;
  pendingHandoff = null;
  if (!current || !Number.isSafeInteger(now) || now < current.expiresAt - BOOKBINDING_HANDOFF_MAX_AGE_MS ||
      now >= current.expiresAt || current.value.destination !== destination) {
    return null;
  }
  return current.value;
}

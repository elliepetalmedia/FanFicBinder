const RESERVED_DEVICE = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])\s*(?:\.|$)/i;
const INVALID_FILENAME_CHARACTERS = new RegExp(String.raw`[<>:"/\\|?*\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+`, "gu");
const HAS_FILENAME_TEXT = new RegExp(String.raw`[\p{L}\p{N}\p{S}]`, "u");
const MAX_FILENAME_BYTES = 200;

function safeDownloadFilename(title: string, suffix: string): string {
  const safe = title.normalize("NFC")
    .replace(INVALID_FILENAME_CHARACTERS, "-")
    .replace(/\s+/g, " ")
    .replace(/^[ .-]+/, "");
  const encoder = new TextEncoder();
  let base = "";
  let remaining = MAX_FILENAME_BYTES - suffix.length - 1;
  for (const character of safe) {
    remaining -= encoder.encode(character).byteLength;
    if (remaining < 0) break;
    base += character;
  }
  base = base.replace(/[ .-]+$/g, "");
  if (!HAS_FILENAME_TEXT.test(base)) base = "Untitled";
  if (RESERVED_DEVICE.test(base)) base = "_" + base;
  return base + suffix;
}

export function binderExportFilename(title: string, suffix: ".epub" | "_reader.html"): string {
  return safeDownloadFilename(title, suffix);
}

export function editorExportFilename(
  filename: string,
  suffix: "-metadata-edited.epub" | "-cover-edited.epub",
): string {
  return safeDownloadFilename(filename.replace(/\.epub$/i, ""), suffix);
}

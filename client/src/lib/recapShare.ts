export interface RecapShareOptions {
  title: string;
  text: string;
  url: string;
}

/** Starts native sharing synchronously with the prepared file and exact payload. */
export function startRecapFileShare(
  sharing: Pick<Navigator, "share" | "canShare">,
  file: File,
  options: RecapShareOptions,
): Promise<void> | null {
  if (!sharing.share) return null;

  const payload: ShareData = { ...options, files: [file] };
  if (sharing.canShare && !sharing.canShare(payload)) return null;
  return sharing.share(payload);
}

export function getPreparedRecapFile(
  prepared: { key: string; file: File } | null,
  currentKey: string,
): File | undefined {
  return prepared?.key === currentKey ? prepared.file : undefined;
}

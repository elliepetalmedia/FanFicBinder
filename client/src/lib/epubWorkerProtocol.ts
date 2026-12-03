/** The worker transfers bounded entry bytes and never parses publication markup. */
export type ArchiveRequest =
  | { id: number; type: "open"; file: Blob }
  | { id: number; type: "read"; path: string; maxBytes?: number };
export type ArchivePayload =
  | { type: "index"; count: number; entries: Array<[path: string, bytes: number]> }
  | { type: "entry"; bytes: Uint8Array };
export type ArchiveReply =
  | { id: number; ok: true; payload: ArchivePayload }
  | { id: number; ok: false; message: string };

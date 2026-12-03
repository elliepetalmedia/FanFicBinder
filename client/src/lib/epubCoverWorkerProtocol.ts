import type {
  EpubArchiveEntryMutation,
  EpubMetadataArchiveExport,
  EpubMetadataArchiveErrorCode,
} from "./epubMetadataArchive";

export interface CoverExportRequest {
  file: Blob;
  packagePath: string;
  replacements: EpubArchiveEntryMutation[];
  additions: EpubArchiveEntryMutation[];
}

export type CoverExportReply =
  | { ok: true; result: EpubMetadataArchiveExport }
  | { ok: false; code: EpubMetadataArchiveErrorCode; message: string };

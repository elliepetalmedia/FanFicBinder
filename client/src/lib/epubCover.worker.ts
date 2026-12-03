import {
  repackageEpubWithResources,
  safeEpubMetadataArchiveErrorDetails,
} from "./epubMetadataArchive";
import type { CoverExportReply, CoverExportRequest } from "./epubCoverWorkerProtocol";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<CoverExportRequest>) => void) | null;
  postMessage: (reply: CoverExportReply, transfer?: Transferable[]) => void;
};

scope.onmessage = async ({ data }) => {
  scope.onmessage = null;
  try {
    const result = await repackageEpubWithResources(
      data.file,
      data.packagePath,
      data.replacements,
      data.additions,
    );
    const resources = [result.containerBytes, result.packageBytes, ...result.resources.map(({ bytes }) => bytes)];
    scope.postMessage(
      { ok: true, result },
      resources.map((bytes) => bytes.buffer as ArrayBuffer),
    );
  } catch (error) {
    scope.postMessage({ ok: false, ...safeEpubMetadataArchiveErrorDetails(error) });
  }
};

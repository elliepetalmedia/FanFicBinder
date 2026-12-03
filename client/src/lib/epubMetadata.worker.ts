import { repackageEpubMetadata, safeEpubMetadataArchiveErrorMessage } from "./epubMetadataArchive";
import type { MetadataExportReply, MetadataExportRequest } from "./epubMetadataSession";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<MetadataExportRequest>) => void) | null;
  postMessage: (reply: MetadataExportReply, transfer?: Transferable[]) => void;
};

scope.onmessage = async ({ data }) => {
  scope.onmessage = null;
  try {
    const result = await repackageEpubMetadata(data.file, data.packagePath, data.packageBytes);
    scope.postMessage({ ok: true, result }, [result.containerBytes.buffer as ArrayBuffer, result.packageBytes.buffer as ArrayBuffer]);
  } catch (error) {
    scope.postMessage({ ok: false, message: safeEpubMetadataArchiveErrorMessage(error) });
  }
};

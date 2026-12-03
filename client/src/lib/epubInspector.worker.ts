import { EpubArchiveError, openEpubArchive, type EpubArchiveReader } from "./epubArchive";
import type { ArchiveReply, ArchiveRequest } from "./epubWorkerProtocol";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ArchiveRequest>) => void) | null;
  postMessage: (reply: ArchiveReply, transfer?: Transferable[]) => void;
};
let archive: EpubArchiveReader | undefined;
let running = false;

scope.onmessage = async ({ data }) => {
  if (running) return;
  running = true;
  try {
    if (data.type === "open") {
      archive = await openEpubArchive(data.file);
      const entries: Array<[string, number]> = [];
      for (const path of archive.paths) {
        const bytes = archive.size(path);
        if (bytes !== undefined) entries.push([path, bytes]);
      }
      scope.postMessage({ id: data.id, ok: true, payload: { type: "index", count: archive.entryCount, entries } });
    } else if (archive) {
      const bytes = await archive.read(data.path, data.maxBytes);
      scope.postMessage({ id: data.id, ok: true, payload: { type: "entry", bytes } }, [bytes.buffer]);
    } else {
      scope.postMessage({ id: data.id, ok: false, message: "The EPUB archive is unavailable." });
    }
  } catch (error) {
    scope.postMessage({ id: data.id, ok: false,
      message: error instanceof EpubArchiveError ? error.message : "Could not read the local EPUB archive." });
  } finally {
    running = false;
  }
};

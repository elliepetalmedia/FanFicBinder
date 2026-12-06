import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { act, createElement } from "react";
import { JSDOM } from "jsdom";
import { EpubMetadataForm } from "../client/src/components/reading/EpubMetadataForm";
import { openEpubArchive } from "../client/src/lib/epubArchive";
import { repackageEpubWithResources } from "../client/src/lib/epubMetadataArchive";
import type { MetadataExportReply, MetadataExportRequest } from "../client/src/lib/epubMetadataSession";
import type { ArchiveReply, ArchiveRequest } from "../client/src/lib/epubWorkerProtocol";
import { createEpub3InspectorFixture } from "./fixtures/epubInspectorFixtures";

type WorkerMessage = ArchiveRequest | MetadataExportRequest;

class LocalMetadataWorker {
  onmessage: ((event: { data: ArchiveReply | MetadataExportReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  private reader?: Awaited<ReturnType<typeof openEpubArchive>>;

  postMessage(message: WorkerMessage) {
    if ("type" in message) {
      void this.processArchiveMessage(message);
      return;
    }
    void this.processMetadataExport(message);
  }

  terminate() {}

  private async processArchiveMessage(message: ArchiveRequest) {
    try {
      if (message.type === "open") {
        this.reader = await openEpubArchive(message.file);
        this.onmessage?.({ data: {
          id: message.id,
          ok: true,
          payload: { type: "index", count: this.reader.entryCount, entries: this.reader.paths.map((path) => [path, this.reader!.size(path)!]) },
        } });
        return;
      }
      assert.ok(this.reader);
      const bytes = await this.reader.read(message.path, message.maxBytes);
      this.onmessage?.({ data: { id: message.id, ok: true, payload: { type: "entry", bytes } } });
    } catch (error) {
      this.onmessage?.({ data: {
        id: message.id,
        ok: false,
        message: error instanceof Error ? error.message : "fixture worker error",
      } });
    }
  }

  private async processMetadataExport(message: MetadataExportRequest) {
    try {
      const result = await repackageEpubWithResources(message.file, message.packagePath, [
        { path: message.packagePath, bytes: message.packageBytes },
      ]);
      this.onmessage?.({ data: { ok: true, result } });
    } catch (error) {
      this.onmessage?.({ data: { ok: false, message: error instanceof Error ? error.message : "fixture export failed" } });
    }
  }
}

test("metadata editor passes a Unicode-safe distinct filename to its download", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://example.test/tools/epub-metadata-editor/" });
  const globals = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (name: string, value: unknown) => {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("location", dom.window.location);
  setGlobal("navigator", dom.window.navigator);
  setGlobal("HTMLElement", dom.window.HTMLElement);
  setGlobal("Element", dom.window.Element);
  setGlobal("Node", dom.window.Node);
  setGlobal("DOMParser", dom.window.DOMParser);
  setGlobal("XMLSerializer", dom.window.XMLSerializer);
  setGlobal("Event", dom.window.Event);
  setGlobal("Worker", LocalMetadataWorker);
  setGlobal("React", React);
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0));
  setGlobal("cancelAnimationFrame", (handle: number) => clearTimeout(handle));

  const blobs = new Map<string, Blob>();
  const downloads: Array<{ filename: string; blob?: Blob }> = [];
  const oldCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const oldRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value(blob: Blob) {
      const url = `blob:metadata-${blobs.size + 1}`;
      blobs.set(url, blob);
      return url;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value() {} });

  const document = dom.window.document;
  const originalCreateElement = document.createElement.bind(document);
  Object.defineProperty(document, "createElement", {
    configurable: true,
    value(tag: string) {
      const element = originalCreateElement(tag);
      if (tag.toLowerCase() === "a") {
        element.click = () => downloads.push({ filename: (element as HTMLAnchorElement).download,
          blob: blobs.get((element as HTMLAnchorElement).href) });
      }
      return element;
    },
  });

  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  const waitFor = async (predicate: () => boolean, description: string) => {
    const deadline = Date.now() + 5_000;
    while (!predicate()) {
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${description}. Text was: ${container.textContent}`);
      await flush();
    }
  };

  try {
    await act(async () => root.render(createElement(EpubMetadataForm)));
    const filename = "月の森.epub";
    const file = new File([await createEpub3InspectorFixture()], filename, { type: "application/epub+zip" });
    await act(async () => {
      const input = container.querySelector<HTMLInputElement>("#metadata-file");
      assert.ok(input);
      Object.defineProperty(input, "files", { configurable: true, value: [file] });
      input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    await waitFor(() => container.querySelector<HTMLInputElement>("#epub-edit-title") !== null, "the metadata fields");

    await act(async () => {
      const title = container.querySelector<HTMLInputElement>("#epub-edit-title")!;
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(title, "月の森 revised");
      title.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await act(async () => {
      const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Review changes");
      assert.ok(button && !button.disabled);
      button.click();
    });
    await waitFor(() => container.textContent?.includes("Review pending changes") === true, "the metadata review");
    await act(async () => {
      const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Generate updated EPUB");
      assert.ok(button);
      button.click();
    });
    await waitFor(() => container.textContent?.includes("Download updated EPUB") === true, "the checked metadata export");
    await act(async () => {
      const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes("Download updated EPUB"));
      assert.ok(button);
      button.click();
    });

    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].filename, "月の森-metadata-edited.epub");
    assert.ok(downloads[0].blob, "the download uses the locally generated EPUB blob");
    assert.notEqual(downloads[0].filename, filename, "the source file name is never used for the edited output");
  } finally {
    await act(async () => root.unmount());
    Object.defineProperty(URL, "createObjectURL", oldCreate ?? { configurable: true, value: undefined });
    Object.defineProperty(URL, "revokeObjectURL", oldRevoke ?? { configurable: true, value: undefined });
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  }
});

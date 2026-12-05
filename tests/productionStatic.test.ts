import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import test from "node:test";
import { serveProductionStatic } from "../server/productionStatic";

async function withPublishedFiles(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const distPath = await fs.mkdtemp(path.join(os.tmpdir(), "fanfic-production-static-"));
  await fs.mkdir(path.join(distPath, "tools", "known"), { recursive: true });
  await fs.mkdir(path.join(distPath, "assets"), { recursive: true });
  await fs.writeFile(path.join(distPath, "index.html"), "home application shell");
  await fs.writeFile(path.join(distPath, "404.html"), "built not found page");
  await fs.writeFile(path.join(distPath, "tools", "known", "index.html"), "known prerendered route");
  await fs.writeFile(path.join(distPath, "assets", "app.js"), "existing asset");

  const app = express();
  serveProductionStatic(app, distPath);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await fs.rm(distPath, { recursive: true, force: true });
  }
}

test("serves prerendered routes and existing assets from the production directory", async () => {
  await withPublishedFiles(async (baseUrl) => {
    const route = await fetch(`${baseUrl}/tools/known/`, { headers: { accept: "text/html" } });
    const asset = await fetch(`${baseUrl}/assets/app.js`);

    assert.equal(route.status, 200);
    assert.equal(await route.text(), "known prerendered route");
    assert.equal(asset.status, 200);
    assert.equal(await asset.text(), "existing asset");
  });
});

test("returns the built 404 page with 404 for unknown documents and never serves home for missing assets or APIs", async () => {
  await withPublishedFiles(async (baseUrl) => {
    const unknownDocument = await fetch(`${baseUrl}/a-page-that-does-not-exist/`, { headers: { accept: "text/html" } });
    const missingAsset = await fetch(`${baseUrl}/assets/missing.js`);
    const missingApi = await fetch(`${baseUrl}/api/missing`, { headers: { accept: "text/html" } });

    assert.equal(unknownDocument.status, 404);
    assert.equal(await unknownDocument.text(), "built not found page");
    assert.equal(missingAsset.status, 404);
    assert.doesNotMatch(await missingAsset.text(), /home application shell/);
    assert.equal(missingApi.status, 404);
    assert.doesNotMatch(await missingApi.text(), /home application shell|built not found page/);
  });
});

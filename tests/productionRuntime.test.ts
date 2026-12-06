import assert from "node:assert/strict";
import { once } from "node:events";
import { Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { JSDOM } from "jsdom";
import { seoRouteList } from "../client/src/lib/seo";
import { getCanonicalPageUrl, getCanonicalPath } from "../client/src/lib/publicUrls";

test("the built Express runtime serves every canonical route and the discovery artifacts", async (t) => {
  // Keep the production entry point and its middleware while binding the test to a private socket.
  let started!: Server;
  const listen = Server.prototype.listen;
  const bound = t.mock.method(Server.prototype, "listen", function (this: Server, _options: unknown, callback: () => void) {
    started = this;
    return listen.call(this, { port: 0, host: "127.0.0.1" }, callback);
  });
  await import(new URL("../dist/index.js", import.meta.url).href);
  assert.ok(started);
  bound.mock.restore();
  if (!started.listening) await once(started, "listening");
  t.after(() => new Promise<void>((resolve, reject) => started.close((error) => error ? reject(error) : resolve())));

  const origin = `http://127.0.0.1:${(started.address() as AddressInfo).port}`;
  for (const route of seoRouteList) {
    const canonical = getCanonicalPath(route.path);
    const response = await fetch(origin + canonical, { headers: { accept: "text/html" } });
    assert.equal(response.status, 200, canonical);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const html = await response.text();
    assert.ok(html.includes(`rel="canonical" href="${getCanonicalPageUrl(route.path)}"`), canonical);
    assert.match(html, /<h1[ >]/, canonical);
    if (route.path !== "/") {
      const redirected = await fetch(origin + route.path + "?audit=fixture", { redirect: "manual" });
      assert.equal(redirected.status, 301, route.path);
      assert.equal(redirected.headers.get("location"), canonical + "?audit=fixture");
      await redirected.body?.cancel();
    }
  }
  const siteMap = await fetch(origin + "/sitemap.xml");
  assert.equal(siteMap.status, 200);
  const { window } = new JSDOM(await siteMap.text(), { contentType: "application/xml" });
  assert.deepEqual(
    Array.from(window.document.getElementsByTagName("loc"), (loc) => loc.textContent).sort(),
    seoRouteList.map((route) => getCanonicalPageUrl(route.path)).sort(),
  );
  const homeSitemapEntry = Array.from(window.document.getElementsByTagName("url"))
    .find((entry) => entry.getElementsByTagName("loc")[0]?.textContent === getCanonicalPageUrl("/"));
  assert.equal(homeSitemapEntry?.getElementsByTagName("lastmod")[0]?.textContent, "2026-12-05");
  window.close();
  const robots = await fetch(origin + "/robots.txt");
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /^Sitemap: https:\/\/fanficbinder\.com\/sitemap\.xml$/m);

  const home = await (await fetch(origin)).text();
  const script = /<script[^>]*src="(\/assets\/[^"]+\.js)"/.exec(home)?.[1];
  assert.ok(script);
  const scriptResponse = await fetch(origin + script);
  assert.equal(scriptResponse.status, 200);
  assert.match(scriptResponse.headers.get("content-type") ?? "", /javascript/);
  await scriptResponse.body?.cancel();

  const unknown = await fetch(origin + "/missing-audit-document/", { headers: { accept: "text/html" } });
  assert.equal(unknown.status, 404);
  assert.equal(await unknown.text(), await (await fetch(origin + "/404.html")).text());
  for (const path of ["/assets/missing-audit-file.js", "/api/missing-audit-route"]) {
    const missing = await fetch(origin + path);
    assert.equal(missing.status, 404);
    assert.doesNotMatch(await missing.text(), /id="root"/);
  }
  const rejected = await fetch(origin + "/api/proxy");
  assert.equal(rejected.status, 400);
  assert.deepEqual(await rejected.json(), { error: "Enter a URL to fetch." });
});

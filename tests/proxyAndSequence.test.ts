import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import JSZip from "jszip";
import { createEpubBlob } from "../client/src/lib/exporters/epub";
import { createReaderModeHTML } from "../client/src/lib/exporters/readerHtml";
import { createProxyRouteHandler } from "../server/routes";
import { createHandler } from "../functions/proxy.js";
import {
  chapterUrlIdentity,
  fetchViaFirstPartyProxy,
  fetchChapterSequence,
  findFallbackContent,
  mockFetchUrl,
  type FetchChapterResult,
} from "../client/src/lib/fetch/chapterFetch";
import {
  classifyProxyFailure,
  createProxyPacer,
  parseRetryAfter,
  ProxyFetchError,
} from "../client/src/lib/fetch/proxyContract";
import { fetchReadableContent, MAX_RESPONSE_BYTES, ProxyRequestError, type ProxyUpstreamRequest } from "../shared/proxy-fetch";

function chapter(url: string, nextUrl?: string, effectiveUrl = url): FetchChapterResult {
  return { title: url, content: `<p>${url}</p>`, nextUrl, effectiveUrl };
}

function createExpressResponse() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown;
  const response = {
    status(code: number) {
      statusCode = code;
      return response;
    },
    set(nameOrHeaders: string | Record<string, string>, value?: string) {
      if (typeof nameOrHeaders === "string") headers[nameOrHeaders.toLowerCase()] = value ?? "";
      else {
        for (const [name, headerValue] of Object.entries(nameOrHeaders)) headers[name.toLowerCase()] = headerValue;
      }
      return response;
    },
    json(value: unknown) {
      body = value;
      return response;
    },
    send(value: unknown) {
      body = value;
      return response;
    },
  };
  return { response, headers, get statusCode() { return statusCode; }, get body() { return body; } };
}

test("generic chapter traversal detects loops and preserves distinct query URLs", async () => {
  const same = await fetchChapterSequence({
    firstUrl: "https://story.example/chapter/1",
    fetchChapter: async (url) => chapter(url, url),
  });
  assert.equal(same.stopReason, "cycle");
  assert.deepEqual(same.imported.map(({ sourceUrl }) => sourceUrl), ["https://story.example/chapter/1"]);

  const cycleRequests: string[] = [];
  const cycle = await fetchChapterSequence({
    firstUrl: "https://story.example/a",
    fetchChapter: async (url) => {
      cycleRequests.push(url);
      return chapter(url, url.endsWith("/a") ? "/b" : "/a");
    },
  });
  assert.equal(cycle.stopReason, "cycle");
  assert.deepEqual(cycleRequests, ["https://story.example/a", "https://story.example/b"]);
  assert.deepEqual(cycle.imported.map(({ sourceUrl }) => sourceUrl), cycleRequests);

  const queryRequests: string[] = [];
  const query = await fetchChapterSequence({
    firstUrl: "https://story.example/read?chapter=1",
    fetchChapter: async (url) => {
      queryRequests.push(url);
      return chapter(url, url.includes("chapter=1") ? "?chapter=2" : null);
    },
  });
  assert.equal(query.stopReason, "complete");
  assert.deepEqual(queryRequests, [
    "https://story.example/read?chapter=1",
    "https://story.example/read?chapter=2",
  ]);
  assert.notEqual(chapterUrlIdentity(queryRequests[0]), chapterUrlIdentity(queryRequests[1]));
});

test("generic chapter traversal accounts for redirects, resume state, and the 50 chapter boundary", async () => {
  const redirectRequests: string[] = [];
  const redirect = await fetchChapterSequence({
    firstUrl: "https://story.example/start",
    fetchChapter: async (url) => {
      redirectRequests.push(url);
      if (url.endsWith("/start")) return chapter(url, "/next", "https://story.example/canonical");
      return chapter(url, "/canonical", "https://story.example/canonical");
    },
  });
  assert.equal(redirect.stopReason, "cycle");
  assert.deepEqual(redirectRequests, ["https://story.example/start", "https://story.example/next"]);
  assert.equal(redirect.imported.length, 1, "a redirect back to an already seen page is not appended twice");

  const resumed: string[] = [];
  const resumeResult = await fetchChapterSequence({
    initialState: {
      pendingUrl: "https://story.example/chapter/3",
      visitedUrls: ["https://story.example/chapter/1", "https://story.example/redirected-chapter-2"],
      chaptersFetched: 2,
    },
    fetchChapter: async (url) => {
      resumed.push(url);
      return chapter(url);
    },
  });
  assert.equal(resumeResult.stopReason, "complete");
  assert.deepEqual(resumed, ["https://story.example/chapter/3"]);
  assert.equal(resumeResult.checkpoint.chaptersFetched, 3);

  const requests: string[] = [];
  const limit = await fetchChapterSequence({
    firstUrl: "https://story.example/chapter/1",
    fetchChapter: async (url) => {
      requests.push(url);
      const next = Number(url.split("/").at(-1)) + 1;
      return chapter(url, `https://story.example/chapter/${next}`);
    },
  });
  assert.equal(limit.stopReason, "limit");
  assert.equal(requests.length, 50);
  assert.equal(limit.imported.length, 50);
  assert.equal(limit.checkpoint.pendingUrl, "https://story.example/chapter/51");
});

test("generic chapter traversal discards a response completed after cancellation", async () => {
  const controller = new AbortController();
  let added = 0;
  const result = await fetchChapterSequence({
    firstUrl: "https://story.example/chapter/1",
    signal: controller.signal,
    fetchChapter: async (url) => {
      controller.abort();
      return chapter(url);
    },
    onChapter: () => { added += 1; },
  });
  assert.equal(result.stopReason, "cancelled");
  assert.equal(added, 0);
  assert.equal(result.checkpoint.pendingUrl, "https://story.example/chapter/1");
});

test("generic chapter retries recoverable errors, pauses at long deadlines, and never retries permanent errors", async () => {
  let attempts = 0;
  const retried = await fetchChapterSequence({
    firstUrl: "https://story.example/chapter/1",
    fetchChapter: async (url) => {
      attempts += 1;
      if (attempts === 1) {
        throw new ProxyFetchError("Temporary limit", 429, "upstream_rate_limit", 0, String(Date.now() - 1));
      }
      return chapter(url);
    },
  });
  assert.equal(retried.stopReason, "complete");
  assert.equal(attempts, 2);
  assert.equal(retried.imported.length, 1);

  let pausedFetches = 0;
  let savedCheckpoint: { pendingUrl: string; visitedUrls: string[]; chaptersFetched: number; retryAfterAt?: string } | undefined;
  let notifiedDeadline: string | undefined;
  const deadline = String(Date.now() + 120_000);
  const paused = await fetchChapterSequence({
    firstUrl: "https://story.example/chapter/1",
    fetchChapter: async () => {
      pausedFetches += 1;
      throw new ProxyFetchError("Wait", 429, "local_rate_limit", 120_000, deadline);
    },
    onCheckpoint: (checkpoint) => { savedCheckpoint = checkpoint; },
    onRetryDeadline: (_pendingUrl, retryAfterAt) => { notifiedDeadline = retryAfterAt; },
  });
  assert.equal(paused.stopReason, "paused");
  assert.equal(pausedFetches, 1);
  assert.equal(savedCheckpoint?.pendingUrl, "https://story.example/chapter/1");
  assert.equal(savedCheckpoint?.retryAfterAt, deadline);
  assert.equal(notifiedDeadline, deadline);

  const resumedBeforeDeadline = await fetchChapterSequence({
    initialState: savedCheckpoint!,
    fetchChapter: async () => {
      pausedFetches += 1;
      return chapter("https://story.example/chapter/1");
    },
  });
  assert.equal(resumedBeforeDeadline.stopReason, "paused");
  assert.equal(pausedFetches, 1, "an early resume must not issue another request");

  let budgetAttempts = 0;
  const lastResponse = await fetchChapterSequence({
    firstUrl: "https://story.example/chapter/1",
    fetchChapter: async () => {
      budgetAttempts++;
      const at = budgetAttempts === 4 ? deadline : String(Date.now() - 1);
      throw new ProxyFetchError("Retry later", 429, "upstream_rate_limit", null, at);
    },
  });
  assert.equal(budgetAttempts, 4);
  assert.equal(lastResponse.stopReason, "paused");
  assert.equal(lastResponse.checkpoint.retryAfterAt, deadline);

  let permanentAttempts = 0;
  await assert.rejects(fetchChapterSequence({
    firstUrl: "https://story.example/chapter/1",
    fetchChapter: async () => {
      permanentAttempts += 1;
      throw new ProxyFetchError("Missing page", 404, "permanent", null);
    },
  }), /Missing page/);
  assert.equal(permanentAttempts, 1);
});

test("proxy pacing serializes requests at the configured interval and supports cancellation", async () => {
  let now = 0;
  const waits: number[] = [];
  const pacer = createProxyPacer({
    intervalMs: 2_100,
    now: () => now,
    delay: async (milliseconds) => {
      waits.push(milliseconds);
      now += milliseconds;
    },
  });
  await Promise.all([pacer(), pacer(), pacer()]);
  assert.deepEqual(waits, [2_100, 2_100]);

  const controller = new AbortController();
  const abortingPacer = createProxyPacer({
    now: () => 0,
    delay: async (_milliseconds, signal) => {
      controller.abort();
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    },
  });
  abortingPacer.deferUntil("https://story.example/chapter", "local_rate_limit", "120000");
  await assert.rejects(abortingPacer("https://story.example/chapter", controller.signal), { name: "AbortError" });

  let clock = 0;
  const waitsAfterAbort: number[] = [];
  const deferredController = new AbortController();
  let cancelFirstWait = true;
  const deferredPacer = createProxyPacer({
    intervalMs: 0,
    now: () => clock,
    delay: async (milliseconds, signal) => {
      waitsAfterAbort.push(milliseconds);
      clock += milliseconds;
      if (cancelFirstWait) {
        cancelFirstWait = false;
        deferredController.abort();
      }
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    },
  });
  deferredPacer.deferUntil("https://story.example/chapter", "local_rate_limit", "120000");
  await assert.rejects(deferredPacer("https://story.example/chapter", deferredController.signal), { name: "AbortError" });
  await deferredPacer("https://another.example/chapter");
  assert.deepEqual(waitsAfterAbort, [60_000, 60_000]);
  assert.equal(clock, 120_000, "the local limit remains enforced after the first operation is cancelled");
});

test("proxy failure contract parses Retry-After and maps legacy platform throttles", () => {
  assert.equal(parseRetryAfter("3", 0), 3_000);
  assert.equal(parseRetryAfter(new Date(10_000).toUTCString(), 0), 10_000);
  assert.equal(parseRetryAfter("not a date", 0), null);
  assert.ok((parseRetryAfter("9".repeat(128), 0) ?? 0) > 60_000);
  assert.equal(classifyProxyFailure(429, "upstream_rate_limit"), "upstream_rate_limit");
  assert.equal(classifyProxyFailure(429, "local_rate_limit"), "local_rate_limit");
  assert.equal(classifyProxyFailure(429, null), "local_rate_limit");
  assert.equal(classifyProxyFailure(404, null), "permanent");
});

test("an inherited proxy deadline pauses a new import before starting a long timer", async () => {
  let now = 10_000;
  const waited: number[] = [];
  const pacer = createProxyPacer({ now: () => now, delay: async (milliseconds) => {
    waited.push(milliseconds);
    now += milliseconds;
  } });
  const site = "https://archiveofourown.org/works/123";
  pacer.deferUntil(site, "upstream_rate_limit", "130000");
  await assert.rejects(pacer(site, undefined, 10_000), (error: unknown) =>
    error instanceof ProxyFetchError && error.kind === "upstream_rate_limit" && error.retryAfterAt === "130000");
  assert.deepEqual(waited, []);
  await pacer("https://unrelated.example/chapter", undefined, 10_000);
  now = 130_000;
  await pacer(site, undefined, 10_000);
  assert.deepEqual(waited, []);
  pacer.deferUntil(site, "local_rate_limit", "9999999999999999999999");
  await assert.rejects(pacer("https://unrelated.example/chapter", undefined, 60_000), (error: unknown) =>
    error instanceof ProxyFetchError && error.kind === "local_rate_limit" && error.retryAfterAt === "9999999999999999999999");
});

test("ordinary pages retain generic extraction", () => {
  const { window } = new JSDOM('<div class="chapter-content">Unrelated section</div><article>Generic story</article>');
  assert.equal(findFallbackContent(window.document), "Generic story");
  window.close();
});

test("blocks Royal Road direct, sequence, cached-client, and redirect fetches before contacting it", async (t) => {
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected proxy request");
  });
  const royalRoad = "https://www.royalroad.com./fiction/12/part-1";
  const article = "https://story.example/fiction?from=royalroad.com";
  const denied = (error: unknown) =>
    (error instanceof ProxyFetchError || error instanceof ProxyRequestError) &&
    error.statusCode === 403 && error.kind === "permanent" && /Manual Entry/.test(error.message);
  await assert.rejects(mockFetchUrl(royalRoad), denied);
  await assert.rejects(fetchViaFirstPartyProxy("https://royalroad.com/fiction/12"), denied);
  await assert.rejects(fetchChapterSequence({
    firstUrl: royalRoad,
    fetchChapter: async () => assert.fail("A blocked sequence must not invoke its fetcher"),
  }), denied);
  assert.equal(network.mock.callCount(), 0);

  const sequence = await fetchChapterSequence({
    firstUrl: article,
    fetchChapter: async (url) => {
      assert.equal(url, article);
      return chapter(article, royalRoad);
    },
  });
  assert.equal(sequence.stopReason, "invalid-next");
  assert.deepEqual(sequence.imported.map(({ sourceUrl }) => sourceUrl), [article]);

  const lookedUp: string[] = [];
  const requested: string[] = [];
  const lookup = async (host: string) => {
    lookedUp.push(host);
    return [{ address: "8.8.8.8", family: 4 }];
  };
  const request: ProxyUpstreamRequest = async (url) => {
    requested.push(url);
    return { status: 302, data: "", headers: { location: royalRoad } } as never;
  };
  await assert.rejects(fetchReadableContent(article, { lookup, request }), denied);
  assert.deepEqual(lookedUp, ["story.example"]);
  assert.deepEqual(requested, [article]);
  await assert.rejects(fetchReadableContent(royalRoad, { lookup, request }), denied);
  assert.deepEqual(lookedUp, ["story.example"]);
  assert.deepEqual(requested, [article]);
  const fetchWithMocks = (url: string) => fetchReadableContent(url, { lookup, request });
  const netlify = await createHandler(fetchWithMocks)(new Request(`https://fanficbinder.example/api/proxy?url=${encodeURIComponent(royalRoad)}`));
  assert.equal(netlify.status, 403);
  assert.equal((await netlify.json()).kind, "permanent");
  const express = createExpressResponse();
  await createProxyRouteHandler(fetchWithMocks, () => false)({
    ip: "test-blocked-source",
    socket: { remoteAddress: "test-blocked-source" },
    protocol: "https",
    get: () => "fanficbinder.example",
    originalUrl: `/api/proxy?url=${encodeURIComponent(royalRoad)}`,
    headers: {},
    query: { url: royalRoad },
  } as never, express.response as never, () => undefined);
  assert.equal(express.statusCode, 403);
  assert.match((express.body as { error: string }).error, /Manual Entry/);
  assert.equal((express.body as { kind: string }).kind, "permanent");
  assert.deepEqual(lookedUp, ["story.example"]);
  assert.deepEqual(requested, [article]);
});

test("client proxy strips fragments, preserves queries, and resolves content from the effective URL", async () => {
  const originalFetch = globalThis.fetch;
  const originalParser = globalThis.DOMParser;
  let requested: string | undefined;
  let includeSourceUrl = true;
  const storyText = "A distinctive synthetic chapter paragraph with enough text to make the reader identify this article. ".repeat(5);
  globalThis.fetch = async (input) => {
    requested = String(input);
    const headers = includeSourceUrl ? { "X-Source-Url": "https://story.example/final/chapter?edition=2" } : {};
    return new Response(
      `<!doctype html><html lang="fr"><head><title>Synthetic Story</title></head><body><article><h1>Part One</h1><p>${storyText}</p><a href="next?part=2">Next chapter</a></article></body></html>`,
      { headers },
    );
  };
  const dom = new JSDOM();
  Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: dom.window.DOMParser });

  try {
    const fetched = await fetchViaFirstPartyProxy("https://story.example/start?edition=2#local-anchor");
    assert.equal(fetched.content.includes("Synthetic Story"), true);
    assert.equal(fetched.effectiveUrl, "https://story.example/final/chapter?edition=2");
    const proxyRequest = new URL(requested!, "https://fanficbinder.example");
    assert.equal(proxyRequest.searchParams.get("url"), "https://story.example/start?edition=2");
    await assert.rejects(fetchViaFirstPartyProxy("https://user:pass@story.example/path"), /credentials/i);

    const chapterResult = await mockFetchUrl("https://story.example/start?edition=2#local-anchor");
    assert.equal(chapterResult.effectiveUrl, "https://story.example/final/chapter?edition=2");
    assert.equal(chapterResult.nextUrl, "https://story.example/final/next?part=2");
    assert.equal(chapterResult.language, "fr");

    includeSourceUrl = false;
    await assert.rejects(fetchViaFirstPartyProxy("https://story.example/old-proxy"), /resolved source URL/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalParser) Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: originalParser });
    else delete (globalThis as { DOMParser?: unknown }).DOMParser;
    dom.window.close();
  }
});

test("Netlify and Express proxy adapters preserve source URL and structured throttle responses", async () => {
  const netlify = createHandler(async () => ({
    content: "<main>story</main>",
    effectiveUrl: "https://story.example/final?chapter=3",
  }));
  const netlifySuccess = await netlify(new Request("https://fanficbinder.example/api/proxy?url=https://story.example/start"));
  assert.equal(await netlifySuccess.text(), "<main>story</main>");
  assert.equal(netlifySuccess.headers.get("x-source-url"), "https://story.example/final?chapter=3");
  assert.equal(netlifySuccess.headers.get("cache-control"), "no-store");
  assert.equal(netlifySuccess.headers.get("content-security-policy"), "default-src 'none'; sandbox");

  const upstreamError = new ProxyRequestError(429, "The source is rate limiting.", "upstream_rate_limit", "7");
  const netlifyError = await createHandler(async () => { throw upstreamError; })(
    new Request("https://fanficbinder.example/api/proxy?url=https://story.example/start"),
  );
  assert.equal(netlifyError.status, 429);
  assert.equal(netlifyError.headers.get("retry-after"), "7");
  assert.deepEqual(await netlifyError.json(), { error: "The source is rate limiting.", kind: "upstream_rate_limit" });

  const expressSuccess = createExpressResponse();
  await createProxyRouteHandler(async () => ({
    content: "<main>story</main>",
    effectiveUrl: "https://story.example/final?chapter=3",
  }))({
    ip: "test-effective-url",
    socket: { remoteAddress: "test-effective-url" },
    protocol: "https",
    get: () => "fanficbinder.example",
    originalUrl: "/api/proxy?url=https%3A%2F%2Fstory.example%2Fstart",
    headers: {},
    query: { url: "https://story.example/start" },
  } as never, expressSuccess.response as never, () => undefined);
  assert.equal(expressSuccess.statusCode, 200);
  assert.equal(expressSuccess.body, "<main>story</main>");
  assert.equal(expressSuccess.headers["x-source-url"], "https://story.example/final?chapter=3");
  assert.equal(expressSuccess.headers["cache-control"], "no-store");
  assert.equal(expressSuccess.headers["content-security-policy"], "default-src 'none'; sandbox");
  assert.equal(expressSuccess.headers["x-content-type-options"], "nosniff");

  const expressError = createExpressResponse();
  await createProxyRouteHandler(async () => { throw upstreamError; }, () => false)({
    ip: "test-upstream-error",
    socket: { remoteAddress: "test-upstream-error" },
    protocol: "https",
    get: () => "fanficbinder.example",
    originalUrl: "/api/proxy?url=https%3A%2F%2Fstory.example%2Fstart",
    headers: {},
    query: { url: "https://story.example/start" },
  } as never, expressError.response as never, () => undefined);
  assert.equal(expressError.statusCode, 429);
  assert.equal(expressError.headers["retry-after"], "7");
  assert.equal(expressError.headers["cache-control"], "no-store");
  assert.equal(expressError.headers["content-security-policy"], "default-src 'none'; sandbox");
  assert.equal(expressError.headers["x-content-type-options"], "nosniff");
  assert.deepEqual(expressError.body, { error: "The source is rate limiting.", kind: "upstream_rate_limit" });

  const expressLocalLimit = createExpressResponse();
  await createProxyRouteHandler(async () => { throw new Error("unexpected fetch"); }, () => true)({
    ip: "test-local-limit",
    socket: { remoteAddress: "test-local-limit" },
    protocol: "https",
    get: () => "fanficbinder.example",
    originalUrl: "/api/proxy?url=https%3A%2F%2Fstory.example%2Fstart",
    headers: {},
    query: { url: "https://story.example/start" },
  } as never, expressLocalLimit.response as never, () => undefined);
  assert.equal(expressLocalLimit.statusCode, 429);
  assert.equal(expressLocalLimit.headers["retry-after"], "60");
  assert.equal(expressLocalLimit.headers["cache-control"], "no-store");
  assert.equal(expressLocalLimit.headers["content-security-policy"], "default-src 'none'; sandbox");
  assert.equal(expressLocalLimit.headers["x-content-type-options"], "nosniff");
  assert.deepEqual(expressLocalLimit.body, {
    error: "Too many proxy requests. Try again shortly.",
    kind: "local_rate_limit",
  });
});

test("proxy decodes bounded response bytes using charset headers, BOMs, and HTML declarations", async () => {
  const sourceUrl = "https://story.example/start";
  const prefix = Buffer.from("<html><body>", "ascii");
  const suffix = Buffer.from("</body></html>", "ascii");
  const cp1252Body = Buffer.concat([prefix, Buffer.from([0x93]), Buffer.from("caf", "ascii"), Buffer.from([0xe9, 0x94]), suffix]);
  const expected = "<html><body>“café”</body></html>";

  const fetchBytes = (body: Uint8Array, contentType: string) => fetchReadableContent(sourceUrl, {
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async (_url, config) => {
      assert.equal(config.responseType, "arraybuffer", "the proxy must retain upstream bytes until charset detection");
      return {
        status: 200,
        data: body,
        headers: { "content-type": contentType },
      } as never;
    },
  });

  const decoded = await fetchBytes(cp1252Body, "text/html; charset=windows-1252");
  assert.equal(decoded.content, "<html><body>“café”</body></html>");
  assert.equal(decoded.effectiveUrl, sourceUrl);

  const netlify = await createHandler(async () => decoded)(
    new Request("https://fanficbinder.example/api/proxy?url=" + encodeURIComponent(sourceUrl)),
  );
  assert.equal(await netlify.text(), expected);
  assert.equal(netlify.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(netlify.headers.get("x-source-url"), sourceUrl);

  const express = createExpressResponse();
  await createProxyRouteHandler(async () => decoded, () => false)({
    ip: "test-encoded-response",
    socket: { remoteAddress: "test-encoded-response" },
    protocol: "https",
    get: () => "fanficbinder.example",
    originalUrl: "/api/proxy?url=https%3A%2F%2Fstory.example%2Fstart",
    headers: {},
    query: { url: sourceUrl },
  } as never, express.response as never, () => undefined);
  assert.equal(express.statusCode, 200);
  assert.equal(express.body, expected);
  assert.equal(express.headers["content-type"], "text/plain; charset=utf-8");
  assert.equal(express.headers["x-source-url"], sourceUrl);

  const utf8Body = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(expected, "utf8"),
  ]);
  assert.equal((await fetchBytes(utf8Body, "text/html")).content, expected);
  assert.equal((await fetchBytes(Buffer.from(expected, "utf8"), "text/html; charset=utf-8")).content, expected);

  const metaDeclaredBody = Buffer.concat([
    Buffer.from('<html><head><meta charset="windows-1252"></head><body>', "ascii"),
    Buffer.from([0x93]),
    Buffer.from("caf", "ascii"),
    Buffer.from([0xe9, 0x94]),
    Buffer.from("</body></html>", "ascii"),
  ]);
  assert.equal((await fetchBytes(metaDeclaredBody, "text/html")).content,
    '<html><head><meta charset="windows-1252"></head><body>“café”</body></html>');

  const contentTypeMetaBody = Buffer.concat([
    Buffer.from('<html><head><meta http-equiv="Content-Type" content="text/html; charset=windows-1252"></head><body>', "ascii"),
    Buffer.from([0x93]),
    Buffer.from("caf", "ascii"),
    Buffer.from([0xe9, 0x94]),
    Buffer.from("</body></html>", "ascii"),
  ]);
  assert.equal((await fetchBytes(contentTypeMetaBody, "text/html")).content,
    '<html><head><meta http-equiv="Content-Type" content="text/html; charset=windows-1252"></head><body>“café”</body></html>');

  const decoyDeclarations =
    "<html><head><meta name=\"description\" content=\"charset=windows-1252\">" +
    "<!-- <meta charset=\"windows-1252\"> -->" +
    "<script>const fake = '<meta charset=\"windows-1252\">';</script>" +
    "</head><body><p>“café”</p></body></html>";
  assert.equal((await fetchBytes(Buffer.from(decoyDeclarations, "utf8"), "text/html")).content, decoyDeclarations);

  await assert.rejects(
    fetchBytes(Buffer.from("<html>story</html>", "ascii"), "text/html; charset=x-fanficbinder-invalid"),
    (error: unknown) =>
      error instanceof ProxyRequestError &&
      error.statusCode === 415 &&
      /unsupported character encoding/i.test(error.message) &&
      /manual entry/i.test(error.message),
  );

  await assert.rejects(
    fetchBytes(cp1252Body, "text/html"),
    (error: unknown) =>
      error instanceof ProxyRequestError &&
      error.statusCode === 415 &&
      /do not match/i.test(error.message) &&
      /manual entry/i.test(error.message),
  );

  await assert.rejects(
    fetchBytes(new Uint8Array(MAX_RESPONSE_BYTES + 1), "text/html; charset=utf-8"),
    (error: unknown) => error instanceof ProxyRequestError && error.statusCode === 413,
  );
});

test("Windows-1252 generic import preserves exact prose in EPUB and Reader HTML exports", async () => {
  const sourceUrl = "https://story.example/encoded";
  const body = Buffer.concat([
    Buffer.from("<!doctype html><html><head><title>Encoding story</title></head><body><article><p>", "ascii"),
    Buffer.from([0x93]),
    Buffer.from("caf", "ascii"),
    Buffer.from([0xe9, 0x94]),
    Buffer.from("</p></article></body></html>", "ascii"),
  ]);
  const fetched = await fetchReadableContent(sourceUrl, {
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async () => ({
      status: 200,
      data: body,
      headers: { "content-type": "text/html; charset=windows-1252" },
    }) as never,
  });
  const originalFetch = globalThis.fetch;
  const originalParser = globalThis.DOMParser;
  const originalSerializer = globalThis.XMLSerializer;
  const dom = new JSDOM("", { url: "https://fanficbinder.example" });
  Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: dom.window.DOMParser });
  Object.defineProperty(globalThis, "XMLSerializer", { configurable: true, value: dom.window.XMLSerializer });

  try {
    globalThis.fetch = async (input, init) => {
      const requestUrl = input instanceof Request
        ? input.url
        : new URL(String(input), "https://fanficbinder.example").toString();
      return createHandler(async () => fetched)(new Request(requestUrl, init));
    };
    const imported = await mockFetchUrl(sourceUrl);
    const contentText = new JSDOM(imported.content).window.document.body.textContent?.replace(/\s+/g, " ").trim();
    assert.equal(contentText, "“café”");

    const chapters = [{
      id: "encoded-chapter",
      title: imported.title,
      content: imported.content,
      wordCount: 1,
      sourceUrl: imported.effectiveUrl,
    }];
    const metadata = { title: "Encoding story", author: "Test Author" };

    const readerHtml = createReaderModeHTML(chapters, metadata);
    const readerText = new JSDOM(readerHtml).window.document.body.textContent?.replace(/\s+/g, " ").trim();
    assert.ok(readerText?.includes("“café”"));

    const epubBlob = await createEpubBlob(chapters, metadata);
    const archive = await JSZip.loadAsync(await epubBlob.arrayBuffer());
    const chapterFile = archive.file("OEBPS/chapter_1.xhtml");
    assert.ok(chapterFile);
    const chapterHtml = await chapterFile.async("string");
    const epubText = new JSDOM(chapterHtml, { contentType: "application/xhtml+xml" }).window.document.body.textContent;
    assert.ok(epubText?.includes("“café”"));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalParser) Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: originalParser });
    else delete (globalThis as typeof globalThis & { DOMParser?: typeof DOMParser }).DOMParser;
    if (originalSerializer) Object.defineProperty(globalThis, "XMLSerializer", { configurable: true, value: originalSerializer });
    else delete (globalThis as typeof globalThis & { XMLSerializer?: typeof XMLSerializer }).XMLSerializer;
    dom.window.close();
  }
});

test("proxy fetch follows a synthetic redirect and reports the validated final URL", async () => {
  const requestedUrls: string[] = [];
  const request: ProxyUpstreamRequest = async (url) => {
    requestedUrls.push(url);
    if (requestedUrls.length === 1) {
      return {
        status: 302,
        data: "",
        headers: { location: "https://final.example/chapters/one?edition=2#reader" },
      } as never;
    }
    return {
      status: 200,
      data: "<article>redirected story</article>",
      headers: { "content-type": "text/html; charset=utf-8" },
    } as never;
  };
  const fetched = await fetchReadableContent("https://start.example/story?edition=2#local", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    request,
  });
  assert.equal(fetched.content, "<article>redirected story</article>");
  assert.equal(fetched.effectiveUrl, "https://final.example/chapters/one?edition=2");
  assert.deepEqual(requestedUrls, [
    "https://start.example/story?edition=2",
    "https://final.example/chapters/one?edition=2",
  ]);

  await assert.rejects(
    fetchReadableContent("https://start.example/story", {
      lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      request: async () => ({
        status: 429,
        data: "",
        headers: { "retry-after": "9".repeat(129) },
      }) as never,
    }),
    (error: unknown) => error instanceof ProxyRequestError && error.kind === "permanent",
  );

  const throttled = await fetchReadableContent("https://start.example/story", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    request: async () => ({ status: 429, data: "", headers: { "retry-after": "5" } }) as never,
  }).catch((error: unknown) => error);
  assert.ok(throttled instanceof ProxyRequestError);
  assert.equal(throttled.statusCode, 429);
  assert.equal(throttled.kind, "upstream_rate_limit");
  assert.equal(throttled.retryAfter, "5");

  const retryDate = new Date(Date.now() + 30_000).toUTCString();
  const temporarilyUnavailable = await fetchReadableContent("https://start.example/story", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    request: async () => ({ status: 503, data: "", headers: { "retry-after": retryDate } }) as never,
  }).catch((error: unknown) => error);
  assert.ok(temporarilyUnavailable instanceof ProxyRequestError);
  assert.equal(temporarilyUnavailable.statusCode, 503);
  assert.equal(temporarilyUnavailable.kind, "transient");
  assert.equal(temporarilyUnavailable.retryAfter, retryDate);

  const forbidden = await fetchReadableContent("https://start.example/story", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    request: async () => ({ status: 403, data: "", headers: {} }) as never,
  }).catch((error: unknown) => error);
  assert.ok(forbidden instanceof ProxyRequestError);
  assert.equal(forbidden.statusCode, 502);
  assert.equal(forbidden.kind, "permanent");

  const invalidRedirect = await fetchReadableContent("https://start.example/story", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    request: async () => ({ status: 302, data: "", headers: { location: "http://[invalid" } }) as never,
  }).catch((error: unknown) => error);
  assert.ok(invalidRedirect instanceof ProxyRequestError);
  assert.equal(invalidRedirect.statusCode, 502);
  assert.equal(invalidRedirect.kind, "permanent");
});

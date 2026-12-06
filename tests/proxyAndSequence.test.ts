import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import JSZip from "jszip";
import { createEpubBlob } from "../client/src/lib/exporters/epub";
import { createReaderModeHTML } from "../client/src/lib/exporters/readerHtml";
import { countChapterWords } from "../client/src/lib/chapter";
import { createProxyRouteHandler } from "../server/routes";
import { createHandler } from "../functions/proxy.js";
import {
  ao3ChapterIdentity,
  areSameChapterSourceUrls,
  chapterUrlIdentity,
  chapterSourceIdentity,
  fetchViaFirstPartyProxy,
  fetchChapterSequence,
  findFallbackContent,
  findNextChapterUrl,
  hasDuplicateChapterSource,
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

test("chapter identities preserve meaningful queries and detect canonical AO3 chapter IDs", () => {
  assert.equal(chapterUrlIdentity("HTTPS://story.example:443/chapter?edition=1#note"), "https://story.example/chapter?edition=1");
  assert.notEqual(
    chapterUrlIdentity("https://story.example/chapter?edition=1"),
    chapterUrlIdentity("https://story.example/chapter?edition=2"),
  );
  const chapterAlias = "https://archiveofourown.org/chapters/12?view_adult=true";
  const verifiedChapter = "https://archiveofourown.org/works/5/chapters/12";
  assert.notEqual(ao3ChapterIdentity(chapterAlias), ao3ChapterIdentity(verifiedChapter));
  assert.equal(areSameChapterSourceUrls(chapterAlias, verifiedChapter), true);
  assert.notEqual(
    chapterSourceIdentity(verifiedChapter),
    chapterSourceIdentity("https://archiveofourown.org/works/5/chapters/13"),
  );
  assert.equal(areSameChapterSourceUrls(verifiedChapter, "https://archiveofourown.org/works/6/chapters/12"), false);
  const existing = [{ sourceUrl: "https://story.example/final/chapter?edition=1", requestedUrl: "https://story.example/short?edition=1" }];
  assert.equal(hasDuplicateChapterSource("https://story.example/short?edition=1#notes", existing), true);
  assert.equal(hasDuplicateChapterSource("https://story.example/short?edition=2", existing), false);
  assert.equal(hasDuplicateChapterSource(undefined, existing), false, "manual entries remain intentionally repeatable");
  assert.equal(hasDuplicateChapterSource(chapterAlias, [{ sourceUrl: verifiedChapter }]), true);
  assert.equal(hasDuplicateChapterSource("https://archiveofourown.org/works/99/chapters/12", [
    { sourceUrl: verifiedChapter, requestedUrl: "https://archiveofourown.org/chapters/12" },
  ]), false, "A bare alias cannot override a conflicting verified work ID");
});

test("sequence loop detection recognizes verified AO3 chapter aliases", async () => {
  const requests: string[] = [];
  const sequence = await fetchChapterSequence({
    firstUrl: "https://archiveofourown.org/works/5/chapters/12",
    fetchChapter: async (url) => {
      requests.push(url);
      return chapter(url, "https://archiveofourown.org/chapters/12");
    },
  });
  assert.equal(sequence.stopReason, "cycle");
  assert.deepEqual(requests, ["https://archiveofourown.org/works/5/chapters/12"]);
});

test("overlapping generic sequences traverse queued pages without appending them again", async () => {
  const requests: string[] = [];
  const added: string[] = [];
  const sequence = await fetchChapterSequence({
    firstUrl: "https://story.example/chapter-1",
    existingUrls: ["https://story.example/chapter-1#reader"],
    fetchChapter: async (url) => {
      requests.push(url);
      return chapter(url, url.endsWith("chapter-1") ? "/chapter-2" : null);
    },
    onChapter: ({ effectiveUrl }) => {
      added.push(effectiveUrl);
    },
  });
  assert.equal(sequence.stopReason, "complete");
  assert.deepEqual(requests, ["https://story.example/chapter-1", "https://story.example/chapter-2"]);
  assert.deepEqual(added, ["https://story.example/chapter-2"]);
  assert.deepEqual(sequence.imported.map(({ effectiveUrl }) => effectiveUrl), requests);
});

test("generic next navigation skips hidden and unusable candidates and stops on competing visible links", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalParser = globalThis.DOMParser;
  const dom = new JSDOM("", { url: "https://story.example/" });
  Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: dom.window.DOMParser });
  const longText = "This synthetic chapter has enough visible prose to be extracted safely. ".repeat(8);
  const fixtures = new Map<string, string>([
    ["https://story.example/start", `<!doctype html><html><head><title>Opening</title></head><body>
      <nav>
        <a hidden href="/hidden">Next Chapter</a>
        <a href="/styled-hidden" style="display:none">Next</a>
        <a href="/disabled" aria-disabled="true">Next Chapter</a>
        <div aria-disabled="true"><a rel="next" href="/disabled-container">Next Chapter</a></div>
        <a rel="next" href="#">Next Chapter</a>
        <a>Next Chapter</a>
        <a href="/other">Next Work</a>
        <div style="visibility:hidden"><div style="visibility:visible">
          <a rel="next" href="/chapter-2" aria-label="Next Chapter"></a>
        </div></div>
      </nav><article><h1>Opening</h1><p>${longText}</p></article></body></html>`],
    ["https://story.example/chapter-2", `<!doctype html><html><head><title>Second</title></head><body>
      <article><h1>Second Chapter</h1><p>${longText}</p></article></body></html>`],
    ["https://story.example/competing", `<!doctype html><html><head><title>Competing</title></head><body>
      <nav class="chapter-navigation"><a href="/choice-a">Next Chapter</a><a href="/choice-b">Next</a></nav>
      <article><h1>Competing</h1><p>${longText}</p></article></body></html>`],
    ["https://story.example/carousel", `<!doctype html><html><head><title>Carousel</title></head><body>
      <div class="carousel"><a href="/slide/2">Next</a></div>
      <article><h1>Carousel</h1><p>${longText}</p></article></body></html>`],
    ["https://story.example/paged", `<!doctype html><html><head><title>Paged</title></head><body>
      <nav class="chapter-navigation"><a href="/chapter-2">Next</a></nav>
      <article><h1>Paged</h1><p>${longText}</p></article></body></html>`],
  ]);
  globalThis.fetch = async (input) => {
    const proxyRequest = new URL(String(input), "https://fanficbinder.example");
    const sourceUrl = proxyRequest.searchParams.get("url");
    assert.ok(sourceUrl);
    const body = fixtures.get(sourceUrl);
    assert.ok(body, `fixture exists for ${sourceUrl}`);
    return new Response(body, { headers: { "X-Source-Url": sourceUrl, "X-Source-Kind": "html" } });
  };

  try {
    const parser = new dom.window.DOMParser();
    const startDoc = parser.parseFromString(fixtures.get("https://story.example/start")!, "text/html");
    const startBase = startDoc.createElement("base");
    startBase.href = "https://story.example/start";
    startDoc.head.appendChild(startBase);
    assert.equal(findNextChapterUrl(startDoc), "https://story.example/chapter-2");

    const sequence = await fetchChapterSequence({
      firstUrl: "https://story.example/start",
      fetchChapter: (url, signal) => mockFetchUrl(url, { signal, maxPacerWaitMs: 60_000 }),
    });
    assert.equal(sequence.stopReason, "complete");
    assert.deepEqual(sequence.imported.map(({ effectiveUrl }) => effectiveUrl), [
      "https://story.example/start",
      "https://story.example/chapter-2",
    ]);
    assert.deepEqual(sequence.imported.map(({ title }) => title), ["Opening", "Second"]);

    const competing = await fetchChapterSequence({
      firstUrl: "https://story.example/competing",
      fetchChapter: (url, signal) => mockFetchUrl(url, { signal, maxPacerWaitMs: 60_000 }),
    });
    assert.equal(competing.stopReason, "ambiguous-next");
    assert.deepEqual(competing.imported.map(({ effectiveUrl }) => effectiveUrl), ["https://story.example/competing"]);

    const carousel = await fetchChapterSequence({
      firstUrl: "https://story.example/carousel",
      fetchChapter: (url, signal) => mockFetchUrl(url, { signal, maxPacerWaitMs: 60_000 }),
    });
    assert.equal(carousel.stopReason, "complete", "an unrelated carousel Next link is ignored");
    assert.deepEqual(carousel.imported.map(({ effectiveUrl }) => effectiveUrl), ["https://story.example/carousel"]);

    const paged = await fetchChapterSequence({
      firstUrl: "https://story.example/paged",
      fetchChapter: (url, signal) => mockFetchUrl(url, { signal, maxPacerWaitMs: 60_000 }),
    });
    assert.equal(paged.stopReason, "complete");
    assert.deepEqual(paged.imported.map(({ effectiveUrl }) => effectiveUrl), [
      "https://story.example/paged",
      "https://story.example/chapter-2",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalParser) Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: originalParser });
    else delete (globalThis as { DOMParser?: unknown }).DOMParser;
    dom.window.close();
  }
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
  assert.equal(limit.checkpoint.chaptersFetched, 50);
  assert.equal(limit.checkpoint.limitReached, true);

  const continuationRequests: string[] = [];
  const continuation = await fetchChapterSequence({
    initialState: limit.checkpoint,
    fetchChapter: async (url) => {
      continuationRequests.push(url);
      const next = Number(url.split("/").at(-1)) + 1;
      return chapter(url, `https://story.example/chapter/${next}`);
    },
  });
  assert.equal(continuation.stopReason, "limit");
  assert.equal(continuationRequests.length, 50);
  assert.equal(continuationRequests[0], "https://story.example/chapter/51");
  assert.equal(continuation.checkpoint.chaptersFetched, 100);
  assert.equal(continuation.checkpoint.pendingUrl, "https://story.example/chapter/101");
  assert.ok(continuation.checkpoint.visitedUrls.length <= 100);

  const loopRequests: string[] = [];
  const loopBack = await fetchChapterSequence({
    initialState: limit.checkpoint,
    fetchChapter: async (url) => {
      loopRequests.push(url);
      return chapter(url, "https://story.example/chapter/1");
    },
  });
  assert.equal(loopBack.stopReason, "cycle");
  assert.deepEqual(loopRequests, ["https://story.example/chapter/51"]);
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
    method: "GET",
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

test("AO3 chapter fetch validates local HTML responses before queueing or export", async () => {
  const originalFetch = globalThis.fetch;
  const originalParser = globalThis.DOMParser;
  const dom = new JSDOM();
  Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: dom.window.DOMParser });

  const workUrl = "https://archiveofourown.org/works/700";
  const chapterUrl = `${workUrl}/chapters/101`;
  const aliasUrl = "https://archiveofourown.org/chapters/101";
  const chapter2Url = `${workUrl}/chapters/102`;
  const oneShotUrl = "https://archiveofourown.org/works/800/chapters/801";
  const loginUrl = `${workUrl}/chapters/201`;
  const adultUrl = `${workUrl}/chapters/202`;
  const staleUrl = `${workUrl}/chapters/301`;
  const crossSiteUrl = `${workUrl}/chapters/302`;
  const genericUrl = "https://story.example/redirect-to-ao3";
  const profileUrl = "https://archiveofourown.org/users/reader/pseuds/reader";
  const oneShotTitle = "A Standalone AO3 Work";
  const oneShotHtml = `<!doctype html><html lang="en"><body><div id="main">
    <div class="work" id="work_800"><div id="work-skin"><div id="workskin">
      <div class="preface group"><h2 class="title heading">${oneShotTitle}</h2></div>
      <div id="chapters"><div class="chapter" id="chapter-801">
        <div class="userstuff"><h3 class="landmark heading" id="work">Chapter Text</h3>
          <p>Standalone prose appears with no chapter title heading. This work metadata provides its title.</p>
        </div>
      </div></div>
    </div></div></div></div></body></html>`;
  const ao3Chapter = (id: string, title: string, prose: string, nextId?: string) => `
    <!doctype html><html lang="en"><body><div id="main">
      <div class="work" id="work_700">
        <ul class="work navigation actions">${nextId ? `<li class="chapter next"><a href="/works/700/chapters/${nextId}">Next Chapter</a></li>` : ""}</ul>
        <div id="work-skin"><div id="workskin"><div id="chapters">
          <div class="chapter" id="chapter-${id}">
            <div class="chapter preface"><h3 class="title"><a href="/works/700/chapters/${id}">${title}</a></h3></div>
            <div class="userstuff"><p>${prose}</p></div>
          </div>
        </div></div></div>
      </div>
    </div></body></html>`;
  const loginGate = `<!doctype html><html><body><div id="main"><h2 class="heading">Log In</h2><p>This work is only available to registered users.</p><p>Please log in to access this work.</p></div></body></html>`;
  const adultGate = `<!doctype html><html><body><div id="main"><h2 class="heading">This work could have adult content. You must be 18 or older to read this.</h2><p>Please confirm that you are allowed to view the work.</p><a href="/works/700?view_adult=true">I agree to the terms</a></div></body></html>`;
  const userPageProse = "A user profile that should remain available to the ordinary readable page extractor. ".repeat(8);
  const responses = new Map<string, { body: string; effectiveUrl: string }>([
    [workUrl, { body: ao3Chapter("101", "First Chapter", "Genuine AO3 story prose is queued and exported.", "102"), effectiveUrl: chapterUrl }],
    [aliasUrl, { body: ao3Chapter("101", "First Chapter", "AO3 chapter URL alias resolves to the same chapter."), effectiveUrl: chapterUrl }],
    [chapter2Url, { body: ao3Chapter("102", "Second Chapter", "The second chapter follows the validated AO3 next link."), effectiveUrl: chapter2Url }],
    [loginUrl, { body: loginGate, effectiveUrl: loginUrl }],
    [adultUrl, { body: adultGate, effectiveUrl: adultUrl }],
    [staleUrl, { body: ao3Chapter("302", "New Chapter", "A stale explicit chapter response."), effectiveUrl: `${workUrl}/chapters/302` }],
    [crossSiteUrl, { body: `<article><h1>Generic redirected page</h1><p>${"This page must never be imported as AO3 chapter prose. ".repeat(8)}</p></article>`, effectiveUrl: "https://story.example/readable" }],
    [genericUrl, { body: ao3Chapter("101", "Unexpected AO3 Chapter", "This response must not be treated as the requested generic story."), effectiveUrl: chapterUrl }],
    [profileUrl, { body: `<html><body><main><article><h1>Reader Profile</h1><p>${userPageProse}</p></article></main></body></html>`, effectiveUrl: profileUrl }],
    [oneShotUrl, { body: oneShotHtml, effectiveUrl: oneShotUrl }],
  ]);

  globalThis.fetch = async (input) => {
    const proxyRequest = new URL(String(input), "https://fanficbinder.example");
    const sourceUrl = proxyRequest.searchParams.get("url");
    assert.ok(sourceUrl, "client request includes its source URL");
    const fixture = responses.get(sourceUrl);
    assert.ok(fixture, `local AO3 fixture exists for ${sourceUrl}`);
    return new Response(fixture.body, {
      headers: { "X-Source-Url": fixture.effectiveUrl, "X-Source-Kind": "html" },
    });
  };

  try {
    const queued: Array<{ id: string; title: string; content: string; wordCount: number; sourceUrl: string }> = [];
    const sequence = await fetchChapterSequence({
      firstUrl: workUrl,
      fetchChapter: (url, signal) => mockFetchUrl(url, { signal, maxPacerWaitMs: 60_000 }),
      onChapter: (chapter) => queued.push({
        id: `queued-${queued.length + 1}`,
        title: chapter.title,
        content: chapter.content,
        wordCount: 0,
        sourceUrl: chapter.effectiveUrl,
      }),
    });
    assert.equal(sequence.stopReason, "complete");
    assert.equal(queued.length, 2);
    assert.equal(queued[0].title, "First Chapter");
    assert.match(queued[0].content, /Genuine AO3 story prose/);
    assert.equal(queued[1].title, "Second Chapter");
    assert.match(queued[1].content, /validated AO3 next link/);
    const readerExport = createReaderModeHTML(queued, { title: "AO3 Fixture Work", author: "Fixture Author" });
    assert.match(readerExport, /Genuine AO3 story prose is queued and exported/);
    assert.match(readerExport, /second chapter follows the validated AO3 next link/);

    await assert.rejects(mockFetchUrl(loginUrl, { maxPacerWaitMs: 60_000 }), /requires an AO3 login/i);
    await assert.rejects(mockFetchUrl(adultUrl, { maxPacerWaitMs: 60_000 }), /adult-content/i);
    await assert.rejects(mockFetchUrl(staleUrl, { maxPacerWaitMs: 60_000 }), /different chapter/i);
    await assert.rejects(mockFetchUrl(crossSiteUrl, { maxPacerWaitMs: 60_000 }), /AO3 URL does not match/i);
    await assert.rejects(mockFetchUrl(genericUrl, { maxPacerWaitMs: 60_000 }), /AO3 URL does not match/i);

    const alias = await mockFetchUrl(aliasUrl, { maxPacerWaitMs: 60_000 });
    assert.equal(alias.effectiveUrl, chapterUrl);
    assert.match(alias.content, /alias resolves to the same chapter/);
    const profile = await mockFetchUrl(profileUrl, { maxPacerWaitMs: 60_000 });
    assert.match(profile.content, /ordinary readable page extractor/);

    const directOneShot = await mockFetchUrl(oneShotUrl, { maxPacerWaitMs: 60_000 });
    assert.equal(directOneShot.title, oneShotTitle);
    assert.match(directOneShot.content, /Standalone prose appears/);
    const oneShot = await fetchChapterSequence({
      firstUrl: oneShotUrl,
      fetchChapter: (url, signal) => mockFetchUrl(url, { signal, maxPacerWaitMs: 60_000 }),
    });
    assert.equal(oneShot.stopReason, "complete");
    assert.equal(oneShot.imported[0].title, oneShotTitle);
    const oneShotChapter = {
      id: "ao3-one-shot",
      title: oneShot.imported[0].title,
      content: oneShot.imported[0].content,
      wordCount: countChapterWords(oneShot.imported[0].content),
      sourceUrl: oneShotUrl,
    };
    const oneShotReader = createReaderModeHTML([oneShotChapter], { title: "One Shot Binder", author: "Fixture Author" });
    assert.match(oneShotReader, new RegExp(oneShotTitle));
    const oneShotEpub = await createEpubBlob([oneShotChapter], { title: "One Shot Binder", author: "Fixture Author" });
    const oneShotZip = await JSZip.loadAsync(await oneShotEpub.arrayBuffer());
    const oneShotXhtml = await oneShotZip.file("OEBPS/chapter_1.xhtml")!.async("string");
    assert.match(oneShotXhtml, new RegExp(oneShotTitle));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalParser) Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: originalParser });
    else delete (globalThis as { DOMParser?: unknown }).DOMParser;
    dom.window.close();
  }
});

test("generic HTML extraction prunes hidden text but retains visible descendants for both exports and counts", async () => {
  const originalFetch = globalThis.fetch;
  const originalParser = globalThis.DOMParser;
  const dom = new JSDOM();
  Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: dom.window.DOMParser });
  const requestedUrl = "https://story.example/visibility-hidden-root";
  const effectiveUrl = "https://story.example/final/visibility-hidden-root";
  const hiddenProse = "INVISIBLE PROSE MUST NOT LEAK INTO THE CHAPTER. ".repeat(8);
  const visibleProse = "VISIBLE DESCENDANT PROSE BELONGS IN THE EXTRACTED CHAPTER. ".repeat(8);
  const html = `<!doctype html><html><head><title>Visibility Regression</title></head><body>
    <div style="visibility:hidden"><p>${hiddenProse}</p>
      <div style="visibility:visible"><article><p>${visibleProse}</p></article></div>
    </div><nav><a rel="next" href="next-chapter" aria-label="Next Chapter"></a></nav></body></html>`;
  globalThis.fetch = async () => new Response(html, {
    headers: { "X-Source-Url": effectiveUrl, "X-Source-Kind": "html" },
  });

  try {
    const imported = await mockFetchUrl(requestedUrl, { maxPacerWaitMs: 60_000 });
    assert.equal(imported.nextUrl, "https://story.example/final/next-chapter");
    assert.doesNotMatch(imported.content, /INVISIBLE PROSE MUST NOT LEAK/);
    assert.match(imported.content, /VISIBLE DESCENDANT PROSE BELONGS/);

    const expectedWords = countChapterWords(`<p>${visibleProse}</p>`);
    const chapterWords = countChapterWords(imported.content);
    assert.equal(chapterWords, expectedWords);
    const chapter = {
      id: "visibility-regression",
      title: imported.title,
      content: imported.content,
      wordCount: chapterWords,
      sourceUrl: imported.effectiveUrl,
    };
    const reader = createReaderModeHTML([chapter], { title: "Visibility Regression", author: "Fixture Author" });
    assert.doesNotMatch(reader, /INVISIBLE PROSE MUST NOT LEAK/);
    assert.match(reader, /VISIBLE DESCENDANT PROSE BELONGS/);

    const epubBlob = await createEpubBlob([chapter], { title: "Visibility Regression", author: "Fixture Author" });
    const epub = await JSZip.loadAsync(await epubBlob.arrayBuffer());
    const epubChapter = epub.file("OEBPS/chapter_1.xhtml");
    assert.ok(epubChapter);
    const epubContent = await epubChapter.async("string");
    assert.doesNotMatch(epubContent, /INVISIBLE PROSE MUST NOT LEAK/);
    assert.match(epubContent, /VISIBLE DESCENDANT PROSE BELONGS/);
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
  assert.equal(netlifySuccess.headers.get("x-source-kind"), "html");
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
    method: "GET",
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
  assert.equal(expressSuccess.headers["x-source-kind"], "html");
  assert.equal(expressSuccess.headers["cache-control"], "no-store");
  assert.equal(expressSuccess.headers["content-security-policy"], "default-src 'none'; sandbox");
  assert.equal(expressSuccess.headers["x-content-type-options"], "nosniff");

  const expressError = createExpressResponse();
  await createProxyRouteHandler(async () => { throw upstreamError; }, () => false)({
    method: "GET",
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
    method: "GET",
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

test("Express proxy rejects HEAD and invalid request metadata before fetching", async () => {
  let fetchCalls = 0;
  const handler = createProxyRouteHandler(async () => {
    fetchCalls += 1;
    return { content: "story", effectiveUrl: "https://story.example/chapter", sourceKind: "html" };
  }, () => false);
  const request = (overrides: Record<string, unknown> = {}) => ({
    method: "GET",
    ip: "test-proxy-method",
    socket: { remoteAddress: "test-proxy-method" },
    protocol: "https",
    get: () => "fanficbinder.example",
    originalUrl: "/api/proxy?url=https%3A%2F%2Fstory.example%2Fchapter",
    headers: {},
    query: { url: "https://story.example/chapter" },
    ...overrides,
  });

  const netlifyHead = await createHandler(async () => {
    fetchCalls += 1;
    return { content: "story", effectiveUrl: "https://story.example/chapter" };
  })(new Request("https://fanficbinder.example/api/proxy?url=https%3A%2F%2Fstory.example%2Fchapter", { method: "HEAD" }));
  assert.equal(netlifyHead.status, 405);
  assert.equal(netlifyHead.headers.get("allow"), "GET");

  const head = createExpressResponse();
  await handler(request({ method: "HEAD" }) as never, head.response as never, () => undefined);
  assert.equal(head.statusCode, 405);
  assert.equal(head.headers.allow, "GET");
  assert.deepEqual(head.body, { error: "Only GET requests are supported." });

  const invalidHost = createExpressResponse();
  await handler(request({ get: () => "bad host" }) as never, invalidHost.response as never, () => undefined);
  assert.equal(invalidHost.statusCode, 400);
  assert.deepEqual(invalidHost.body, { error: "The proxy request URL or host is invalid.", kind: "permanent" });

  const invalidOrigin = createExpressResponse();
  await handler(request({ headers: { origin: "https://fanficbinder.example/path" } }) as never,
    invalidOrigin.response as never, () => undefined);
  assert.equal(invalidOrigin.statusCode, 400);
  assert.deepEqual(invalidOrigin.body, { error: "The proxy request origin is invalid.", kind: "permanent" });
  assert.equal(fetchCalls, 0);

  const trustedTlsTerminator = createExpressResponse();
  await handler(request({
    headers: {
      origin: "https://fanficbinder.example",
      "x-forwarded-host": "untrusted.example",
      "x-forwarded-proto": "http",
    },
  }) as never, trustedTlsTerminator.response as never, () => undefined);
  assert.equal(trustedTlsTerminator.statusCode, 200);
  assert.equal(fetchCalls, 1, "the route uses Express's configured protocol and Host authority, not forwarded headers");

  const unexpectedError = new Error("unexpected handler failure");
  let routedError: unknown;
  await createProxyRouteHandler(async () => { throw unexpectedError; }, () => false)(
    request() as never,
    createExpressResponse().response as never,
    (error) => { routedError = error; },
  );
  assert.equal(routedError, unexpectedError);
  assert.equal(fetchCalls, 1);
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
    method: "GET",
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

test("text/plain proxy content stays inert and preserves paragraphs through both exports", async () => {
  const sourceUrl = "https://story.example/chapter-1.txt?edition=2";
  const prose = "<tag> & A & B\r\ncontinued line\r\n\rSecond paragraph [with brackets] & src=\"/src/main.tsx\" & <end>";
  const fetched = await fetchReadableContent(sourceUrl, {
    lookup: async () => [{ address: "8.8.8.8", family: 4 }],
    request: async () => ({
      status: 200,
      data: Buffer.from(prose, "utf8"),
      headers: { "content-type": "text/plain; charset=utf-8" },
    }) as never,
  });
  assert.equal(fetched.sourceKind, "plain-text");
  assert.equal(fetched.content, prose);

  const requestUrl = "https://fanficbinder.example/api/proxy?url=" + encodeURIComponent(sourceUrl);
  const netlify = await createHandler(async () => fetched)(new Request(requestUrl));
  assert.equal(netlify.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(netlify.headers.get("cache-control"), "no-store");
  assert.equal(netlify.headers.get("x-source-kind"), "plain-text");
  assert.equal(netlify.headers.get("x-source-url"), sourceUrl);
  assert.equal(await netlify.text(), prose);

  const express = createExpressResponse();
  await createProxyRouteHandler(async () => fetched, () => false)({
    method: "GET",
    ip: "test-plain-text-source-kind",
    socket: { remoteAddress: "test-plain-text-source-kind" },
    protocol: "https",
    get: () => "fanficbinder.example",
    originalUrl: "/api/proxy?url=" + encodeURIComponent(sourceUrl),
    headers: {},
    query: { url: sourceUrl },
  } as never, express.response as never, () => undefined);
  assert.equal(express.statusCode, 200);
  assert.equal(express.headers["content-type"], "text/plain; charset=utf-8");
  assert.equal(express.headers["x-source-kind"], "plain-text");
  assert.equal(express.body, prose);

  const originalFetch = globalThis.fetch;
  const originalParser = globalThis.DOMParser;
  const originalSerializer = globalThis.XMLSerializer;
  const dom = new JSDOM("", { url: "https://fanficbinder.example" });
  try {
    Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: dom.window.DOMParser });
    Object.defineProperty(globalThis, "XMLSerializer", { configurable: true, value: dom.window.XMLSerializer });
    globalThis.fetch = async (input, init) => {
      const proxyUrl = input instanceof Request
        ? input.url
        : new URL(String(input), "https://fanficbinder.example").toString();
      if (new URL(proxyUrl).searchParams.get("url") === "https://story.example/legacy.html") {
        return new Response("<article><p>Legacy adapter HTML survives.</p></article>", {
          headers: { "x-source-url": "https://story.example/legacy.html" },
        });
      }
      return createHandler(async () => fetched)(new Request(proxyUrl, init));
    };
    const imported = await mockFetchUrl(sourceUrl);
    assert.equal(imported.title, "chapter 1");
    assert.equal(imported.effectiveUrl, sourceUrl);
    assert.equal(imported.content,
      "<p>&lt;tag&gt; &amp; A &amp; B<br />continued line</p><p>Second paragraph [with brackets] &amp; src=&quot;/src/main.tsx&quot; &amp; &lt;end&gt;</p>");
    await assert.rejects(
      mockFetchUrl("https://archiveofourown.org/works/12345/chapters/67890"),
      /AO3 did not return an HTML chapter\. Use Manual Entry/,
    );
    const legacyImported = await mockFetchUrl("https://story.example/legacy.html");
    assert.match(legacyImported.content, /Legacy adapter HTML survives\./);

    const chapters = [{
      id: "plain-text-chapter",
      title: imported.title,
      content: imported.content,
      wordCount: 9,
      sourceUrl: imported.effectiveUrl,
    }];
    const metadata = { title: "Plain Text Import", author: "Test Author" };
    const readerHtml = createReaderModeHTML(chapters, metadata);
    const readerDocument = new JSDOM(readerHtml).window.document;
    const readerChapter = readerDocument.querySelector(".chapter");
    assert.equal(readerChapter?.querySelectorAll("p").length, 2);
    assert.equal(readerChapter?.querySelectorAll("p")[0].querySelectorAll("br").length, 1);
    assert.equal(readerChapter?.querySelectorAll("p")[0].textContent, "<tag> & A & Bcontinued line");
    assert.equal(readerChapter?.querySelectorAll("p")[1].textContent,
      'Second paragraph [with brackets] & src="/src/main.tsx" & <end>');

    const epubBlob = await createEpubBlob(chapters, metadata);
    const archive = await JSZip.loadAsync(await epubBlob.arrayBuffer());
    const chapterFile = archive.file("OEBPS/chapter_1.xhtml");
    assert.ok(chapterFile);
    const chapterHtml = await chapterFile.async("string");
    const epubDocument = new JSDOM(chapterHtml, { contentType: "application/xhtml+xml" }).window.document;
    assert.equal(epubDocument.querySelectorAll("p").length, 2);
    assert.equal(epubDocument.querySelectorAll("p")[0].querySelectorAll("br").length, 1);
    assert.equal(epubDocument.querySelectorAll("p")[0].textContent, "<tag> & A & Bcontinued line");
    assert.equal(epubDocument.querySelectorAll("p")[1].textContent,
      'Second paragraph [with brackets] & src="/src/main.tsx" & <end>');
    assert.equal(readerChapter?.querySelector("tag"), null);
    assert.equal(epubDocument.querySelector("tag"), null);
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

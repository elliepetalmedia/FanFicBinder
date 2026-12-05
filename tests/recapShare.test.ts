import assert from "node:assert/strict";
import test from "node:test";
import { getPreparedRecapFile, startRecapFileShare } from "../client/src/lib/recapShare";

test("starts sharing synchronously with the exact image, text, title, and URL payload", async () => {
  const file = new File(["png"], "recap.png", { type: "image/png" });
  const calls: string[] = [];
  let checkedPayload: ShareData | undefined;
  let sharedPayload: ShareData | undefined;
  const result = startRecapFileShare({
    canShare(payload) {
      checkedPayload = payload;
      calls.push("canShare");
      return true;
    },
    share(payload) {
      sharedPayload = payload;
      calls.push("share");
      return Promise.resolve();
    },
  }, file, { title: "Reading recap", text: "Three stories", url: "https://example.test/recap/" });

  assert.deepEqual(calls, ["canShare", "share"]);
  assert.equal(checkedPayload, sharedPayload);
  assert.deepEqual(sharedPayload, {
    title: "Reading recap",
    text: "Three stories",
    url: "https://example.test/recap/",
    files: [file],
  });
  await result;
});

test("skips an unsupported payload and permits sharing when canShare is unavailable", () => {
  const file = new File(["png"], "recap.png", { type: "image/png" });
  let shareCalls = 0;
  const options = { title: "Reading recap", text: "Three stories", url: "https://example.test/recap/" };

  assert.equal(startRecapFileShare({
    canShare: () => false,
    share: () => { shareCalls += 1; return Promise.resolve(); },
  }, file, options), null);
  assert.equal(shareCalls, 0);

  const result = startRecapFileShare({
    share: () => { shareCalls += 1; return Promise.resolve(); },
  }, file, options);
  assert.ok(result);
  assert.equal(shareCalls, 1);
});

test("does not reuse a prepared file after recap inputs change", () => {
  const file = new File(["png"], "recap.png", { type: "image/png" });
  const prepared = { key: "old card", file };

  assert.equal(getPreparedRecapFile(null, "current card"), undefined);
  assert.equal(getPreparedRecapFile(prepared, "new card"), undefined);
  assert.equal(getPreparedRecapFile(prepared, "old card"), file);
});

test("preserves native cancellation as an AbortError for the UI to report separately", async () => {
  const cancellation = new DOMException("Share cancelled", "AbortError");
  const result = startRecapFileShare({
    share: () => Promise.reject(cancellation),
  }, new File(["png"], "recap.png", { type: "image/png" }), {
    title: "Reading recap",
    text: "Three stories",
    url: "https://example.test/recap/",
  });

  assert.ok(result);
  await assert.rejects(result, (error) => error === cancellation && error.name === "AbortError");
});

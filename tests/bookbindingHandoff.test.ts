import assert from "node:assert/strict";
import test from "node:test";
import {
  BOOKBINDING_HANDOFF_MAX_AGE_MS,
  consumeBookbindingHandoff,
  storeBookbindingHandoff,
} from "../client/src/lib/bookbindingHandoff";

test("explicit page handoffs transfer only the selected count and source once", () => {
  assert.equal(storeBookbindingHandoff({
    destination: "signature", publicationPages: 480, source: "estimated",
  }, 1_000), true);
  assert.deepEqual(consumeBookbindingHandoff("signature", 1_001), {
    destination: "signature", publicationPages: 480, source: "estimated",
  });
  assert.equal(consumeBookbindingHandoff("signature", 1_002), null);

  assert.equal(storeBookbindingHandoff({
    destination: "signature", publicationPages: 250, source: "known",
  }, 2_000), true);
  assert.deepEqual(consumeBookbindingHandoff("signature", 2_001), {
    destination: "signature", publicationPages: 250, source: "known",
  });
});

test("padded page and spine transfers keep destination-specific numeric values", () => {
  assert.equal(storeBookbindingHandoff({ destination: "spine", paddedPublicationPages: 252 }, 3_000), true);
  assert.deepEqual(consumeBookbindingHandoff("spine", 3_001), {
    destination: "spine", paddedPublicationPages: 252,
  });

  assert.equal(storeBookbindingHandoff({ destination: "cover", spineWidthMm: 12.625 }, 4_000), true);
  assert.deepEqual(consumeBookbindingHandoff("cover", 4_001), {
    destination: "cover", spineWidthMm: 12.625,
  });
});

test("handoffs expire, reject future times, and clear after an incorrect destination", () => {
  assert.equal(storeBookbindingHandoff({
    destination: "signature", publicationPages: 250, source: "known",
  }, 5_000), true);
  assert.equal(consumeBookbindingHandoff("signature", 5_000 + BOOKBINDING_HANDOFF_MAX_AGE_MS), null);

  assert.equal(storeBookbindingHandoff({ destination: "cover", spineWidthMm: 9.2 }, 7_000), true);
  assert.equal(consumeBookbindingHandoff("cover", 6_999), null);

  assert.equal(storeBookbindingHandoff({ destination: "spine", paddedPublicationPages: 252 }, 8_000), true);
  assert.equal(consumeBookbindingHandoff("cover", 8_001), null);
  assert.equal(consumeBookbindingHandoff("spine", 8_002), null);
});

test("invalid counts, measurements and unexpected fields cannot be transferred", () => {
  for (const publicationPages of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(storeBookbindingHandoff({
      destination: "signature", publicationPages, source: "known",
    } as never, 10_000), false);
  }
  assert.equal(storeBookbindingHandoff({
    destination: "signature", publicationPages: 250, source: "known", title: "Private title",
  } as never, 10_000), false);
  assert.equal(storeBookbindingHandoff({ destination: "spine", paddedPublicationPages: 2.5 }, 10_000), false);
  assert.equal(storeBookbindingHandoff({ destination: "cover", spineWidthMm: 0 }, 10_000), false);
  assert.equal(storeBookbindingHandoff({ destination: "cover", spineWidthMm: Number.NaN }, 10_000), false);
  assert.equal(storeBookbindingHandoff({ destination: "cover", spineWidthMm: 2_001 }, 10_000), false);
  assert.equal(consumeBookbindingHandoff("signature", 10_001), null);
});

test("handoffs use only in-memory state and overwrite the previous pending value", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      get() { throw new Error("Browser storage must not be accessed."); },
    });
    assert.equal(storeBookbindingHandoff({
      destination: "signature", publicationPages: 480, source: "estimated",
    }, 12_000), true);
    assert.equal(storeBookbindingHandoff({
      destination: "spine", paddedPublicationPages: 252,
    }, 12_001), true);
    assert.deepEqual(consumeBookbindingHandoff("spine", 12_002), {
      destination: "spine", paddedPublicationPages: 252,
    });
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

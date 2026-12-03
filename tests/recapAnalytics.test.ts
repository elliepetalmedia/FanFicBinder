import assert from "node:assert/strict";
import { trackRecapEvent, type RecapEvent } from "../client/src/lib/recapAnalytics";

export function runRecapAnalyticsTests() {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const events: RecapEvent[] = ["fanfic_recap_started", "fanfic_recap_generated", "fanfic_recap_image_downloaded", "fanfic_recap_text_copied", "fanfic_recap_share_completed", "fanfic_recap_to_calculator"];
  try {
    const calls: unknown[][] = [];
    Object.defineProperty(globalThis, "window", { configurable: true, value: { gtag: (...args: unknown[]) => calls.push(args) } });
    events.forEach(trackRecapEvent);
    assert.deepEqual(calls, events.map((event) => ["event", event, {
      send_to: "G-JSR0ENQPEY", page_location: "https://fanficbinder.com/tools/fanfiction-wrapped/", page_referrer: "",
    }]));
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    assert.doesNotThrow(() => trackRecapEvent("fanfic_recap_started"));
    Object.defineProperty(globalThis, "window", { configurable: true, value: { gtag: () => { throw new Error("Blocked"); } } });
    assert.doesNotThrow(() => trackRecapEvent("fanfic_recap_generated"));
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

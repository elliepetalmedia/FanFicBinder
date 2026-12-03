import assert from "node:assert/strict";
import { trackReadingCalculatorEvent, type ReadingCalculatorEvent } from "../client/src/lib/readingCalculatorAnalytics";

export function runReadingCalculatorAnalyticsTests() {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    const calls: unknown[][] = [];
    Object.defineProperty(globalThis, "window", { configurable: true, value: { gtag: (...args: unknown[]) => calls.push(args) } });
    const events: ReadingCalculatorEvent[] = ["reading_calculator_used", "reading_stats_copied", "reading_plan_created", "calculator_to_converter"];
    for (const event of events) trackReadingCalculatorEvent(event);
    assert.deepEqual(calls, events.map((event) => ["event", event, {
      send_to: "G-JSR0ENQPEY",
      page_location: "https://fanficbinder.com/tools/reading-calculator/",
      page_referrer: "",
    }]));
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    assert.doesNotThrow(() => trackReadingCalculatorEvent("reading_calculator_used"));
    Object.defineProperty(globalThis, "window", { configurable: true, value: { gtag: () => { throw new Error("Analytics blocked"); } } });
    assert.doesNotThrow(() => trackReadingCalculatorEvent("reading_plan_created"));
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

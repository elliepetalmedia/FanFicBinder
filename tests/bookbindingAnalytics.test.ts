import assert from "node:assert/strict";
import test from "node:test";
import { trackBookbindingEvent, type BookbindingEvent, type BookbindingCalculatorId } from "../client/src/lib/bookbindingAnalytics";

test("bookbinding analytics send fixed events and canonical calculator paths", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    const calls: unknown[][] = [];
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { gtag: (...args: unknown[]) => calls.push(args) },
    });
    const events: BookbindingEvent[] = [
      "bookbinding_calculator_started",
      "bookbinding_calculation_completed",
      "bookbinding_summary_copied",
      "bookbinding_related_calculator_opened",
    ];
    const calculators: BookbindingCalculatorId[] = ["hub", "pages", "signature", "spine", "cover"];
    for (const calculator of calculators) {
      for (const event of events) trackBookbindingEvent(event, calculator);
    }
    trackBookbindingEvent("private title" as BookbindingEvent, "pages");
    trackBookbindingEvent("bookbinding_calculator_started", "250 pages" as BookbindingCalculatorId);
    assert.deepEqual(calls, calculators.flatMap((calculator) => events.map((event) => [
      "event", event, {
        send_to: "G-JSR0ENQPEY",
        calculator_id: calculator,
        page_location: `https://fanficbinder.com/tools/${{
          hub: "bookbinding-calculators",
          pages: "word-count-to-pages",
          signature: "bookbinding-signature-calculator",
          spine: "book-spine-calculator",
          cover: "book-cover-size-calculator",
        }[calculator]}/`,
        page_referrer: "",
      },
    ])));
    assert.doesNotMatch(JSON.stringify(calls), /private title|fanfiction|250 pages|12\.625/);

    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    assert.doesNotThrow(() => trackBookbindingEvent("bookbinding_calculator_started", "hub"));
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { gtag: () => { throw new Error("Analytics blocked"); } },
    });
    assert.doesNotThrow(() => trackBookbindingEvent("bookbinding_calculation_completed", "cover"));
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

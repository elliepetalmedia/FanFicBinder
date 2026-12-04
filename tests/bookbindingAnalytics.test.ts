import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { trackBookbindingEvent, type BookbindingEvent, type BookbindingCalculatorId } from "../client/src/lib/bookbindingAnalytics";
import { useCalculatorActivity } from "../client/src/components/reading/BookbindingControls";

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

test("calculator activity tracks accepted handoffs once and waits for a result", () => {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  const actEnvironmentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  const dom = new JSDOM("<!doctype html><div id=\"root\"></div>");
  const calls: unknown[][] = [];
  (dom.window as Window & { gtag?: (...args: unknown[]) => void }).gtag = (...args) => calls.push(args);
  Object.defineProperty(globalThis, "window", { configurable: true, value: dom.window });
  Object.defineProperty(globalThis, "document", { configurable: true, value: dom.window.document });
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });

  let begin = () => {};
  function Probe({ ready, handoffAccepted }: { ready: boolean; handoffAccepted: boolean }) {
    begin = useCalculatorActivity("spine", ready, handoffAccepted);
    return null;
  }

  let root = createRoot(dom.window.document.getElementById("root")!);
  const renderActivity = (ready: boolean, handoffAccepted: boolean) => createElement(StrictMode, null,
    createElement(Probe, { ready, handoffAccepted }));
  try {
    act(() => root.render(renderActivity(false, true)));
    assert.deepEqual(calls.map((call) => call.slice(0, 2)), [["event", "bookbinding_calculator_started"]]);

    act(() => root.render(renderActivity(true, true)));
    assert.deepEqual(calls.map((call) => call.slice(0, 2)), [
      ["event", "bookbinding_calculator_started"],
      ["event", "bookbinding_calculation_completed"],
    ]);

    act(() => {
      begin();
      root.render(renderActivity(false, true));
    });
    act(() => root.render(renderActivity(true, true)));
    assert.deepEqual(calls.map((call) => call.slice(0, 2)), [
      ["event", "bookbinding_calculator_started"],
      ["event", "bookbinding_calculation_completed"],
    ]);
    assert.doesNotMatch(JSON.stringify(calls), /title|fiction|page count|40,448/);

    act(() => root.unmount());
    calls.length = 0;
    root = createRoot(dom.window.document.getElementById("root")!);
    act(() => root.render(renderActivity(false, false)));
    act(() => begin());
    assert.deepEqual(calls.map((call) => call.slice(0, 2)), [["event", "bookbinding_calculator_started"]]);
    act(() => root.render(renderActivity(true, false)));
    act(() => begin());
    act(() => root.render(renderActivity(false, false)));
    act(() => root.render(renderActivity(true, false)));
    assert.deepEqual(calls.map((call) => call.slice(0, 2)), [
      ["event", "bookbinding_calculator_started"],
      ["event", "bookbinding_calculation_completed"],
    ]);
  } finally {
    act(() => root.unmount());
    dom.window.close();
    if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
    else Reflect.deleteProperty(globalThis, "window");
    if (documentDescriptor) Object.defineProperty(globalThis, "document", documentDescriptor);
    else Reflect.deleteProperty(globalThis, "document");
    if (actEnvironmentDescriptor) Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", actEnvironmentDescriptor);
    else Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  }
});

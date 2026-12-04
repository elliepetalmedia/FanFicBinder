import { getCanonicalPageUrl } from "./publicUrls";

export type BookbindingCalculatorId = "hub" | "pages" | "signature" | "spine" | "cover";
const events = [
  "bookbinding_calculator_started",
  "bookbinding_calculation_completed",
  "bookbinding_summary_copied",
  "bookbinding_related_calculator_opened",
] as const;
export type BookbindingEvent = (typeof events)[number];

const routeByCalculator: Record<BookbindingCalculatorId, string> = {
  hub: "/tools/bookbinding-calculators",
  pages: "/tools/word-count-to-pages",
  signature: "/tools/bookbinding-signature-calculator",
  spine: "/tools/book-spine-calculator",
  cover: "/tools/book-cover-size-calculator",
};

/** Analytics accept only fixed event names and calculator IDs, never user values. */
export function trackBookbindingEvent(event: BookbindingEvent, calculatorId: BookbindingCalculatorId): void {
  if (!events.includes(event) || !Object.hasOwn(routeByCalculator, calculatorId)) return;
  try {
    const gtag = (window as Window & { gtag?: (...args: unknown[]) => void }).gtag;
    gtag?.("event", event, {
      send_to: "G-JSR0ENQPEY",
      calculator_id: calculatorId,
      page_location: getCanonicalPageUrl(routeByCalculator[calculatorId]),
      page_referrer: "",
    });
  } catch {
    // A blocked analytics script never affects calculator behavior.
  }
}

import { getCanonicalPageUrl } from "./publicUrls";
export type ReadingCalculatorEvent =
  | "reading_calculator_used"
  | "reading_stats_copied"
  | "reading_plan_created"
  | "calculator_to_converter";

/** No input values or calculated statistics are accepted by this API. */
export function trackReadingCalculatorEvent(event: ReadingCalculatorEvent): void {
  try {
    const gtag = (window as Window & { gtag?: (...args: unknown[]) => void }).gtag;
    gtag?.("event", event, {
      send_to: "G-JSR0ENQPEY",
      page_location: getCanonicalPageUrl("/tools/reading-calculator"),
      page_referrer: "",
    });
  } catch {
    // Analytics availability must never affect reading calculations or sharing.
  }
}

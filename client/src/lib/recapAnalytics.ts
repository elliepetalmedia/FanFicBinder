import { getCanonicalPageUrl } from "./publicUrls";
export type RecapEvent =
  | "fanfic_recap_started"
  | "fanfic_recap_generated"
  | "fanfic_recap_image_downloaded"
  | "fanfic_recap_text_copied"
  | "fanfic_recap_share_completed"
  | "fanfic_recap_to_calculator";

/** Fixed events only; personal recap data cannot be supplied to analytics. */
export function trackRecapEvent(event: RecapEvent): void {
  try {
    (window as Window & { gtag?: (...args: unknown[]) => void }).gtag?.("event", event, {
      send_to: "G-JSR0ENQPEY",
      page_location: getCanonicalPageUrl("/tools/fanfiction-wrapped"),
      page_referrer: "",
    });
  } catch {
    // An unavailable analytics service must not affect the recap studio.
  }
}

import { getCanonicalPageUrl } from "./publicUrls";

const stream = "G-JSR0ENQPEY";
const page = getCanonicalPageUrl("/");

type BinderAction = "binder_chapter_added" | "binder_epub_download_requested" | "binder_reader_html_download_requested";

export function trackBinderAction(action: BinderAction): void {
  if (typeof window === "undefined") return;
  try {
    const analytics = window as Window & {
      "ga-disable-G-JSR0ENQPEY"?: boolean;
      gtag?: (...args: unknown[]) => void;
    };
    if (analytics["ga-disable-G-JSR0ENQPEY"]) return;
    analytics.gtag?.("event", action, { send_to: stream, page_location: page, page_referrer: "" });
  } catch {
    // Tracking is optional.
  }
}

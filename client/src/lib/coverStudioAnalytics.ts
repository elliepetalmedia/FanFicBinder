import { getCanonicalPageUrl } from "./publicUrls";

type StudioEvent =
  | "cover_studio_started"
  | "cover_studio_design_generated"
  | "cover_studio_image_download_requested"
  | "cover_studio_epub_export_generated"
  | "cover_studio_epub_download_requested"
  | "cover_studio_export_failed";

export function trackCoverStudioEvent(event: StudioEvent) {
  try {
    (window as Window & { gtag?: (...args: unknown[]) => void }).gtag?.("event", event, {
      send_to: "G-JSR0ENQPEY",
      page_location: getCanonicalPageUrl("/tools/cover-studio"),
      page_referrer: "",
    });
  } catch {
    // The editor works independently of analytics.
  }
}

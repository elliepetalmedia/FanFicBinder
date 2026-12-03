import { getCanonicalPageUrl } from "./publicUrls";
export type EpubCoverEvent =
  | "epub_cover_changer_started"
  | "epub_cover_image_selected"
  | "epub_cover_export_generated"
  | "epub_cover_download_requested"
  | "epub_cover_export_failed";

/** Book selection, successful image decoding, verified export, download request, or failed export. */
export function trackEpubCoverEvent(event: EpubCoverEvent) {
  try {
    const gtag = (window as Window & { gtag?: (...args: unknown[]) => void }).gtag;
    gtag?.("event", event, {
      send_to: "G-JSR0ENQPEY",
      page_location: getCanonicalPageUrl("/tools/epub-cover-changer"),
      page_referrer: "",
    });
  } catch {
    // Analytics availability does not affect editing or exporting.
  }
}

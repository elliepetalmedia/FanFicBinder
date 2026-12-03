import { getCanonicalPageUrl } from "./publicUrls";
export type EpubMetadataEvent =
  | "epub_metadata_editor_started"
  | "epub_metadata_edit_applied"
  | "epub_metadata_export_generated"
  | "epub_metadata_export_download_requested"
  | "epub_metadata_export_failed";

/**
 * Events record a file selection, verified application of edits, verified file
 * generation, a download request, or an export failure. Book data stays local.
 */
export function trackEpubMetadataEvent(event: EpubMetadataEvent): void {
  try {
    const gtag = (window as Window & { gtag?: (...args: unknown[]) => void }).gtag;
    gtag?.("event", event, {
      send_to: "G-JSR0ENQPEY",
      page_location: getCanonicalPageUrl("/tools/epub-metadata-editor"),
      page_referrer: "",
    });
  } catch {
    // The editor also works when analytics is unavailable.
  }
}

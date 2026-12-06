import { createRoot, hydrateRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

const root = document.getElementById("root")!;

async function preloadCurrentRoute(pathname: string) {
  // Normalize so "/guides/" matches "/guides". Query strings never reach here.
  const path = pathname.replace(/\/+$/, "") || "/";
  switch (path) {
    case "/tools/epub-inspector":
      await import("@/pages/epub-inspector");
      break;
    case "/tools/epub-metadata-editor":
      await import("@/pages/epub-metadata-editor");
      break;
    case "/tools/epub-cover-changer":
      await import("@/pages/epub-cover-changer");
      break;
    case "/tools/cover-studio":
      await import("@/pages/cover-studio");
      break;
    case "/tools/fanfiction-recommendation-card":
      await import("@/pages/fanfiction-recommendation-card");
      break;
    case "/tools/fanfiction-wrapped":
      await import("@/pages/fanfiction-wrapped");
      break;
    case "/tools/reading-calculator":
      await import("@/pages/reading-calculator");
      break;
    case "/tools/bookbinding-calculators":
    case "/tools/word-count-to-pages":
    case "/tools/bookbinding-signature-calculator":
    case "/tools/book-spine-calculator":
    case "/tools/book-cover-size-calculator":
      await import("@/pages/bookbinding-calculators");
      break;
    case "/tools":
      await import("@/pages/tools");
      break;
    case "/about":
      await import("@/pages/about");
      break;
    case "/contact":
      await import("@/pages/contact");
      break;
    case "/privacy":
      await import("@/pages/privacy");
      break;
    case "/faq":
      await import("@/pages/faq");
      break;
    case "/guides":
      await import("@/pages/guides");
      break;
    case "/guides/web-fiction-to-epub":
      await import("@/pages/guides/web-fiction-to-epub");
      break;
    case "/guides/fanfiction-to-epub":
      await import("@/pages/guides/fanfiction-to-epub");
      break;
    case "/guides/web-serial-to-epub":
      await import("@/pages/guides/web-serial-to-epub");
      break;
    case "/guides/ao3-to-epub":
      await import("@/pages/guides/ao3-to-epub");
      break;
    case "/guides/royal-road-to-epub":
      await import("@/pages/guides/royal-road-to-epub");
      break;
    case "/guides/reader-mode-html":
      await import("@/pages/guides/reader-mode-html");
      break;
    case "/guides/read-fanfiction-offline":
      await import("@/pages/guides/read-fanfiction-offline");
      break;
    case "/guides/save-web-fiction-for-ereader":
      await import("@/pages/guides/save-web-fiction-for-ereader");
      break;
    case "/guides/send-epub-to-kindle":
      await import("@/pages/guides/send-epub-to-kindle");
      break;
    case "/guides/epub-to-ereader":
      await import("@/pages/guides/epub-to-ereader");
      break;
    case "/guides/when-url-fetching-fails":
      await import("@/pages/guides/when-url-fetching-fails");
      break;
    case "/guides/manual-entry-for-blocked-sites":
      await import("@/pages/guides/manual-entry-for-blocked-sites");
      break;
    case "/guides/readable-page-requirements":
      await import("@/pages/guides/readable-page-requirements");
      break;
  }
}

if (!root.hasChildNodes()) {
  createRoot(root).render(<App />);
} else {
  preloadCurrentRoute(window.location.pathname)
    .then(
      () => hydrateRoot(root, <App />),
      // A failed route import cannot hydrate its prerendered shell.
      () => createRoot(root).render(<App />),
    );
}

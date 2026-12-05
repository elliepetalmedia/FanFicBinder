import { tools } from "./tools";
import { getCanonicalPageUrl, SITE_URL } from "./publicUrls";

export { SITE_URL } from "./publicUrls";
export const DEFAULT_OG_IMAGE = `${SITE_URL}/opengraph.jpg`;
export const SUPPORT_EMAIL = "legal@fanficbinder.com";

type JsonLd = Record<string, unknown>;

export interface SeoRoute {
  id: string;
  path: string;
  navLabel: string;
  breadcrumbLabel: string;
  title: string;
  description: string;
  llmSummary: string;
  /** Guide ids shown in Related guides, complementing body links, never the current page. */
  relatedGuideIds?: string[];
  changefreq: "weekly" | "monthly" | "yearly";
  lastModified: string;
  priority: string;
  ogType: "website" | "article";
  twitterCard: "summary" | "summary_large_image";
  jsonLd?: JsonLd | JsonLd[];
}

const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${SITE_URL}/#organization`,
  name: "Ellie Petal Media",
  url: getCanonicalPageUrl("/"),
  email: SUPPORT_EMAIL,
};

const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${SITE_URL}/#website`,
  name: "FanFicBinder",
  url: getCanonicalPageUrl("/"),
  description: "Convert web fiction, fanfiction, and readable articles into EPUB or Reader Mode HTML files for offline reading.",
  publisher: {
    "@id": `${SITE_URL}/#organization`,
  },
  potentialAction: {
    "@type": "SearchAction",
    name: "Search guides",
    target: `${getCanonicalPageUrl("/guides")}?q={search_term_string}`,
    "query-input": "required name=search_term_string",
  },
};

const webApplicationJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "FanFicBinder",
  applicationCategory: "UtilitiesApplication",
  operatingSystem: "Web",
  url: getCanonicalPageUrl("/"),
  description: "A privacy-minded browser tool for converting web fiction, fanfiction, and articles into EPUB or Reader Mode HTML files.",
  browserRequirements: "Requires a modern browser with JavaScript enabled.",
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
  publisher: {
    "@id": `${SITE_URL}/#organization`,
  },
  featureList: [
    "Fetch readable web fiction chapters by URL",
    "Manual chapter entry for blocked or unsupported sites",
    "EPUB export for offline reading and e-readers",
    "Reader Mode HTML export for text-to-speech workflows",
    "Sequence fetching for chapter-by-chapter navigation",
  ],
};

function articleJsonLd(path: string, headline: string, description: string): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline,
    description,
    mainEntityOfPage: getCanonicalPageUrl(path),
    author: {
      "@id": `${SITE_URL}/#organization`,
    },
    publisher: {
      "@id": `${SITE_URL}/#organization`,
    },
  };
}

function howToJsonLd(
  path: string,
  name: string,
  description: string,
  steps: string[],
): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "HowTo",
    name,
    description,
    mainEntityOfPage: getCanonicalPageUrl(path),
    step: steps.map((text, index) => ({
      "@type": "HowToStep",
      position: index + 1,
      text,
    })),
  };
}

const faqItems = [
  {
    question: "How does FanFicBinder work?",
    answer: "FanFicBinder creates EPUB files and Reader Mode HTML from web fiction, fanfiction, and articles. You can fetch readable pages or paste chapters manually, then export an offline file for an e-reader or text-to-speech app.",
  },
  {
    question: "How do I fetch chapters?",
    answer: "Paste a full HTTP or HTTPS URL into the URL Fetcher, choose single chapter or sequence fetching, and review the binder queue as chapters are added.",
  },
  {
    question: "What is Reader Mode?",
    answer: "Reader Mode generates a clean single-file HTML version of your binder for text-to-speech tools such as Edge Read Aloud, Safari Listen to Page, Speechify, and Voice Dream Reader.",
  },
  {
    question: "What if URL fetching fails?",
    answer: "Some sites block automated fetching. If a URL cannot be read, copy the chapter text from your browser and add it with Manual Entry.",
  },
  {
    question: "Can I change the font or layout?",
    answer: "Yes. Choose a generic serif or sans-serif font, line spacing, and optional drop caps for the opening paragraph of each chapter. The OpenDyslexic option requests that font if your reader has it installed; FanFicBinder does not embed it. Reading apps can override these EPUB styles.",
  },
  {
    question: "How do I move the EPUB to an e-reader?",
    answer: "Download the EPUB, then transfer it through the method your device supports, such as Send to Kindle, USB transfer, Apple Books, Files, AirDrop, or a reading app import flow.",
  },
  {
    question: "Is my content private?",
    answer: "EPUB and Reader Mode HTML are generated in your browser. FanFicBinder has no server-side binder account or content database, but drafts are autosaved in IndexedDB in this browser until you use Clear All in the binder or clear this site's stored data in your browser's site-data settings. URL requests you start use the first-party proxy, and the site uses Google Analytics as described in the Privacy Policy.",
  },
];

export const seoRoutes = {
  home: {
    id: "home",
    path: "/",
    navLabel: "Home",
    breadcrumbLabel: "Home",
    title: "FanFicBinder - Web Fiction, Fanfiction, and Article to EPUB Converter",
    description: "Convert web fiction, fanfiction, and readable articles into EPUB or Reader Mode HTML for offline reading, e-readers, and text-to-speech.",
    llmSummary: "Homepage and primary tool for turning readable web pages or pasted chapters into EPUB or Reader Mode HTML files.",
    changefreq: "weekly",
    lastModified: "2026-11-02",
    priority: "1.0",
    ogType: "website",
    twitterCard: "summary_large_image",
    jsonLd: [websiteJsonLd, webApplicationJsonLd],
  },
  tools: {
    id: "tools",
    path: "/tools",
    navLabel: "Tools",
    breadcrumbLabel: "Tools",
    title: "Free Fanfiction and Ebook Tools - FanFicBinder",
    description: "Browse free fanfiction, bookbinding, and ebook tools. Plan printed pages, signatures, book spines, and covers; edit EPUBs, inspect ebooks, estimate reading time, make reading cards, or convert chapters.",
    llmSummary: "Directory of free FanFicBinder tools, including bookbinding page, signature, spine, and cover calculators; the browser-local Cover Studio; EPUB cover changer, metadata editor and inspector; Fanfiction Reading Calculator; reading-card makers; and EPUB and Reader Mode converter.",
    changefreq: "weekly",
    lastModified: "2026-12-03",
    priority: "0.9",
    ogType: "website",
    twitterCard: "summary_large_image",
  },
  readingCalculator: {
    id: "readingCalculator",
    path: "/tools/reading-calculator",
    navLabel: "Fanfiction Reading Calculator",
    breadcrumbLabel: "Reading Calculator",
    title: "Fanfiction Reading Time Calculator | FanFicBinder",
    description: "Calculate fanfic reading time, reading progress, daily deadlines, and listening time for one story or a series. Includes a rough page comparison. Free and browser-local.",
    llmSummary: "Browser-local fanfiction reading calculator with remaining reading time, deadline plans, listening estimates, combined series totals, and a reference table at 250 WPM. Its rough printed-page comparison assumes 250–300 words per page; it is not a print-layout estimate. Reference novels assume 80,000 words.",
    changefreq: "monthly",
    lastModified: "2026-11-29",
    priority: "0.9",
    ogType: "website",
    twitterCard: "summary_large_image",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "Fanfiction Reading Calculator",
      url: getCanonicalPageUrl("/tools/reading-calculator"),
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any browser",
      isAccessibleForFree: true,
      description: "Estimate reading time, printed pages, progress, daily reading targets, and listening duration from word counts entered locally in your browser.",
    },
  },
  bookbindingCalculators: {
    id: "bookbindingCalculators",
    path: "/tools/bookbinding-calculators",
    navLabel: "Bookbinding Calculators",
    breadcrumbLabel: "Bookbinding Calculators",
    title: "Bookbinding Calculators for Print Planning | FanFicBinder",
    description: "Plan a printed book with free calculators for estimated page count, book signatures, spine width, and full cover size.",
    llmSummary: "A suite of browser-local calculators for planning a printed book: estimate pages from a word count, calculate signature counts, estimate spine width, and determine full cover dimensions.",
    changefreq: "monthly",
    lastModified: "2026-12-03",
    priority: "0.86",
    ogType: "website",
    twitterCard: "summary_large_image",
  },
  wordCountToPages: {
    id: "wordCountToPages",
    path: "/tools/word-count-to-pages",
    navLabel: "Word Count to Pages Calculator",
    breadcrumbLabel: "Word Count to Pages",
    title: "Word Count to Printed Pages Calculator | FanFicBinder",
    description: "Estimate a printed book’s page count from its word count and layout assumptions with a free, browser-local calculator.",
    llmSummary: "Browser-local word count to printed pages calculator for estimating a manuscript’s page count from the selected book layout assumptions.",
    changefreq: "monthly",
    lastModified: "2026-12-03",
    priority: "0.84",
    ogType: "website",
    twitterCard: "summary_large_image",
  },
  bookbindingSignatureCalculator: {
    id: "bookbindingSignatureCalculator",
    path: "/tools/bookbinding-signature-calculator",
    navLabel: "Bookbinding Signature Calculator",
    breadcrumbLabel: "Signature Calculator",
    title: "Bookbinding Signature Calculator | FanFicBinder",
    description: "Estimate the number of pages and signatures needed for a bound book using a free, browser-local calculator.",
    llmSummary: "Browser-local bookbinding signature calculator to estimate signature and page counts for a bound book from a planned page count and signature size.",
    changefreq: "monthly",
    lastModified: "2026-12-03",
    priority: "0.82",
    ogType: "website",
    twitterCard: "summary_large_image",
  },
  bookSpineCalculator: {
    id: "bookSpineCalculator",
    path: "/tools/book-spine-calculator",
    navLabel: "Book Spine Width Calculator",
    breadcrumbLabel: "Spine Width Calculator",
    title: "Book Spine Width Calculator | FanFicBinder",
    description: "Estimate a book’s spine width from its page count and paper details with a free, browser-local calculator.",
    llmSummary: "Browser-local book spine calculator for estimating spine width from a book’s page count and paper stock assumptions.",
    changefreq: "monthly",
    lastModified: "2026-12-03",
    priority: "0.82",
    ogType: "website",
    twitterCard: "summary_large_image",
  },
  bookCoverSizeCalculator: {
    id: "bookCoverSizeCalculator",
    path: "/tools/book-cover-size-calculator",
    navLabel: "Book Cover Size Calculator",
    breadcrumbLabel: "Cover Size Calculator",
    title: "Book Cover Size Calculator | FanFicBinder",
    description: "Calculate the dimensions of a flat softcover wrap from finished trim, spine width, and outer bleed. See fold positions and an optional safe area.",
    llmSummary: "Browser-local softcover calculator for trim, artwork including bleed, fold positions, and optional cover-face safe areas.",
    changefreq: "monthly",
    lastModified: "2026-12-03",
    priority: "0.82",
    ogType: "website",
    twitterCard: "summary_large_image",
  },
  fanfictionWrapped: {
    id: "fanfictionWrapped",
    path: "/tools/fanfiction-wrapped",
    navLabel: "Fanfiction Wrapped & Reading Recap",
    breadcrumbLabel: "Fanfiction Wrapped",
    title: "Fanfiction Wrapped & Reading Recap Generator | FanFicBinder",
    description: "Create your fanfic reading recap from statistics you enter. Choose four original themes and download square or vertical PNG cards privately in your browser.",
    llmSummary: "Local fanfiction reading statistics card generator with annual, monthly, custom-period, and all-time recaps. Manual entry only; no AO3 history access. Four original themes, PNG exports, and selected-statistic text sharing.",
    changefreq: "monthly",
    lastModified: "2026-11-30",
    priority: "0.9",
    ogType: "website",
    twitterCard: "summary_large_image",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "Fanfiction Wrapped & Reading Recap",
      url: getCanonicalPageUrl("/tools/fanfiction-wrapped"),
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any browser with Canvas support",
      isAccessibleForFree: true,
      description: "Generate personalized fanfiction reading recap cards from manually entered statistics, locally in the browser.",
    },
  },
  recommendationCard: {
    id: "recommendationCard",
    path: "/tools/fanfiction-recommendation-card",
    navLabel: "Fanfiction Recommendation Card Generator",
    breadcrumbLabel: "Recommendation Card",
    title: "Fanfiction Recommendation Card Generator | FanFicBinder",
    description: "Make a fanfic recommendation card with five original templates. Download a square, portrait, or story PNG, or copy a plain-text or Markdown rec.",
    llmSummary: "Browser-local fanfiction and web fiction recommendation card maker with manually entered story details, five templates, three PNG sizes, and plain-text and Markdown sharing. Does not retrieve story metadata.",
    changefreq: "monthly",
    lastModified: "2026-12-01",
    priority: "0.9",
    ogType: "website",
    twitterCard: "summary_large_image",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "Fanfiction Recommendation Card Generator",
      url: getCanonicalPageUrl("/tools/fanfiction-recommendation-card"),
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any browser with Canvas support",
      isAccessibleForFree: true,
      description: "Create PNG recommendation cards and formatted text from manually entered fanfiction and web fiction details.",
    },
  },
  epubInspector: {
    id: "epubInspector",
    path: "/tools/epub-inspector",
    navLabel: "EPUB Inspector & Word Count Calculator",
    breadcrumbLabel: "EPUB Inspector",
    title: "EPUB Inspector & Word Count Calculator | FanFicBinder",
    description: "Count words in an EPUB, estimate reading time, and view book metadata and cover details. Inspect EPUB 2 and 3 files privately in your browser.",
    llmSummary: "Browser-local EPUB inspector for supported EPUB 2 and EPUB 3 files. Shows embedded book metadata, supported covers, reading-order word estimates, and reading length. No upload or DRM removal.",
    changefreq: "monthly",
    lastModified: "2026-12-01",
    priority: "0.9",
    ogType: "website",
    twitterCard: "summary_large_image",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "EPUB Inspector & Word Count Calculator",
      url: getCanonicalPageUrl("/tools/epub-inspector"),
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Modern web browser",
      isAccessibleForFree: true,
      description: "Inspect supported EPUB 2 and EPUB 3 files, their metadata, and estimated reading length on your device.",
    },
  },
  epubMetadataEditor: {
    id: "epubMetadataEditor",
    path: "/tools/epub-metadata-editor",
    navLabel: "EPUB Metadata Editor",
    breadcrumbLabel: "EPUB Metadata Editor",
    title: "EPUB Metadata Editor - Edit EPUB Metadata Online | FanFicBinder",
    description: "Edit supported EPUB metadata in your browser, including title, author, language, and series. Download a new copy and keep the original intact.",
    llmSummary: "Browser-local editor for supported EPUB 2 and EPUB 3 book metadata. Review metadata changes and download a new EPUB copy. Book content stays on the user's device, and the selected original file remains unchanged.",
    changefreq: "monthly",
    lastModified: "2026-12-02",
    priority: "0.9",
    ogType: "website",
    twitterCard: "summary_large_image",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "EPUB Metadata Editor",
      url: getCanonicalPageUrl("/tools/epub-metadata-editor"),
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Modern web browser",
      isAccessibleForFree: true,
      description: "Edit supported EPUB book metadata locally in a browser and export an updated copy.",
    },
  },
  epubCoverChanger: {
    id: "epubCoverChanger",
    path: "/tools/epub-cover-changer",
    navLabel: "EPUB Cover Changer",
    breadcrumbLabel: "EPUB Cover Changer",
    title: "EPUB Cover Changer - Replace an EPUB Cover Online | FanFicBinder",
    description: "Replace or add an embedded cover in supported EPUB 2 and EPUB 3 files. Adjust a local JPEG or PNG, preview the result, and download a new EPUB copy.",
    llmSummary: "Browser-local EPUB cover changer for supported EPUB 2 and EPUB 3 files. Select a JPEG or PNG cover, adjust fit and crop, review whether the interior cover page will change, and download a new EPUB copy. The original files stay on the device.",
    changefreq: "monthly",
    lastModified: "2026-12-02",
    priority: "0.9",
    ogType: "website",
    twitterCard: "summary_large_image",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "EPUB Cover Changer",
      url: getCanonicalPageUrl("/tools/epub-cover-changer"),
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Modern web browser",
      isAccessibleForFree: true,
      description: "Replace or add an embedded EPUB cover locally, preview the result, and export a new copy.",
    },
  },
  coverStudio: {
    id: "coverStudio",
    path: "/tools/cover-studio",
    navLabel: "Fanfiction & Ebook Cover Studio",
    breadcrumbLabel: "Cover Studio",
    title: "Free Fanfiction & Ebook Cover Studio | FanFicBinder",
    description: "Design an original fanfiction or ebook cover with customizable browser-based templates. Export a clean PNG or JPEG, or embed it into a supported EPUB locally.",
    llmSummary: "Free browser-local cover designer for fanfiction and ebooks. Choose from original customizable templates, enter book details, download PNG or JPEG artwork, and optionally embed it in a supported EPUB. No account, artwork upload, or external image service is required.",
    changefreq: "monthly",
    lastModified: "2026-12-03",
    priority: "0.9",
    ogType: "website",
    twitterCard: "summary_large_image",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "Fanfiction & Ebook Cover Studio",
      url: getCanonicalPageUrl("/tools/cover-studio"),
      applicationCategory: "DesignApplication",
      operatingSystem: "Modern web browser",
      isAccessibleForFree: true,
      description: "Create original customizable fanfiction and ebook covers locally in a browser, then export PNG or JPEG artwork or embed it into a supported EPUB.",
    },
  },
  guidesHub: {
    id: "guidesHub",
    path: "/guides",
    navLabel: "Guides",
    breadcrumbLabel: "Guides",
    title: "EPUB, Reader Mode, and Offline Reading Guides | FanFicBinder",
    description: "Find guides for converting fanfiction and web serials to EPUB, using Reader Mode HTML, transferring books to e-readers, and fixing blocked fetches.",
    llmSummary: "Guide hub covering conversion workflows, device transfer steps, and troubleshooting for blocked or unsupported source pages.",
    changefreq: "weekly",
    lastModified: "2026-05-22",
    priority: "0.95",
    ogType: "website",
    twitterCard: "summary_large_image",
  },
  about: {
    id: "about",
    path: "/about",
    navLabel: "About",
    breadcrumbLabel: "About",
    title: "About FanFicBinder - Offline Reading Tool",
    description: "Learn about FanFicBinder, a privacy-minded web fiction to EPUB and Reader Mode HTML utility from Ellie Petal Media.",
    llmSummary: "Background page describing what FanFicBinder is for, who publishes it, and how the browser-based workflow handles user content.",
    changefreq: "monthly",
    lastModified: "2026-05-22",
    priority: "0.8",
    ogType: "article",
    twitterCard: "summary_large_image",
  },
  faq: {
    id: "faq",
    path: "/faq",
    navLabel: "FAQ",
    breadcrumbLabel: "FAQ",
    title: "FanFicBinder FAQ - EPUB, Reader Mode and URL Fetching",
    description: "Answers about converting web fiction to EPUB, using Reader Mode HTML, manual entry, privacy, and e-reader workflows.",
    llmSummary: "FAQ page answering common questions about conversion and privacy. FanFicBinder has no server-side binder account or content database, but drafts are autosaved in IndexedDB in this browser until Clear All is used or this site's data is cleared in browser site-data settings. Requested URLs use the first-party proxy, and the site uses Google Analytics.",
    changefreq: "monthly",
    lastModified: "2026-12-05",
    priority: "0.85",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faqItems.map((item) => ({
        "@type": "Question",
        name: item.question,
        acceptedAnswer: {
          "@type": "Answer",
          text: item.answer,
        },
      })),
    },
  },
  contact: {
    id: "contact",
    path: "/contact",
    navLabel: "Contact",
    breadcrumbLabel: "Contact",
    title: "Contact FanFicBinder",
    description: "Contact Ellie Petal Media about FanFicBinder, including business, privacy, and legal inquiries. Find the FAQ for help with common workflows.",
    llmSummary: "Publisher contact information for business, legal, and site feedback inquiries.",
    changefreq: "yearly",
    lastModified: "2026-05-22",
    priority: "0.5",
    ogType: "article",
    twitterCard: "summary_large_image",
  },
  privacy: {
    id: "privacy",
    path: "/privacy",
    navLabel: "Privacy",
    breadcrumbLabel: "Privacy",
    title: "Privacy Policy - FanFicBinder",
    description: "Read how FanFicBinder handles URL fetching, local storage, file generation, Google Analytics, optional Ko-fi donations, and cookies.",
    llmSummary: "Privacy page describing browser-local binder drafts saved in IndexedDB until Clear All is used or this site's data is cleared in browser site-data settings, local file generation, URL fetching through the first-party proxy, Google Analytics, and optional Ko-fi donations. FanFicBinder has no server-side binder account or content database.",
    changefreq: "yearly",
    lastModified: "2026-12-05",
    priority: "0.5",
    ogType: "article",
    twitterCard: "summary_large_image",
  },
  webFictionToEpub: {
    id: "webFictionToEpub",
    path: "/guides/web-fiction-to-epub",
    navLabel: "Web Fiction to EPUB",
    breadcrumbLabel: "Web Fiction to EPUB",
    title: "How to Turn Web Fiction into EPUB Files - FanFicBinder",
    description: "Learn how to convert web fiction, fanfiction, and readable articles into EPUB files for offline reading and e-readers.",
    llmSummary: "Step-by-step guide for building an EPUB from readable web fiction pages or manually pasted chapters.",
    relatedGuideIds: ["fanfictionToEpub", "webSerialToEpub", "readerModeHtml", "readFanfictionOffline", "saveWebFictionForEreader"],
    changefreq: "monthly",
    lastModified: "2026-05-22",
    priority: "0.8",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/web-fiction-to-epub",
        "How to Turn Web Fiction into EPUB Files",
        "A practical workflow for saving long stories, fanfiction, and readable articles as clean EPUB files.",
      ),
      howToJsonLd(
        "/guides/web-fiction-to-epub",
        "Turn web fiction into an EPUB",
        "Build a clean EPUB from readable web fiction or manually pasted chapters.",
        [
          "Open the chapter or article in your browser and confirm the text is readable.",
          "Fetch the URL in FanFicBinder or paste the text with Manual Entry.",
          "Add chapters in reading order and set book metadata.",
          "Choose EPUB and download the finished file.",
        ],
      ),
    ],
  },
  fanfictionToEpub: {
    id: "fanfictionToEpub",
    path: "/guides/fanfiction-to-epub",
    navLabel: "Fanfiction to EPUB",
    breadcrumbLabel: "Fanfiction to EPUB",
    title: "How to Convert Fanfiction to EPUB - FanFicBinder",
    description: "Convert fanfiction into EPUB files for Kindle, Kobo, Apple Books, and offline reading, with manual-entry fallback when a site blocks fetching.",
    llmSummary: "Answer page for fanfiction to EPUB workflows, including URL fetching, manual entry fallback, and device transfer.",
    relatedGuideIds: ["ao3ToEpub", "webSerialToEpub", "readFanfictionOffline", "sendEpubToKindle", "readerModeHtml"],
    changefreq: "monthly",
    lastModified: "2026-05-22",
    priority: "0.82",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/fanfiction-to-epub",
        "How to Convert Fanfiction to EPUB",
        "A practical guide for turning fanfiction chapters into EPUB files for offline reading and e-readers.",
      ),
      howToJsonLd(
        "/guides/fanfiction-to-epub",
        "Convert fanfiction to EPUB",
        "Use FanFicBinder to create an EPUB from readable fanfiction pages or manually copied chapters.",
        [
          "Open a readable fanfiction chapter in your browser.",
          "Fetch the URL in FanFicBinder or paste the text manually.",
          "Repeat for each chapter in order.",
          "Choose EPUB and download the file for your reading app or device.",
        ],
      ),
    ],
  },
  webSerialToEpub: {
    id: "webSerialToEpub",
    path: "/guides/web-serial-to-epub",
    navLabel: "Web Serial to EPUB",
    breadcrumbLabel: "Web Serial to EPUB",
    title: "How to Convert a Web Serial to EPUB - FanFicBinder",
    description: "Convert a web serial to EPUB in chapter order. Use sequence fetching when next-chapter links work and switch to Manual Entry when they break.",
    llmSummary: "Guide focused on chapter-by-chapter web serial workflows, sequence fetching, and predictable EPUB assembly.",
    relatedGuideIds: ["webFictionToEpub", "fanfictionToEpub", "readFanfictionOffline", "saveWebFictionForEreader", "readerModeHtml"],
    changefreq: "monthly",
    lastModified: "2026-11-02",
    priority: "0.8",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/web-serial-to-epub",
        "How to Convert a Web Serial to EPUB",
        "Save long-running web serial chapters into one EPUB without relying on a source-specific integration.",
      ),
      howToJsonLd(
        "/guides/web-serial-to-epub",
        "Convert a web serial to EPUB",
        "Collect web serial chapters in reading order and export them as an EPUB.",
        [
          "Start from a readable chapter page.",
          "Use URL Fetcher and enable sequence fetching if the site exposes next-chapter links.",
          "Stop and switch to manual entry if the next page fails or the site rate-limits.",
          "Export the finished binder as EPUB.",
        ],
      ),
    ],
  },
  ao3ToEpub: {
    id: "ao3ToEpub",
    path: "/guides/ao3-to-epub",
    navLabel: "AO3 to EPUB",
    breadcrumbLabel: "AO3 to EPUB",
    title: "How to Export AO3 to EPUB - FanFicBinder",
    description: "Import a public AO3 work, verify its previewed chapter list, then export a custom EPUB for offline reading.",
    llmSummary: "AO3-specific guidance for public-work discovery with a verified chapter preview and EPUB export. If the chapter list cannot be verified, fetch one chapter or use Manual Entry.",
    relatedGuideIds: ["webFictionToEpub", "fanfictionToEpub", "webSerialToEpub", "royalRoadToEpub", "readerModeHtml", "fetchBlocked"],
    changefreq: "monthly",
    lastModified: "2026-12-05",
    priority: "0.78",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/ao3-to-epub",
        "AO3 to EPUB Workflow",
        "Import a public AO3 work with chapter preview and export it as EPUB for offline reading.",
      ),
      howToJsonLd(
        "/guides/ao3-to-epub",
        "Create an EPUB from an AO3 work",
        "Import a public AO3 work into FanFicBinder and export it as EPUB.",
        [
          "Open a public AO3 work or chapter page in your browser.",
          "Paste the work or chapter URL into FanFicBinder.",
          "Preview the detected title, author, and chapter list, then import all chapters in order.",
          "Export the binder as EPUB when the chapter list is complete.",
        ],
      ),
    ],
  },
  royalRoadToEpub: {
    id: "royalRoadToEpub",
    path: "/guides/royal-road-to-epub",
    navLabel: "Royal Road to EPUB",
    breadcrumbLabel: "Royal Road to EPUB",
    title: "Royal Road to EPUB Workflow - FanFicBinder",
    description: "Create an EPUB from Royal Road chapters with FanFicBinder's Manual Entry workflow.",
    llmSummary: "Use Manual Entry to add Royal Road chapters in order and export an EPUB.",
    relatedGuideIds: ["ao3ToEpub", "webSerialToEpub", "fanfictionToEpub", "sendEpubToKindle", "fetchBlocked", "manualEntry"],
    changefreq: "monthly",
    lastModified: "2026-12-05",
    priority: "0.78",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/royal-road-to-epub",
        "Royal Road to EPUB Workflow",
        "Add Royal Road chapters through Manual Entry and export them into a single EPUB.",
      ),
      howToJsonLd(
        "/guides/royal-road-to-epub",
        "Create an EPUB from Royal Road pages",
        "Add Royal Road chapters manually in reading order and export them as a single EPUB.",
        [
          "Open a readable Royal Road chapter in your browser.",
          "Open Manual Entry in FanFicBinder and paste the chapter text.",
          "Save the chapter and repeat for the remaining chapters in reading order.",
          "Export the binder as EPUB and transfer it to your reading app or device.",
        ],
      ),
    ],
  },
  readerModeHtml: {
    id: "readerModeHtml",
    path: "/guides/reader-mode-html",
    navLabel: "Reader Mode HTML",
    breadcrumbLabel: "Reader Mode HTML",
    title: "Reader Mode HTML for Text-to-Speech - FanFicBinder",
    description: "Use Reader Mode HTML for browser read-aloud tools, screen readers, speech apps, and offline listening workflows.",
    llmSummary: "Guide to the offline Reader Mode HTML export for browser read-aloud tools and speech apps. The file keeps supported hidden text hidden, preserves safe same-chapter footnote links when targets are included, and does not automatically load remote images.",
    relatedGuideIds: ["webFictionToEpub", "fanfictionToEpub", "epubToEreader", "sendEpubToKindle", "saveWebFictionForEreader"],
    changefreq: "monthly",
    lastModified: "2026-12-05",
    priority: "0.8",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/reader-mode-html",
        "Reader Mode HTML for Text-to-Speech",
        "A guide to exporting clean HTML for read-aloud tools, speech apps, and offline listening.",
      ),
      howToJsonLd(
        "/guides/reader-mode-html",
        "Create Reader Mode HTML for text-to-speech",
        "Export a clean HTML file from your binder for browser read-aloud tools and speech apps.",
        [
          "Add chapters with URL Fetcher or Manual Entry.",
          "Choose Reader Mode as the output format.",
          "Download the HTML file.",
          "Open the file in a browser or import it into a speech app.",
        ],
      ),
    ],
  },
  readFanfictionOffline: {
    id: "readFanfictionOffline",
    path: "/guides/read-fanfiction-offline",
    navLabel: "Read Fanfiction Offline",
    breadcrumbLabel: "Read Fanfiction Offline",
    title: "How to Read Fanfiction Offline - FanFicBinder",
    description: "Read fanfiction offline on Kindle, Kobo, Apple Books, or a phone. Use EPUB for reading or Reader Mode HTML with compatible read-aloud tools.",
    llmSummary: "Answer page for offline fanfiction reading, covering EPUB and Reader Mode export choices.",
    relatedGuideIds: ["webFictionToEpub", "webSerialToEpub", "ao3ToEpub", "royalRoadToEpub", "saveWebFictionForEreader"],
    changefreq: "monthly",
    lastModified: "2026-11-02",
    priority: "0.76",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/read-fanfiction-offline",
        "How to Read Fanfiction Offline",
        "Save fanfiction into portable files so you can read or listen without staying inside a browser tab.",
      ),
      howToJsonLd(
        "/guides/read-fanfiction-offline",
        "Read fanfiction offline",
        "Create an offline file from fanfiction chapters and open it in your preferred reading app or device.",
        [
          "Add the chapters you want to keep in order.",
          "Choose EPUB for e-readers or Reader Mode HTML for browser read-aloud tools.",
          "Download the file.",
          "Transfer the file to the device or app you use for reading or listening.",
        ],
      ),
    ],
  },
  saveWebFictionForEreader: {
    id: "saveWebFictionForEreader",
    path: "/guides/save-web-fiction-for-ereader",
    navLabel: "Save Web Fiction for E-reader",
    breadcrumbLabel: "Save Web Fiction for E-reader",
    title: "Best Way to Save Web Fiction for an E-reader - FanFicBinder",
    description: "Save web fiction for Kindle, Kobo, Apple Books, or another e-reader by building a clean EPUB with readable chapter text and predictable metadata.",
    llmSummary: "Guide focused on choosing EPUB settings and transfer workflows that work well on dedicated e-readers.",
    relatedGuideIds: ["webFictionToEpub", "fanfictionToEpub", "webSerialToEpub", "readFanfictionOffline", "readerModeHtml"],
    changefreq: "monthly",
    lastModified: "2026-05-22",
    priority: "0.76",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/save-web-fiction-for-ereader",
        "Best Way to Save Web Fiction for an E-reader",
        "Build an EPUB that works well on dedicated e-readers instead of relying on open browser tabs.",
      ),
      howToJsonLd(
        "/guides/save-web-fiction-for-ereader",
        "Save web fiction for an e-reader",
        "Create an EPUB from readable web fiction chapters and transfer it to your reading device.",
        [
          "Collect readable chapters in FanFicBinder.",
          "Set a clear title, author, and optional cover image.",
          "Download the EPUB.",
          "Transfer the EPUB to your e-reader using the method your device supports.",
        ],
      ),
    ],
  },
  sendEpubToKindle: {
    id: "sendEpubToKindle",
    path: "/guides/send-epub-to-kindle",
    navLabel: "Send EPUB to Kindle",
    breadcrumbLabel: "Send EPUB to Kindle",
    title: "How to Send an EPUB to Kindle - FanFicBinder",
    description: "Send an EPUB to Kindle using Amazon's web uploader, Kindle app, or approved email. Learn what to check if the book is missing from your library.",
    llmSummary: "Kindle transfer guide focused on Send to Kindle delivery after EPUB export.",
    relatedGuideIds: ["webFictionToEpub", "webSerialToEpub", "readerModeHtml", "saveWebFictionForEreader", "fetchBlocked"],
    changefreq: "monthly",
    lastModified: "2026-11-02",
    priority: "0.75",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/send-epub-to-kindle",
        "How to Send an EPUB to Kindle",
        "Use Amazon's approved Send to Kindle flow after exporting an EPUB from FanFicBinder.",
      ),
      howToJsonLd(
        "/guides/send-epub-to-kindle",
        "Send an EPUB to Kindle",
        "Export an EPUB and deliver it with Amazon's Send to Kindle workflow.",
        [
          "Download the EPUB from FanFicBinder.",
          "Open Amazon's Send to Kindle app, web uploader, or approved email workflow.",
          "Upload the EPUB and wait for Amazon to convert it.",
          "Open the delivered book from your Kindle library.",
        ],
      ),
    ],
  },
  epubToEreader: {
    id: "epubToEreader",
    path: "/guides/epub-to-ereader",
    navLabel: "EPUB to E-reader",
    breadcrumbLabel: "EPUB to E-reader",
    title: "How to Move an EPUB to an E-reader - FanFicBinder",
    description: "Transfer an EPUB to Kindle, Kobo, Apple Books, Nook, or another reading app. Find device-specific steps and help if your EPUB does not open.",
    llmSummary: "Device-transfer guide covering Kindle, Kobo, Apple Books, and other EPUB reading workflows.",
    relatedGuideIds: ["webFictionToEpub", "fanfictionToEpub", "readFanfictionOffline", "saveWebFictionForEreader", "ao3ToEpub"],
    changefreq: "monthly",
    lastModified: "2026-05-22",
    priority: "0.78",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/epub-to-ereader",
        "How to Move an EPUB to an E-reader",
        "Transfer exported EPUB files to Kindle, Kobo, Apple Books, Nook, and other reading apps.",
      ),
      howToJsonLd(
        "/guides/epub-to-ereader",
        "Move an EPUB to an e-reader",
        "Transfer a downloaded EPUB file to the reading device or app you use.",
        [
          "Download the EPUB from FanFicBinder.",
          "Choose the transfer method for your device, such as Send to Kindle, USB, Files, or AirDrop.",
          "Open the file in your e-reader library or reading app.",
          "Regenerate with simpler formatting if your reader has display issues.",
        ],
      ),
    ],
  },
  fetchBlocked: {
    id: "fetchBlocked",
    path: "/guides/when-url-fetching-fails",
    navLabel: "When URL Fetching Fails",
    breadcrumbLabel: "When URL Fetching Fails",
    title: "What to Do When URL Fetching Fails - FanFicBinder",
    description: "Troubleshoot blocked or failed chapter fetching by checking readability, switching to manual entry, and avoiding unsupported or rate-limited pages.",
    llmSummary: "Troubleshooting page for blocked fetches, unsupported source pages, rate limits, and manual fallback guidance.",
    relatedGuideIds: ["readablePageRequirements", "webSerialToEpub", "ao3ToEpub", "fanfictionToEpub", "royalRoadToEpub"],
    changefreq: "monthly",
    lastModified: "2026-05-22",
    priority: "0.77",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/when-url-fetching-fails",
        "What to Do When URL Fetching Fails",
        "Troubleshoot failed URL fetching and switch to predictable fallbacks when a source blocks automation.",
      ),
      howToJsonLd(
        "/guides/when-url-fetching-fails",
        "Recover when URL fetching fails",
        "Check the source page, then switch to the least fragile fallback if the fetch does not work.",
        [
          "Confirm the page is a readable public HTML page.",
          "Retry from a single chapter instead of a long sequence.",
          "Stop if the source rate-limits or blocks automated fetching.",
          "Use Manual Entry for the blocked chapter text.",
        ],
      ),
    ],
  },
  manualEntry: {
    id: "manualEntry",
    path: "/guides/manual-entry-for-blocked-sites",
    navLabel: "Manual Entry Workflow",
    breadcrumbLabel: "Manual Entry Workflow",
    title: "Manual Entry Workflow for Blocked Sites - FanFicBinder",
    description: "Use Manual Entry when a source website blocks automated fetching or when a chapter page does not expose clean readable HTML.",
    llmSummary: "Fallback workflow for blocked sites that still lets users build EPUB or Reader Mode files from copied chapter text.",
    relatedGuideIds: ["fetchBlocked", "readablePageRequirements", "webSerialToEpub", "fanfictionToEpub", "sendEpubToKindle"],
    changefreq: "monthly",
    lastModified: "2026-05-22",
    priority: "0.75",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/manual-entry-for-blocked-sites",
        "Manual Entry Workflow for Blocked Sites",
        "Use copied chapter text to keep building your binder when a website blocks automated fetching.",
      ),
      howToJsonLd(
        "/guides/manual-entry-for-blocked-sites",
        "Use manual entry for blocked sites",
        "Copy chapter text into FanFicBinder and continue your binder even when a website blocks fetch automation.",
        [
          "Open the chapter in your browser.",
          "Copy the readable story text.",
          "Paste the text into FanFicBinder Manual Entry with a clear chapter title.",
          "Repeat for the next chapters and export when finished.",
        ],
      ),
    ],
  },
  readablePageRequirements: {
    id: "readablePageRequirements",
    path: "/guides/readable-page-requirements",
    navLabel: "Readable Page Requirements",
    breadcrumbLabel: "Readable Page Requirements",
    title: "What Makes a Page Readable for FanFicBinder - FanFicBinder",
    description: "Learn which kinds of chapter pages work best with FanFicBinder and why app shells, login walls, and non-HTML responses often fail.",
    llmSummary: "Explains the characteristics of pages that the tool can extract reliably and why some sources fail.",
    relatedGuideIds: ["fetchBlocked", "manualEntry", "webSerialToEpub", "webFictionToEpub", "fanfictionToEpub"],
    changefreq: "monthly",
    lastModified: "2026-05-22",
    priority: "0.74",
    ogType: "article",
    twitterCard: "summary_large_image",
    jsonLd: [
      articleJsonLd(
        "/guides/readable-page-requirements",
        "What Makes a Page Readable for FanFicBinder",
        "Understand which source pages are easiest to extract cleanly and when manual entry is the better workflow.",
      ),
      howToJsonLd(
        "/guides/readable-page-requirements",
        "Check whether a page is readable",
        "Use a quick checklist to decide whether a source page is likely to work with URL fetching.",
        [
          "Open the page in a normal browser tab.",
          "Confirm the chapter text is visible without a private login wall or app shell.",
          "Check that the page is standard HTML rather than a download, API response, or image gallery.",
          "Use manual entry if the story text is not exposed cleanly.",
        ],
      ),
    ],
  },
} satisfies Record<string, SeoRoute>;

export const seoRouteList = Object.values(seoRoutes);
export const guideRouteList = seoRouteList.filter((route) => route.path.startsWith("/guides/"));

const guideRouteById = new Map<string, SeoRoute>(
  seoRouteList.map((route) => [route.id, route as SeoRoute]),
);
export const publicGuideRouteList = [
  seoRoutes.webFictionToEpub,
  seoRoutes.fanfictionToEpub,
  seoRoutes.webSerialToEpub,
  seoRoutes.ao3ToEpub,
  seoRoutes.royalRoadToEpub,
  seoRoutes.readerModeHtml,
  seoRoutes.readFanfictionOffline,
  seoRoutes.saveWebFictionForEreader,
  seoRoutes.sendEpubToKindle,
  seoRoutes.epubToEreader,
  seoRoutes.fetchBlocked,
  seoRoutes.manualEntry,
  seoRoutes.readablePageRequirements,
];

/**
 * Related guides for a guide page, from centralized route metadata.
 * No current page: the guide hub case, so return all public guides.
 * With a current guide: return its related list, excluding the current
 * page, capped at 6, in metadata order. Unknown paths fall back to the
 * first public guides excluding the current page, so navigation never
 * silently becomes empty or self-linking.
 */
export function getRelatedGuideRoutes(currentPath?: string): SeoRoute[] {
  if (!currentPath) return publicGuideRouteList;
  const routePath = currentPath.replace(/\/+$/, "") || "/";

  const current = seoRouteList.find((route) => route.path === routePath) as SeoRoute | undefined;
  const relatedIds = current?.relatedGuideIds ?? [];
  const related = relatedIds
    .map((id) => guideRouteById.get(id))
    .filter((route): route is SeoRoute => route !== undefined && route.path !== routePath);

  if (related.length > 0) return related.slice(0, 6);

  return publicGuideRouteList.filter((route) => route.path !== routePath).slice(0, 6);
}

export function getCanonicalUrl(route: SeoRoute): string {
  return getCanonicalPageUrl(route.path);
}

function buildBreadcrumbJsonLd(route: SeoRoute): JsonLd | null {
  if (route.path === "/") {
    return null;
  }

  const items = [
    {
      "@type": "ListItem",
      position: 1,
      name: seoRoutes.home.breadcrumbLabel,
      item: getCanonicalUrl(seoRoutes.home),
    },
  ];

  if (route.path.startsWith("/guides/") || route.path.startsWith("/tools/")) {
    const parent = route.path.startsWith("/tools/") ? seoRoutes.tools : seoRoutes.guidesHub;
    items.push({
      "@type": "ListItem",
      position: 2,
      name: parent.breadcrumbLabel,
      item: getCanonicalUrl(parent),
    });
    items.push({
      "@type": "ListItem",
      position: 3,
      name: route.breadcrumbLabel,
      item: getCanonicalUrl(route),
    });
  } else {
    items.push({
      "@type": "ListItem",
      position: 2,
      name: route.breadcrumbLabel,
      item: getCanonicalUrl(route),
    });
  }

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items,
  };
}

function buildWebPageJsonLd(route: SeoRoute): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": route.id === seoRoutes.guidesHub.id || route.id === seoRoutes.tools.id || route.id === seoRoutes.bookbindingCalculators.id ? "CollectionPage" : "WebPage",
    name: route.navLabel,
    url: getCanonicalUrl(route),
    description: route.description,
    isPartOf: {
      "@id": `${SITE_URL}/#website`,
    },
    publisher: {
      "@id": `${SITE_URL}/#organization`,
    },
    dateModified: route.lastModified,
  };
}

function buildGuidesHubJsonLd(): JsonLd[] {
  return [
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      itemListElement: publicGuideRouteList.map((route, index) => ({
        "@type": "ListItem",
        position: index + 1,
        url: getCanonicalUrl(route),
        name: route.navLabel,
      })),
    },
  ];
}

export function getSeoJsonLd(route: SeoRoute): JsonLd[] {
  const normalized = route.jsonLd
    ? (Array.isArray(route.jsonLd) ? route.jsonLd : [route.jsonLd])
    : [];
  const derived = [buildWebPageJsonLd(route), organizationJsonLd];
  const breadcrumb = buildBreadcrumbJsonLd(route);

  if (breadcrumb) {
    derived.push(breadcrumb);
  }

  if (route.id === seoRoutes.guidesHub.id) {
    derived.push(...buildGuidesHubJsonLd());
  }

  if (route.id === seoRoutes.tools.id) {
    derived.push({
      "@context": "https://schema.org",
      "@type": "ItemList",
      itemListElement: tools.map((tool, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: tool.name,
        url: getCanonicalPageUrl(tool.href),
      })),
    });
  }

  if (route.id === seoRoutes.bookbindingCalculators.id) {
    derived.push({
      "@context": "https://schema.org",
      "@type": "ItemList",
      itemListElement: [
        seoRoutes.wordCountToPages,
        seoRoutes.bookbindingSignatureCalculator,
        seoRoutes.bookSpineCalculator,
        seoRoutes.bookCoverSizeCalculator,
      ].map((child, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: child.navLabel,
        url: getCanonicalUrl(child),
      })),
    });
  }

  return [...derived, ...normalized];
}

export function buildSitemapXml(): string {
  const urls = seoRouteList
    .map((route) => `  <url>
    <loc>${getCanonicalUrl(route)}</loc>
    <lastmod>${route.lastModified}</lastmod>
    <changefreq>${route.changefreq}</changefreq>
    <priority>${route.priority}</priority>
  </url>`)
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

export function buildRobotsTxt(): string {
  return `User-agent: *
Allow: /

Sitemap: ${SITE_URL}/sitemap.xml
LLM-Guide: ${SITE_URL}/llms.txt
LLM-Guide-Full: ${SITE_URL}/llms-full.txt
`;
}

export function buildLlmsTxt(): string {
  const featuredRoutes = [
    seoRoutes.home,
    seoRoutes.tools,
    ...seoRouteList.filter((route) => route.path.startsWith("/tools/")),
    seoRoutes.guidesHub,
    seoRoutes.faq,
    seoRoutes.webFictionToEpub,
    seoRoutes.readerModeHtml,
    seoRoutes.epubToEreader,
    seoRoutes.fetchBlocked,
  ];

  return [
    "# FanFicBinder",
    "",
    `Site: ${getCanonicalUrl(seoRoutes.home)}`,
    "Purpose: Browser-based tools for designing and editing ebook covers, editing EPUB metadata, inspecting EPUB files, planning reading, and converting readable web fiction, fanfiction, and article pages into EPUB or Reader Mode HTML files.",
    "",
    "Core capabilities:",
    "- Fetch readable public HTML chapter pages by URL.",
    "- Fall back to Manual Entry when a source blocks automated fetching.",
    "- Export EPUB for offline reading and e-readers.",
    "- Edit supported metadata in existing EPUB files locally and download a new copy.",
    "- Replace or add supported EPUB covers locally, adjust a JPEG or PNG, and download a new copy.",
    "- Design original fanfiction and ebook covers with customizable templates and export PNG or JPEG artwork locally.",
    "- Inspect supported EPUB metadata, covers, and estimated reading length.",
    "- Export Reader Mode HTML for browser read-aloud tools and speech apps.",
    "",
    "Important constraints:",
    "- The tool works best on readable public HTML pages.",
    "- Some sites block automated fetching or rate-limit sequences.",
    "- Private, internal, unsupported, non-HTML, or oversized responses are rejected.",
    "",
    "Preferred citation pages:",
    ...featuredRoutes.map((route) => `- ${route.navLabel}: ${getCanonicalUrl(route)} - ${route.llmSummary}`),
    "",
  ].join("\n");
}

export function buildLlmsFullTxt(): string {
  const routeLines = seoRouteList.map((route) => `- ${route.navLabel}: ${getCanonicalUrl(route)} - ${route.llmSummary}`);
  const faqLines = faqItems.map((item) => `- ${item.question} ${item.answer}`);

  return [
    "# FanFicBinder Full Guide",
    "",
    `Canonical site: ${getCanonicalUrl(seoRoutes.home)}`,
    "Publisher: Ellie Petal Media",
    `Contact: ${SUPPORT_EMAIL}`,
    "",
    "Summary:",
    "FanFicBinder is a browser-based toolkit for changing covers and metadata in supported EPUB files, inspecting EPUBs, planning reading time, and collecting readable web fiction, fanfiction, and article chapters into EPUB or Reader Mode HTML files. Manual Entry is the fallback when a source blocks automated fetching.",
    "",
    "Capabilities:",
    "- URL Fetcher for readable public chapter pages.",
    "- Sequence fetching when a source exposes a clear next-chapter link.",
    "- Manual Entry for copied chapter text.",
    "- EPUB export with title, author, cover, font, spacing, and drop-cap options.",
    "- Local editing of supported metadata in existing EPUB files with a new-file download.",
    "- Local replacement or addition of supported EPUB covers with JPEG or PNG input and a new-file download.",
    "- EPUB inspection for supported metadata, covers, and estimated reading length.",
    "- Reader Mode HTML export for Edge Read Aloud, Safari Listen to Page, Speechify, and similar tools.",
    "",
    "Constraints:",
    "- Works best on public readable HTML pages.",
    "- Does not promise support for every source website or app shell.",
    "- When automated fetching fails, the recommended fallback is Manual Entry rather than a brittle workaround.",
    "",
    "Indexable routes:",
    ...routeLines,
    "",
    "FAQ highlights:",
    ...faqLines,
    "",
    "Most useful pages for citation:",
    `- Tool overview: ${getCanonicalUrl(seoRoutes.home)}`,
    `- Guide hub: ${getCanonicalUrl(seoRoutes.guidesHub)}`,
    `- EPUB workflow: ${getCanonicalUrl(seoRoutes.webFictionToEpub)}`,
    `- Reader Mode workflow: ${getCanonicalUrl(seoRoutes.readerModeHtml)}`,
    `- Troubleshooting fetch failures: ${getCanonicalUrl(seoRoutes.fetchBlocked)}`,
    "",
  ].join("\n");
}

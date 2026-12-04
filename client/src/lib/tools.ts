import { getCanonicalPath } from "./publicUrls";

/** Published tools only. Keep page SEO in the existing seoRoutes registry. */
export interface Tool {
  id: string;
  name: string;
  description: string;
  href: string;
  category: string;
  icon: "book-open" | "calculator" | "sparkles";
  featured?: boolean;
}

export const tools: readonly Tool[] = [
  {
    id: "converter",
    name: "EPUB and Reader Mode Converter",
    description: "Collect readable web fiction chapters or paste text, then export an EPUB for your e-reader or Reader Mode HTML for browser read-aloud tools.",
    href: "/",
    category: "EPUB Tools",
    icon: "book-open",
  },
  {
    id: "reading-calculator",
    name: "Fanfiction Reading Calculator",
    description: "Estimate reading and listening time, printed pages, progress, and daily plans for a story or an entire series.",
    href: getCanonicalPath("/tools/reading-calculator"),
    category: "Reading Tools",
    icon: "calculator",
    featured: true,
  },
  {
    id: "bookbinding-calculators",
    name: "Bookbinding Calculators",
    description: "Plan a printed book with page count, signature, spine width, and full cover size calculators.",
    href: getCanonicalPath("/tools/bookbinding-calculators"),
    category: "Bookbinding Calculators",
    icon: "calculator",
    featured: true,
  },
  {
    id: "word-count-to-pages",
    name: "Word Count to Pages Calculator",
    description: "Estimate printed page count from a word count and selected layout assumptions.",
    href: getCanonicalPath("/tools/word-count-to-pages"),
    category: "Bookbinding Calculators",
    icon: "calculator",
  },
  {
    id: "bookbinding-signature-calculator",
    name: "Bookbinding Signature Calculator",
    description: "Estimate page and signature counts for a planned bound book.",
    href: getCanonicalPath("/tools/bookbinding-signature-calculator"),
    category: "Bookbinding Calculators",
    icon: "calculator",
  },
  {
    id: "book-spine-calculator",
    name: "Book Spine Width Calculator",
    description: "Estimate book spine width from its page count and paper details.",
    href: getCanonicalPath("/tools/book-spine-calculator"),
    category: "Bookbinding Calculators",
    icon: "calculator",
  },
  {
    id: "book-cover-size-calculator",
    name: "Book Cover Size Calculator",
    description: "Estimate full-wrap cover dimensions from a book’s trim size and spine width.",
    href: getCanonicalPath("/tools/book-cover-size-calculator"),
    category: "Bookbinding Calculators",
    icon: "calculator",
  },
  {
    id: "fanfiction-wrapped",
    name: "Fanfiction Wrapped & Reading Recap",
    description: "Turn manually entered reading statistics into personalized recap cards. Choose a theme and download a square or vertical PNG, entirely in your browser.",
    href: getCanonicalPath("/tools/fanfiction-wrapped"),
    category: "Reading Tools",
    icon: "sparkles",
    featured: true,
  },
  {
    id: "fanfiction-recommendation-card",
    name: "Fanfiction Recommendation Card Generator",
    description: "Design a story recommendation in your browser. Choose what to include, save a PNG, or copy a plain-text or Markdown rec.",
    href: getCanonicalPath("/tools/fanfiction-recommendation-card"),
    category: "Reading Tools",
    icon: "book-open",
    featured: true,
  },
  {
    id: "epub-inspector",
    name: "EPUB Inspector & Word Count Calculator",
    description: "Inspect an EPUB on your device. See book metadata, a cover preview when available, and estimated word count and reading time.",
    href: getCanonicalPath("/tools/epub-inspector"),
    category: "EPUB Tools",
    icon: "book-open",
    featured: true,
  },
  {
    id: "epub-metadata-editor",
    name: "EPUB Metadata Editor",
    description: "Edit supported EPUB book metadata in your browser and download an updated copy while keeping the original file unchanged.",
    href: getCanonicalPath("/tools/epub-metadata-editor"),
    category: "EPUB Tools",
    icon: "book-open",
    featured: true,
  },
  {
    id: "epub-cover-changer",
    name: "EPUB Cover Changer",
    description: "Replace or add a cover to a supported EPUB on your device. Adjust the image, preview the result, and download a new copy.",
    href: getCanonicalPath("/tools/epub-cover-changer"),
    category: "EPUB Tools",
    icon: "book-open",
    featured: true,
  },
  {
    id: "cover-studio",
    name: "Fanfiction & Ebook Cover Studio",
    description: "Design original book covers with customizable templates and download PNG or JPEG artwork, entirely in your browser.",
    href: getCanonicalPath("/tools/cover-studio"),
    category: "Design Tools",
    icon: "sparkles",
    featured: true,
  },
];

export const featuredAdditionalTools = tools.filter((tool) => tool.featured && tool.href !== "/");

# FanFicBinder - Web Fiction and Fanfiction to EPUB Converter

FanFicBinder is a browser-based tool for turning readable web serials, fanfiction, and articles into clean EPUB files or accessible Reader Mode HTML files. Binder content stays local to the browser, while a first-party proxy is used only for the URLs you request.

## Key Features

- Readable page fetching for public HTML chapter pages.
- Sequence fetching when a source exposes stable next-chapter links.
- Manual Entry fallback for blocked or unsupported sites.
- EPUB generation with title, author, cover, font, spacing, and drop-cap options.
- Reader Mode HTML export for browser read-aloud tools and speech apps.
- Privacy-minded workflow that avoids storing binder content on a server.

## Output Formats

FanFicBinder supports two primary output formats:

1. EPUB (`.epub`) for Kindle, Kobo, Apple Books, and other e-reader workflows.
2. Reader Mode HTML (`.html`) for Edge Read Aloud, Safari Listen to Page, Speechify, and similar text-to-speech workflows.

## Public Guides

The site ships prerendered public guides for:

- Fanfiction to EPUB workflows
- Web serial chapter collection
- Reader Mode HTML for text-to-speech
- Kindle and e-reader transfer steps
- Troubleshooting blocked fetches and manual-entry fallbacks

## How It Works

1. Fetch a readable chapter page or add copied text manually.
2. Clean the chapter content with Mozilla Readability where possible.
3. Export the binder as EPUB or Reader Mode HTML.

## Repository verification

Use Node.js 20.19+, 22.13+, or 24+ and npm. The DOM tests use the locked jsdom
development dependency.

- Run a clean dependency install with `npm ci`.
- Run `npm run verify` for type checking, the production build, all targeted
  tests, and the standalone tests. The build must precede the artifact checks.
- Netlify's checked-in build command runs this same verification and publishes
  `dist/public` only after it passes. The build also produces the optional
  Express entry at `dist/index.js`.
- Run `npm run test:targeted` after a fresh build for the targeted suite and
  the loopback Express artifact and routing check. Use `npm run test:standalone`
  for the component, import, persistence, archive, and image tests without rebuilding.

### EPUB conformance

Use a supported Java runtime. Java 21 was used for release verification. Download the ZIP from the
[official EPUBCheck release](https://github.com/w3c/epubcheck/releases/tag/v5.4.0).
Verify the release SHA-256, then extract the ZIP and keep its accompanying
libraries next to the JAR. With Java on `PATH` or configured through
`JAVA_HOME`, run:

```sh
npm run verify:epubcheck -- /path/to/epubcheck.jar
```

This command generates synthetic EPUB fixtures in a temporary directory, runs
the official validator against every fixture, and returns failure if fixture
generation or any validation fails. Run both `npm run verify` and the
EPUBCheck profile for release validation.

## Local binder drafts

Autosave stores one draft per browser profile and origin. The first successful
save of a legacy draft atomically separates the binder metadata, chapters, and
cover within the existing IndexedDB database. A metadata edit can then check
and update the revision without rewriting the prose or cover. Each save and
Clear All checks the current revision in the same transaction. Clear All leaves
a revision marker so an older tab cannot recreate the draft through autosave.

On a conflict, the current tab keeps its edits in memory and pauses autosave.
Retry Autosave checks storage again. Retry Binder Recovery retries an unfinished
restore. Use Save This Tab’s Binder to explicitly replace a different saved
draft, or Reload Saved Binder to choose the saved version. Export EPUB or Reader
Mode HTML first if you want a reading copy of the open binder. If this app
encounters a newer storage format, use a version that supports it before changing
the saved draft.

The app groups rapid edits and waits for a pending save on in-app link
navigation. Browsers may warn before unloading with unsaved edits. Manual Entry
becomes part of the binder when you select Save Chapter. Check the save status
before reloading. Abrupt shutdown and unsupported browser history traversals can
interrupt pending writes.

Builds that support only the single-record layout reject migrated drafts.
Reopen a build that supports the split layout to recover the draft after a
rollback. An exported EPUB or Reader Mode HTML file stays readable during the
rollback.

For exports, an explicit book language tag sets the package language. Otherwise
the first known chapter language in queue order sets it, with English as the
fallback when no chapter language is available. Chapters with a known language
carry their own language tags. Fixed binder analytics record a chapter added to
the queue or an EPUB or Reader Mode HTML download request. Existing queue
entries, restored chapters, and failed exports do not generate these events.

## Tools directory and adding a tool

`/tools` lists published utilities from `client/src/lib/tools.ts`. The homepage
uses the same registry for featured additional tools; the converter remains at `/`.
Categories appear only when a registered tool uses them.

To add the next standalone tool:

1. Implement its page using `PublicPageShell` and `useSEO`. Compose `PublicSection`
   blocks around the interface, instructions, explanation, and limitations as needed.
   Include a link back to `/tools/`, a contextual converter link to `/`, and relevant
   privacy disclosures. `ToolLinks` can render related registry entries.
2. Add its metadata to `seoRoutes` in `client/src/lib/seo.ts`, a lazy route in
   `client/src/App.tsx`, its preload in `client/src/main.tsx`, and the matching
   static route in `client/src/PrerenderApp.tsx`.
   The existing build generates its HTML, sitemap, and full LLM discovery entry.
3. Register the working destination in `client/src/lib/tools.ts` with a unique
   kebab-case ID, name, description, category, and icon. Extend the typed icon map
   in `ToolLinks` if needed. Set `featured: true` to recommend it below the homepage
   converter. Do not register unreleased tools.
4. Update the published tool inventory assertion in `tests/targeted.test.ts`, add focused
   behavior coverage, and run `npm run check`, `npm run build`, then
   `npm run test:targeted` (the tests inspect generated production output).

The registry describes available tools; the SEO registry remains authoritative for
page metadata and prerender discovery. Keep router and SEO registry paths
slash-free (except for root). Use `getCanonicalPath` for public page links and
`getCanonicalPageUrl` for absolute page links or share attribution. Public page
URLs end in a slash. Add any link query or fragment after formatting the
page path. Keep asset, download, API, and external URLs separate. The tool
registry loads no browser APIs or tool implementations.

## Fanfiction Reading Calculator

`/tools/reading-calculator` runs entirely in the browser. It shares pure math in
`client/src/lib/readingCalculator.ts` with the binder estimate and prerendered
reference table. Defaults are 250 reading WPM, 30 daily minutes, and 150 narration
WPM at 1× playback. Pages use 250–300 words; reference novels use 80,000 words.

Limits: 0–1 billion whole words per story and combined; 50 story entries; optional
1–1 million whole chapters (no more than words for a nonempty story); reading and
narration speeds 1–2,000 WPM; daily reading 1–1,440 minutes; playback 0.25–4× in
the engine with practical presets in the UI; deadline 1–36,500 whole days; progress
0–100% or whole words up to the total. Commas and grouped spaces are accepted in
word counts. Invalid inputs hide affected results. Percentage progress keeps
fractional precision; rounding happens only for display, pages, and reading days.

No calculator inputs are persisted or passed in URLs. The binder uses a plain
calculator link, and copying requires an explicit click; unavailable clipboard
access exposes selectable text instead. Optional sharing statistics can be omitted.

The existing GA4 tag receives only four fixed event names: `reading_calculator_used`
on the first field blur/preset selection with valid nonzero estimates per mounted
page; `reading_plan_created` on the first valid deadline blur per page;
`reading_stats_copied` after each successful clipboard copy; and
`calculator_to_converter` on the contextual converter invitation. Event payloads
contain only the stream ID, canonical calculator page URL, and an empty referrer;
no inputs, results, or content are accepted by the event helper. Analytics failures
are nonfatal. No events fire from rendering or hydration.

## Fanfiction Wrapped and Reading Recap

`/tools/fanfiction-wrapped` is an aggregate-entry recap studio. Personal inputs stay
in React state; example data is a separate read-only source. Reloading clears the
draft. No statistics are passed in URLs or automatically transferred between tools.
Individual story entry and local draft persistence are intentionally deferred.

`fanfictionRecap.ts` validates optional inputs and derives supported statistics,
reusing the Reading Calculator's word/page/time calculations. Blank is distinct
from zero. Average completed-story length requires explicit confirmation that the
word total covers the full lengths of exactly the completed stories counted.
Annual/monthly/custom periods use actual day counts, including leap years; custom
monthly frequencies use an explicitly disclosed average Gregorian month. All-time
recaps omit frequency averages. The current year is set only in the browser.

Limits: 1 billion words, 1 million stories/chapters/fandoms, 1–2,000 reading WPM,
60 graphemes per favorite, 80 for a custom heading, years 1–9999, and 1–8 displayed
statistics. Malformed dates, contradictory compatible totals, control characters,
unsafe or out-of-range counts, and unreadable layouts are rejected.

The shared `recapCard.ts` Canvas renderer produces both the preview and PNG export
at 1080×1080 or 1080×1920. Dark Academia, Romantic Fantasy, Minimalist Literary, and
Celestial use original procedural art and system fonts; no remote assets are
required for rendering. Selected statistics are the sole source for image/text
sharing. Generic filenames contain only the format. Temporary download URLs are
revoked after a short delay so browsers have time to accept the download.

GA4 recap events accept no user parameters. `fanfic_recap_started` fires once at
the first valid Generate or Try example action per mounted page;
`fanfic_recap_generated` only follows a successful explicitly requested render;
`fanfic_recap_image_downloaded` means an accepted download request, not a saved
file; `fanfic_recap_text_copied` follows clipboard success;
`fanfic_recap_share_completed` follows resolution of the device share operation,
not proof of publication; `fanfic_recap_to_calculator` is the contextual link.
All carry only the fixed stream ID/canonical URL and an empty referrer. Preview
updates do not fire events. Analytics failures are nonfatal.

## Fanfiction Recommendation Card Generator

`/tools/fanfiction-recommendation-card` uses browser-only state and a recommendation-specific Canvas renderer. The live canvas is the source of the 1080×1080, 1080×1350, and 1080×1920 PNGs. Five original templates use system fonts. The Reading Calculator supplies the shared estimates. The studio works independently of Fanfiction Wrapped.

The model supports a title-only card and distinguishes omitted, explicitly unknown, and creator-provided metadata. The author is optional and story links are opt-in for sharing. The editor accepts complete HTTP or HTTPS URLs without embedded credentials and does not retrieve them. The same selected fields supply the image, plain text, Markdown, and device share.

Limits include 120 characters for titles and fandoms/pairings, 80 for authors, 60 for source and custom rating, 500 for reviews, 12 tags of 40 characters, eight warnings of 120 characters, 2,048 characters for URLs, one billion words, and one million chapters. If selected text exceeds the layout budget, use a taller layout, shorten the text, or omit optional fields.

Recommendation analytics send only fixed event names, the canonical tool URL and an empty referrer. Generation fires on a successful explicitly requested render. Download records a browser download request, copy requires clipboard success, and share requires the device operation to resolve. Drafts are cleared when the editor unmounts or reloads.

Image upload is deferred to keep the core studio independent of image decoding and memory validation. QR codes are deferred because the project has no existing, verified local encoder. Use the optional printed link or the full original link in text output.

## EPUB Inspector

`/tools/epub-inspector` inspects one EPUB on the device. A cancellable module worker opens the ZIP and transfers one requested entry at a time. The inspector checks ZIP structure before extracting any reading documents, then incrementally reads them using the browser’s native raw DEFLATE stream or ZIP STORE. The ZIP layer and read-only package discovery are reusable independently of the tool page.

JSZip 3.10.1 remains in the exporter and synthetic test fixtures. Its usual extraction API accumulates output before returning it, so the inspector uses native streaming with a measured output budget instead. The archive limits are 64 MiB of input, 5,000 entries, 16 MiB per entry, 64 MiB of extracted bytes, and paths of up to 1,024 bytes and 64 segments. Extraction checks the ZIP CRC for each entry it reads. The archive budget allows up to 10 seconds for a read and 30 seconds for the archive session, with a 45-second overall inspection deadline. Browsers without raw DEFLATE support can still open ZIP STORE entries.

EPUB package and reading markup is interpreted as detached XML and is never inserted into the page. Control XML and individual reading documents are limited to 2 MiB each, and reading documents have a 32 MiB aggregate budget. Reading documents also have a 30,000-markup-token preflight cap. The tool counts unique eligible linear spine documents, excludes recognized navigation and cover documents, and displays partial counts when some selected content cannot be counted. Segmentation uses `Intl.Segmenter` when available, with a Unicode letter and number fallback. It yields between segments of up to 32,768 characters and skips documents with an unbroken run past 8,192 characters. Reading estimates reuse the Reading Calculator assumptions.

The inspector is for supported EPUB 2 and 3 publications. Multiple renditions, encrypted ZIP entries, protected content, split ZIPs, and ZIP64 are unsupported. Image-only books have no OCR. A declared cover is reported even when a preview is unavailable. Static JPEG, PNG, and WebP previews allow up to 8 MiB, 4,096 pixels on either side and 8 million pixels total. A small re-encoded thumbnail drops embedded image metadata. Files and results are temporary. Summary metadata is opt-in and analytics accept fixed interaction names only.

Parser references: [EPUB 3.3](https://www.w3.org/TR/epub-33/), [EPUB 2 OPF](https://idpf.org/epub/20/spec/OPF_2.0.1_draft.htm), the legacy [OCF media registration](https://www.rfc-editor.org/rfc/rfc4839.html), [JSZip limitations](https://raw.githubusercontent.com/Stuk/jszip/v3.10.1/documentation/limitations.md), and [EPUBCheck](https://github.com/w3c/epubcheck).

Run the archive-specific checks with `node --import tsx --test tests/epubArchive.test.ts`. The targeted suite covers discovery, package path and XML guards, word counting, summary privacy, and worker cancellation.

## EPUB Metadata Editor

`/tools/epub-metadata-editor` edits a single EPUB 2 or EPUB 3 publication on-device. The editor previews changes to the primary title, authors, description, language, subjects, publisher, publication date, and supported series metadata. It edits straightforward EPUB 3 series collections and Calibre series metadata, including fractional positions. Reading applications may cache metadata or ignore some fields. Reimport the edited copy to refresh its library entry.

The editor reuses bounded ZIP reads and namespace-aware package discovery from the inspector. It edits selected nodes in the original OPF and checks the reopened package, required metadata, and identifier relationship. A dedicated export worker repackages with JSZip, verifies the physical first stored `mimetype` entry, and checks the contents of every resource using SHA-256. The output preserves book content and archive paths while allowing ZIP compression and bookkeeping to change. Export requires a browser with Web Crypto on a secure origin and support for raw DEFLATE when reading compressed entries.

The editor supports UTF-8 XML 1.0, with limits of 2 MiB per control XML document and 1,000 top-level metadata elements. ZIP limits are 64 MiB compressed and expanded, 16 MiB per resource, and 5,000 entries. Input reading uses the inspector worker deadline. Export has a separate 90-second deadline. Signed publications, encryption declarations (including font obfuscation), container rights management, multiple renditions, and ambiguous resource references are refused. Ambiguous fields and fields with complex dependent metadata are read-only or may require preserving their existing relationships.

Files, drafts, and generated EPUBs are held in memory. Analytics accept fixed event names and a static route only. An applied-edit and generated-export event each follow successful verification. A download event records a browser request. Run archive checks with `node --import tsx --test tests/epubArchive.test.ts tests/epubMetadataArchive.test.ts` and run the production build before `npm run test:targeted` to verify discovery output.

Run the DOM mutation tests with `npm run test:standalone`. They use the locked jsdom dependency.

## EPUB Cover Changer

`/tools/epub-cover-changer` adds or replaces embedded covers in supported single-package EPUB 2 and EPUB 3 books. It previews recognized safe raster covers and supports JPEG or PNG replacements, original or portrait cover proportions, Fit or Fill, crop positioning, background color, optional PNG transparency, and three resolution limits. The default preserves source detail without enlarging the image. The preview shows the encoded image bytes that will be embedded.

The tool checks EPUB 3 manifest cover properties, EPUB 2 cover metadata and guide references, and supported EPUB 3 cover landmarks. It reuses the inspector’s archive and preview safeguards and the metadata editor’s package validation. A simple linked XHTML cover can follow the new artwork. When an identified interior cover is too complex for a safe change, the user can explicitly choose an embedded-library-cover edit. Adding an embedded cover preserves the original reading order. Shared original artwork stays at its existing path.

Input and output cover images are limited to 8 MiB, 4,096 pixels per side, and 8 million pixels. The image decoder and encoder have bounded processing deadlines. ZIP limits are 64 MiB compressed and expanded, 16 MiB per resource, and 5,000 entries. A dedicated worker repacks authorized resources and checks the ZIP, entry inventory, and resource digests before the browser verifies the OPF and the embedded image. Signed, encrypted, rights-managed, fixed-layout, and multiple-rendition books are excluded. Ambiguous cover structures are reported before editing.

Selected files and generated output stay in memory on the device. The five analytics events record file selection, accepted image selection, verified export, download request, or export failure with the fixed tool route. Reader display can vary, and some ebook libraries need the downloaded copy to be reimported.

Run the focused checks with `node --import tsx --test tests/coverImage.test.ts tests/epubCover.test.ts tests/epubMetadataArchive.test.ts`. The cover mutation tests use the same development jsdom setup as the metadata editor tests.

## Fanfiction & Ebook Cover Studio

`/tools/cover-studio/` offers 12 original Canvas templates across six design
families. Users can make a cover with just a title, optionally add artwork, and
keep their design settings while changing a series title or volume. The editor
keeps drafts in memory for the current session.

`coverStudioTemplates.ts` defines palettes, typography, and reserved regions.
`coverStudioArt.ts` draws the original ornaments. The same renderer lays out
preview and export on an 800 × 1200 coordinate grid with system font fallbacks.
It measures complete lines and reports when text will not fit. Each printable
field accepts up to 400 Unicode code points, counting spaces and line breaks
in the raw value even when the field is hidden. The template layout checks
whether the visible text fits separately.
The prerendered gallery uses small WebP images of the fictional template samples.
These samples come from the studio renderer and use local system fonts.

Exports use an opaque background and are available as PNG or JPEG at 800 × 1200,
1200 × 1800, and 1600 × 2400. The JPEG quality is 0.9. The largest RGBA canvas
uses about 14.7 MiB, and encoded exports are capped at 8 MiB. The shared Cover
Changer decoder accepts static JPEG and PNG artwork within 8 MiB, 4,096 pixels
per side, 8 million pixels, and 32 MiB of decoded RGBA. Encoding uses freshly
drawn pixels and validates actual output bytes and dimensions.

Studio exports pass their exact image bytes into the existing optional EPUB
review and mutation flow. An unsupported EPUB leaves the image download available.
Editor data stays local and analytics use fixed events and the canonical route.

Run studio-specific checks with `node --import tsx --test tests/coverStudio.test.ts`.
`npm run verify` also checks the prerendered gallery and discovery files.

## Bookbinding Calculators

`/tools/bookbinding-calculators/` introduces four standalone, browser-local
tools for print planning. Word Count to Pages estimates pagination from a
single density or a range and also accepts actual typeset counts. The signature
planner supports fixed and balanced whole-sheet signatures and shows a
reading-order schedule, padding, parent-sheet demand, and a paper-only budget.
The spine calculator uses measured caliper or stack thickness. The cover size
calculator dimensions a single flat back–spine–front softcover wrap and its
outer bleed.

One folded parent sheet contributes four finished page positions. For paper
planning, percentage waste rounds up against required parent sheets for all
copies. Extras are a separate allowance for the whole job. Each cover face
uses the selected finished trim. The optional safe inset is chosen by the
user and applies to the front and back faces.

The paper planner keeps exact decimal unit prices through the calculation and
rounds each final total once using its local table of supported ISO 4217
accounting minor units. Blank entries, custom labels, and unsupported codes use
two decimal places. A currency change controls display and rounding. Enter each
price in the same currency. Each rounded total is limited to one trillion major
units at the selected currency precision.
Consumed cost uses a sheet price when supplied, or a unit rate derived from
pack price and size. The cost of buying whole packs requires a pack price.
Valid paper quantities and costs remain available when another budget input
is invalid. The signature schedule and its page handoff remain usable.

Lengths use millimeters internally. Display supports millimeters, centimeters,
and inches with 25.4 mm per inch. The signature planner accepts up to 40,000
source pages and 10,000 signatures per copy. Leaf caliper accepts 0.001–10 mm
and the spine estimate is limited to 500 mm. Cover trim accepts 30–1,000 mm
per side, with up to 100 mm of outer bleed per edge. An inset must leave
positive space inside each cover face.

Explicit links forward the selected planning value to the next calculator in
the same tab. A page count carries its estimated or known source through
signature padding into the spine calculator. The spine width remains an
estimate. Every calculator
has a copyable summary and works from manual input. The tools retain drafts
in memory and analytics carry the fixed calculator identifier and route.

Run `npm run verify` for the mathematical reference cases, handoff and
analytics regressions, and prerendered route checks.

## Tech Stack

- Frontend: React, TypeScript, Tailwind CSS
- Routing: wouter
- UI Components: Shadcn/UI with Radix primitives
- Engine: `@mozilla/readability` and `jszip`

## License

MIT License

### Mobile browser regression tests

After `npm ci` and `npm run build`, run `npm run test:mobile` with an already installed Playwright or Playwright Core and its compatible browser. The suite starts a temporary loopback-only static server, blocks non-local network requests, and uses a synthetic AO3 error response and synthetic book content. It does not contact AO3, upload files, deploy, or require an account.

For the existing Windows browser toolkit, set `FANFICBINDER_BROWSER_TOOLKIT` to its approved directory and `FANFICBINDER_MOBILE_CHANNEL=msedge` (Chromium engine). Alternatively, set `FANFICBINDER_MOBILE_BROWSER` to an existing compatible browser executable. The default engine is Chromium; set `FANFICBINDER_MOBILE_ENGINE=webkit` for a separate WebKit run when available. No browser is installed automatically. A missing browser or test failure is an unsuccessful run, not a pass.

Run both engines when validating mobile changes. The browser suite checks narrow layouts, scrolling headers, readable inputs, touch targets, first-visit and returning disclosure behavior, persistent AO3 detection recovery, and an actual separate-tap EPUB download. Browser emulation does not replace iPhone Safari, Android Chrome, native file/reader handoff, or a live public AO3 import check.

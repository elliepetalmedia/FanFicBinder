import { Link } from "wouter";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { useSEO } from "@/hooks/useSEO";
import { seoRoutes } from "@/lib/seo";

export default function Privacy() {
  useSEO(seoRoutes.privacy);

  return (
    <PublicPageShell
      route={seoRoutes.privacy}
      eyebrow="Privacy"
      title="Privacy Policy"
      description="How FanFicBinder handles URL fetching, local storage, file generation, Google Analytics, optional Ko-fi donations, and cookies."
    >
      <PublicSection title="Local file generation">
        <p>
          FanFicBinder creates EPUB and Reader Mode HTML files in your browser. It has no server-side binder account or content database. Manual chapter text, book metadata, and cover images are used to generate your download locally.
        </p>
        <p>
          No FanFicBinder account is required. Your binder drafts, including chapter text, metadata, cover image, formatting preferences, and import progress, are autosaved in IndexedDB in this browser until you clear them. Use Clear All in the binder, or remove this site's stored data in your browser's site-data settings.
        </p>
        <p>
          Unsubmitted Manual Entry stays in memory in this tab while you browse FanFicBinder. Selecting Save Chapter adds it to the autosaved binder.
        </p>
      </PublicSection>

      <PublicSection title="URL fetching">
        <p>
          When you use URL Fetcher, the URL you enter is sent to a first-party proxy so the page can be retrieved and returned to your browser. The proxy is intended only to fetch pages you request and rejects private, internal, malformed, and oversized responses. It returns readable HTML or text/plain content as inert text. The browser extracts HTML or escapes plain text into paragraphs before adding it to the binder.
        </p>
        <p>
          Some sites block automated fetching. When that happens, use Manual Entry instead of trying to bypass a source site's restrictions.
        </p>
      </PublicSection>

      <PublicSection title="Google Analytics and cookies">
        <p>
          FanFicBinder does not display ads. We use Google Analytics to understand site usage. Google Analytics may collect usage and device information and use cookies or similar technologies. See <a href="https://policies.google.com/privacy" className="text-primary hover:text-primary/80">Google's Privacy Policy</a> for details about how Google handles this information. Your binder's chapter text, book metadata, and cover images are not sent to Google Analytics by the converter.
        </p>
        <p>
          Guide handoffs keep a validated, credential-free HTTP or HTTPS story URL in temporary session storage for this tab. The converter reads and removes it once, and unused handoffs are accepted for up to five minutes. Older links containing a story URL in the query string are still supported. The page moves a valid URL into session storage and removes that parameter from the address bar before the Google tag loads. Since legacy links include the URL in the initial page request, browser history or hosting request logs may have recorded it before cleanup. If temporary storage is unavailable, paste the URL into the converter manually.
        </p>
        <p>
          Application analytics events use fixed event names and public page paths. They do not include story URLs, chapter text, book metadata, filenames, or selected EPUB and image contents. Google Analytics can also collect automatically measured interactions. The controls for those events, including browser-history page views, outbound clicks, site search, and file downloads, are managed in the Analytics property.
        </p>
        <p>
          Reading Calculator inputs and individualized results are not sent to analytics or saved by the calculator. We record only named interactions: first valid use and first valid deadline plan per page visit, successful clipboard copies, and clicks on its converter invitation. These events contain no entered counts, speeds, progress, deadlines, or calculated statistics.
        </p>
        <p>
          The disclosure notice can be dismissed in your browser. Dismissing it stores only a local preference on your device.
        </p>
      </PublicSection>

      <PublicSection title="Reading recap privacy">
        <p>Fanfiction Wrapped keeps manually entered statistics, fandoms, pairings, tropes, and headings in temporary browser memory. It does not access reading histories or accounts, save drafts, upload images, or put personal information in URLs or page metadata. You select which fields appear in the image and text and explicitly initiate each copy, download, or device share.</p>
        <p>Recap analytics record only fixed interaction names for first studio use, successful card generation, accepted PNG download requests, successful clipboard copies, completed device share operations, and the calculator invitation. Events contain no reading statistics, preferences, periods, headings, or generated text or images. An accepted download does not prove the file was saved, and a completed device share does not prove publication.</p>
      </PublicSection>

      <PublicSection title="Recommendation card privacy">
        <p>The recommendation card generator keeps story metadata, URLs, reviews, and generated images in temporary browser memory. It does not fetch the original story, store a draft, or include entered values in analytics or page URLs. Only fields you select appear in outputs you choose to copy, download, or share.</p>
        <p>Recommendation analytics use fixed event names and page metadata for first use, successful card generation, download requests, successful copies, completed device share operations, and visits to the converter from the tool.</p>
      </PublicSection>

      <PublicSection title="EPUB Inspector privacy">
        <p>The EPUB Inspector reads the selected file in this browser. Files, filenames, covers, metadata, and inspection results stay in temporary memory. The inspector does not upload the EPUB or retrieve resources referenced by it.</p>
        <p>Inspector analytics contain fixed interaction names and page metadata only. Copying a summary requires an explicit action, and book titles, creators, and other metadata are excluded by default.</p>
      </PublicSection>

      <PublicSection title="Optional Ko-fi donations">
        <p>
          You can support FanFicBinder through the Ko-fi button in the site header. Donations are optional and are not required to use the converter. The button is displayed by FanFicBinder and does not contact Ko-fi until you activate it.
        </p>
        <p>
          Activating the button opens Ko-fi in a new tab, where donations and payment information are handled by Ko-fi and its payment providers. Do not enter payment information into FanFicBinder. For details about information collected by Ko-fi, read the <a href="https://ko-fi.com/about/privacy" className="text-primary hover:text-primary/80">Ko-fi Privacy Policy</a>.
        </p>
      </PublicSection>

      <PublicSection title="Contact">
        <p>
          For privacy, legal, or business inquiries, contact <strong>legal@fanficbinder.com</strong>. You can also visit the <Link href="/contact/" className="text-primary hover:text-primary/80">Contact page</Link>.
        </p>
      </PublicSection>
    </PublicPageShell>
  );
}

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
          FanFicBinder creates EPUB and Reader Mode HTML files in your browser. Manual chapter text, book metadata, and cover images are used to generate your download and are not stored in a FanFicBinder account or content database.
        </p>
        <p>
          No FanFicBinder account is required. Your binder, including chapter text, metadata, cover image, formatting preferences, and import progress, is autosaved in IndexedDB on this device so you can resume after reloading. You can remove this local data through your browser's site-data settings.
        </p>
      </PublicSection>

      <PublicSection title="URL fetching">
        <p>
          When you use URL Fetcher, the URL you enter is sent to a first-party proxy so the page can be retrieved and returned to your browser. The proxy is intended only to fetch pages you request and rejects private, internal, malformed, oversized, and non-HTML responses.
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
          The disclosure notice can be dismissed in your browser. Dismissing it stores only a local preference on your device.
        </p>
      </PublicSection>

      <PublicSection title="Optional Ko-fi donations">
        <p>
          You can support FanFicBinder through the Ko-fi button in the top banner. Donations are optional and are not required to use the converter. The button loads a script and related assets from Ko-fi, which means your browser connects to Ko-fi's servers when displaying it.
        </p>
        <p>
          Clicking the button opens Ko-fi, where donations and payment information are handled by Ko-fi and its payment providers. Do not enter payment information into FanFicBinder. For details about information collected by Ko-fi, read the <a href="https://ko-fi.com/about/privacy" className="text-primary hover:text-primary/80">Ko-fi Privacy Policy</a>.
        </p>
      </PublicSection>

      <PublicSection title="Contact">
        <p>
          For privacy, legal, or business inquiries, contact <strong>legal@fanficbinder.com</strong>. You can also visit the <Link href="/contact" className="text-primary hover:text-primary/80">Contact page</Link>.
        </p>
      </PublicSection>
    </PublicPageShell>
  );
}

import { Link } from "wouter";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { ToolLinks } from "@/components/public/ToolLinks";
import { tools } from "@/lib/tools";
import { seoRoutes } from "@/lib/seo";
import { useSEO } from "@/hooks/useSEO";

export default function Tools() {
  useSEO(seoRoutes.tools);
  const categories = Array.from(new Set(tools.map((tool) => tool.category)));

  return (
    <PublicPageShell route={seoRoutes.tools} eyebrow="Toolkit" title="Fanfiction and ebook tools" description="Choose a free tool for your offline reading workflow. No ads. No accounts.">
      {categories.map((category) => (
        <PublicSection key={category} title={category}>
          <ToolLinks tools={tools.filter((tool) => tool.category === category)} />
        </PublicSection>
      ))}
      <PublicSection title="Choose the right reading format">
        <p>Use EPUB for an ebook library, Kindle, Kobo, or Apple Books. Choose Reader Mode HTML for a clean page you can open in a browser and use with compatible read-aloud tools.</p>
        <p>The converter accepts readable public chapter URLs and pasted text. Some sites block fetching; Manual Entry lets you add text you have permission to use. See the <Link href="/guides/" className="text-primary underline underline-offset-4">conversion and troubleshooting guides</Link> for step-by-step help.</p>
      </PublicSection>
      <PublicSection title="Your reading files stay on your device">
        <p>Chapter content and generated files are handled in your browser. URL imports use our first-party proxy to fetch the pages you request. The <Link href="/privacy/" className="text-primary underline underline-offset-4">privacy policy</Link> explains local autosave, URL fetching, and site analytics.</p>
      </PublicSection>
    </PublicPageShell>
  );
}

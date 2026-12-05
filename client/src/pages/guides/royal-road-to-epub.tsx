import { GuideLinks } from "@/components/public/GuideLinks";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { Link } from "wouter";
import { useSEO } from "@/hooks/useSEO";
import { seoRoutes } from "@/lib/seo";

export default function RoyalRoadToEpubGuide() {
  useSEO(seoRoutes.royalRoadToEpub);

  return (
    <PublicPageShell
      route={seoRoutes.royalRoadToEpub}
      eyebrow="Guide"
      title="Royal Road to EPUB Workflow"
      description="Create an EPUB from Royal Road chapters you add through Manual Entry."
    >
      <PublicSection title="Direct answer">
        <p>
          Royal Road chapters use Manual Entry. FanFicBinder does not fetch Royal Road chapter URLs automatically.
        </p>
      </PublicSection>

      <PublicSection title="Add chapters in reading order">
        <ol className="list-decimal space-y-2 pl-6">
          <li>Open the chapter in your browser and copy the text you want to include.</li>
          <li>In the <Link href="/" className="text-primary underline underline-offset-4">Binder</Link>, open the Manual tab and choose Add Custom Chapter.</li>
          <li>Enter the chapter title, paste the text, and save. Repeat in reading order, then download the EPUB.</li>
        </ol>
      </PublicSection>

      <GuideLinks currentPath={seoRoutes.royalRoadToEpub.path} />
    </PublicPageShell>
  );
}

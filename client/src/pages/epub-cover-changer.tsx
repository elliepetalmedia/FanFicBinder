import { getCanonicalPath } from "@/lib/publicUrls";
import { Image } from "lucide-react";
import { Link } from "wouter";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { ToolLinks } from "@/components/public/ToolLinks";
import { EpubCoverForm } from "@/components/reading/EpubCoverForm";
import { useSEO } from "@/hooks/useSEO";
import { seoRoutes } from "@/lib/seo";
import { tools } from "@/lib/tools";

const route = seoRoutes.epubCoverChanger;
const related = tools.filter(({ href }) => href === getCanonicalPath(seoRoutes.epubInspector.path) || href === getCanonicalPath(seoRoutes.epubMetadataEditor.path) || href === getCanonicalPath(seoRoutes.coverStudio.path));

export default function EpubCoverChanger() {
  useSEO(route);

  return (
    <PublicPageShell route={route} title="EPUB Cover Changer" eyebrow="EPUB Tools"
      description="Replace or add an embedded cover in a supported EPUB, preview the result, and download a new copy. Your EPUB and cover image stay on your device. The original files remain unchanged.">
      <div className="space-y-10">
        <section aria-labelledby="cover-changer-heading" className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
          <h2 id="cover-changer-heading" className="flex items-center gap-2 font-serif text-2xl font-bold">
            <Image className="size-5 shrink-0 text-primary" aria-hidden="true" /> Change your EPUB cover
          </h2>
          <p className="text-sm text-muted-foreground">Choose one EPUB and one replacement image. Review the cover preview and the files the export will change before downloading.</p>
          <EpubCoverForm />
        </section>

        <PublicSection title="How to change an EPUB cover">
          <ol className="list-decimal space-y-2 ps-5">
            <li>Select an EPUB from your device. The tool checks its cover declarations and supported package structure locally.</li>
            <li>Select a JPEG or PNG image. Adjust its aspect ratio, Fit or Fill behavior, crop position, background, and output size.</li>
            <li>Compare the original and replacement previews. Review whether the embedded library cover and any interior cover page will change.</li>
            <li>Generate and download a new EPUB. Your original EPUB and image remain unchanged.</li>
          </ol>
        </PublicSection>

        <PublicSection title="Embedded library cover and interior cover page">
          <p>An embedded library cover is artwork that a reading app may use in its book list. An interior cover page is a document readers see when opening or paging through the book. A publication can have either one or both, and apps may display them differently.</p>
          <p>For supported EPUB 2 and EPUB 3 books, the tool can replace a clearly identified cover image or add an embedded cover when no recognized cover is declared. It updates a simple, safely linked raster interior cover page when possible. If an interior page is complex, choose the clearly labeled library-cover-only option when offered. The existing interior page may then continue to show its original artwork.</p>
          <p>The tool does not insert a new interior page. It reports ambiguous or unsupported cover structures instead of guessing which illustration to replace.</p>
        </PublicSection>

        <PublicSection title="JPEG and PNG covers, fit, and dimensions">
          <p>Choose a JPEG or PNG image up to 8 MiB that you own, created yourself, or have permission to use. WebP, GIF, SVG, and other image formats are not supported. The tool does not fetch artwork or generate a cover.</p>
          <p>Use the image’s original ratio, a portrait 2:3 ratio, or the existing cover ratio when available. Fit shows the whole image and may add a background. Fill crops the image to cover the selected frame, with controls to reposition the crop.</p>
          <p>PNG output can keep transparent image areas and Fit margins transparent when you select Transparent background. JPEG does not support transparency, so transparent areas use the chosen background color.</p>
          <p>Portrait output choices include 800 × 1200, 1200 × 1800, and 1600 × 2400 pixels. These are options rather than universal reader requirements. The default avoids enlarging a lower-resolution source image. Increasing pixel dimensions cannot restore detail that is absent from the original.</p>
        </PublicSection>

        <PublicSection title="Supported files, privacy, and compatibility">
          <p>The cover changer supports common single-package EPUB 2 and EPUB 3 publications with cover structures it can identify safely, including many fanfiction downloads and compatible AO3 EPUBs. Signed, encrypted, fixed-layout, multiple-rendition, and conflicting or unsupported cover structures are not edited. It does not remove DRM.</p>
          <p>Input limits are 64 MiB for the EPUB and 8 MiB for the replacement image. Images are limited to 4,096 pixels per side and 8 megapixels, with decoded memory and generated cover size also bounded. Processing and image conversion happen in your browser. The EPUB and image are not uploaded, and the tool does not change chapter text or unrelated book metadata. Cover display varies across reading apps. Some apps cache a previous cover and may need the edited file removed and reimported.</p>
          <p>No Calibre installation is needed. The tool changes an embedded cover; it does not change a title page or chapter artwork unless that image is explicitly identified as the supported interior cover resource.</p>
        </PublicSection>

        <PublicSection title="Common questions">
          <details className="rounded-lg border border-border px-4 py-3">
            <summary className="cursor-pointer font-semibold">Can I add a cover to an EPUB that has none?</summary>
            <p className="mt-2">Yes, when the EPUB has a supported package structure and no recognized cover declaration. The tool adds an embedded library cover. It does not add a new page to the reading order.</p>
          </details>
          <details className="rounded-lg border border-border px-4 py-3">
            <summary className="cursor-pointer font-semibold">Can I change a fanfiction or AO3 EPUB cover?</summary>
            <p className="mt-2">You can change the cover of a compatible EPUB download, including many fanfiction EPUBs. Support depends on the file’s EPUB structure. Use artwork you own or have permission to use.</p>
          </details>
          <details className="rounded-lg border border-border px-4 py-3">
            <summary className="cursor-pointer font-semibold">Will the new cover change the story?</summary>
            <p className="mt-2">Chapter content, reading order, and unrelated book metadata stay unchanged. A clearly identified interior cover image may also update, and the review step explains that before export.</p>
          </details>
          <details className="rounded-lg border border-border px-4 py-3">
            <summary className="cursor-pointer font-semibold">Why does my reading app still show the old cover?</summary>
            <p className="mt-2">Some reading apps cache book covers. Remove the old entry and reimport the downloaded EPUB if the updated image does not appear.</p>
          </details>
        </PublicSection>

        <PublicSection title="Related ebook tools">
          <p className="mb-4">Need a custom cover? <Link className="font-medium text-primary underline underline-offset-4" href={getCanonicalPath(seoRoutes.coverStudio.path)}>Design one with Cover Studio</Link>. Create a new ebook with the <Link className="font-medium text-primary underline underline-offset-4" href="/">FanFicBinder EPUB converter</Link>.</p>
          <ToolLinks tools={related} />
        </PublicSection>
      </div>
    </PublicPageShell>
  );
}

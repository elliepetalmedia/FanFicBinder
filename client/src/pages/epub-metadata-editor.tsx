import { getCanonicalPath } from "@/lib/publicUrls";
import { FilePenLine } from "lucide-react";
import { Link } from "wouter";
import { PublicPageShell, PublicSection } from "@/components/public/PublicPageShell";
import { ToolLinks } from "@/components/public/ToolLinks";
import { EpubMetadataForm } from "@/components/reading/EpubMetadataForm";
import { useSEO } from "@/hooks/useSEO";
import { seoRoutes } from "@/lib/seo";
import { tools } from "@/lib/tools";

const route = seoRoutes.epubMetadataEditor;
const related = tools.filter(({ href }) => href === getCanonicalPath(seoRoutes.epubInspector.path) || href === getCanonicalPath(seoRoutes.epubCoverChanger.path) || href === getCanonicalPath(seoRoutes.readingCalculator.path));

export default function EpubMetadataEditor() {
  useSEO(route);
  return (
    <PublicPageShell route={route} title="EPUB Metadata Editor" eyebrow="EPUB Tools"
      description="Change the title, author, description, tags, or series information in an EPUB and download an edited copy. Your EPUB is edited on your device. The original file remains unchanged.">
      <div className="space-y-10">
        <section aria-labelledby="metadata-editor-heading" className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
          <h2 id="metadata-editor-heading" className="flex items-center gap-2 font-serif text-2xl font-bold">
            <FilePenLine className="size-5 shrink-0 text-primary" aria-hidden="true" /> Edit your EPUB
          </h2>
          <p className="text-sm text-muted-foreground">Select one EPUB to review its current metadata. Your book and its metadata stay in this tab.</p>
          <EpubMetadataForm />
        </section>

        <PublicSection title="How to edit EPUB metadata">
          <ol className="list-decimal space-y-2 ps-5">
            <li>Choose an EPUB from your device.</li>
            <li>Edit the title, creator names, or other supported fields. Open advanced metadata for language, publisher, publication date, and series.</li>
            <li>Review the proposed changes, then generate and download a new EPUB.</li>
          </ol>
        </PublicSection>

        <PublicSection title="What you can edit">
          <p>Update the main book title, creator names, plain-text description, primary language, subjects, publisher, publication date, and supported series information. The same workflow works for compatible fanfiction EPUBs, including files from AO3 and FanFicBinder.</p>
          <p>Embedded metadata is what an ebook library may use for its listing. The filename is separate, and any title printed on a title page or in a chapter stays as written. The downloaded copy keeps the chapters, cover artwork, and reading order.</p>
          <p>Simple EPUB 3 series collections and common Calibre series fields support decimal positions such as 2.5. Some libraries show only part of the available metadata and may cache old values. Reimport the edited file if the library keeps showing the old title or author.</p>
        </PublicSection>

        <PublicSection title="File support and privacy">
          <p>The editor supports common single-package EPUB 2 and EPUB 3 books. Signed books, archives with encryption declarations (including font obfuscation), and files with rights-management or multiple renditions are excluded from editing. The editor does not remove DRM.</p>
          <p>Processing stays in your browser. You can edit without installing Calibre or uploading your EPUB, and closing or clearing the editor releases the selected file and its metadata.</p>
          <p>Limits include 64 MiB for the input archive and total expanded file data, 16 MiB per resource, 2 MiB per package or container XML document, 5,000 archive entries, and 1,000 top-level metadata elements. Very large or slow files may reach processing limits.</p>
        </PublicSection>

        <PublicSection title="More ebook tools">
          <p className="mb-4">To make a new EPUB from web fiction, open the <Link className="font-medium text-primary underline underline-offset-4" href="/">FanFicBinder EPUB converter</Link>.</p>
          <ToolLinks tools={related} />
        </PublicSection>
      </div>
    </PublicPageShell>
  );
}

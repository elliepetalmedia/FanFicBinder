import { Link } from "wouter";
import { featuredAdditionalTools } from "@/lib/tools";
import { ToolLinks } from "@/components/public/ToolLinks";

export function ToolkitSection() {
  return (
    <section aria-labelledby="toolkit-heading" className="mt-10 border-t border-border pt-6 space-y-4">
      <h2 id="toolkit-heading" className="text-xl font-bold font-serif">The FanFicBinder toolkit</h2>
      <p className="text-sm text-muted-foreground">
        Find our available reading and ebook utilities in the{" "}
        <Link href="/tools/" className="text-primary underline underline-offset-4 hover:text-primary/80">Tools directory</Link>.
        {" "}Free, ad-free, and no account required.
      </p>
      {featuredAdditionalTools.length > 0 && <ToolLinks tools={featuredAdditionalTools} />}
    </section>
  );
}

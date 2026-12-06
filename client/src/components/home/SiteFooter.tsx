import { Link } from "wouter";

export function SiteFooter() {
  return (
    <footer className="border-t border-border bg-card pt-8 pb-[calc(2rem+env(safe-area-inset-bottom))] mt-12">
      <div className="container mx-auto px-4 flex flex-col md:flex-row justify-between items-center gap-4 text-sm text-muted-foreground">
        <p>&copy; 2025 Ellie Petal Media. All rights reserved.</p>
          <nav aria-label="Footer navigation" className="flex flex-wrap justify-center gap-x-6 gap-y-3">
            <Link href="/tools/" className="hover:text-primary transition-colors">Tools</Link>
            <Link href="/about/" className="hover:text-primary transition-colors">About</Link>
            <Link href="/guides/" className="hover:text-primary transition-colors">Guides</Link>
            <Link href="/faq/" className="hover:text-primary transition-colors">FAQ</Link>
            <Link href="/contact/" className="hover:text-primary transition-colors">Contact</Link>
            <Link href="/privacy/" className="hover:text-primary transition-colors">Privacy Policy</Link>
          </nav>
      </div>
    </footer>
  );
}

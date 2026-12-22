import { Link } from "wouter";

export function SiteFooter() {
  return (
    <footer className="border-t border-border bg-card pt-8 pb-[calc(2rem+env(safe-area-inset-bottom))] mt-12">
      <div className="container mx-auto px-4 flex flex-col md:flex-row justify-between items-center gap-4 text-sm text-muted-foreground">
        <p>&copy; 2025 Ellie Petal Media. All rights reserved.</p>
          <nav aria-label="Footer navigation" className="flex flex-wrap justify-center gap-x-3 gap-y-1 md:gap-x-6 md:gap-y-3">
            <Link href="/tools/" className="inline-flex min-h-11 items-center px-2 lg:min-h-0 md:px-0 hover:text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">Tools</Link>
            <Link href="/about/" className="inline-flex min-h-11 items-center px-2 lg:min-h-0 md:px-0 hover:text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">About</Link>
            <Link href="/guides/" className="inline-flex min-h-11 items-center px-2 lg:min-h-0 md:px-0 hover:text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">Guides</Link>
            <Link href="/faq/" className="inline-flex min-h-11 items-center px-2 lg:min-h-0 md:px-0 hover:text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">FAQ</Link>
            <Link href="/contact/" className="inline-flex min-h-11 items-center px-2 lg:min-h-0 md:px-0 hover:text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">Contact</Link>
            <Link href="/privacy/" className="inline-flex min-h-11 items-center px-2 lg:min-h-0 md:px-0 hover:text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">Privacy Policy</Link>
          </nav>
      </div>
    </footer>
  );
}

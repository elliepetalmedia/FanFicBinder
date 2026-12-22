import { Book } from "lucide-react";
import { Link } from "wouter";
import { KofiButton } from "./KofiButton";
import { SiteNavigation } from "./SiteNavigation";

export function SiteHeader() {
  return (
    <header className="site-header border-b border-border bg-card py-2 md:py-4 lg:sticky lg:top-0 lg:z-10">
      <div className="container mx-auto px-4">
        <div className="grid grid-cols-1 gap-2 md:gap-3 md:grid-cols-[1fr_auto_1fr] md:items-center">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-3">
              <div className="bg-primary/10 p-2 rounded-lg">
                <Book className="w-6 h-6 text-primary" />
              </div>
              <span className="text-2xl font-bold tracking-tight font-serif text-foreground">
                FanFic<span className="text-primary">Binder</span>
              </span>
            </Link>
          </div>
          <div className="justify-self-center">
            <KofiButton />
          </div>
          <SiteNavigation />
        </div>
        <div className="mt-2 md:mt-3 text-sm text-muted-foreground">
          Build your offline reading file, chapter by chapter. No ads. No accounts. Private
        </div>
      </div>
    </header>
  );
}

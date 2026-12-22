import { getCanonicalPath } from "@/lib/publicUrls";
import { cn } from "@/lib/utils";
import { Link, useLocation } from "wouter";

const links = [
  { href: "/tools", label: "Tools" },
  { href: "/guides", label: "Guides" },
  { href: "/faq", label: "FAQ" },
  { href: "/about", label: "About" },
];

export function SiteNavigation() {
  const [location] = useLocation();
  const currentPath = location.replace(/\/+$/, "") || "/";
  return (
    <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm md:gap-x-4 md:gap-y-2 md:justify-end">
      {links.map(({ href, label }) => (
        <Link
          key={href}
          href={getCanonicalPath(href)}
          aria-current={currentPath === href ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center lg:min-h-0 hover:text-primary aria-[current=page]:text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary",
            href === "/tools"
              ? "tools-nav-link rounded-lg border border-primary/45 bg-primary/5 px-2.5 py-1 font-semibold text-foreground"
              : "px-2 lg:px-0 text-muted-foreground",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

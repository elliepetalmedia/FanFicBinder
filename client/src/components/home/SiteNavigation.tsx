import { getCanonicalPath } from "@/lib/publicUrls";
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
    <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm md:justify-self-end">
      {links.map(({ href, label }) => (
        <Link key={href} href={getCanonicalPath(href)} aria-current={currentPath === href ? "page" : undefined} className="text-muted-foreground hover:text-primary aria-[current=page]:text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">
          {label}
        </Link>
      ))}
    </nav>
  );
}

import { BookOpen, Calculator, Sparkles } from "lucide-react";
import { Link } from "wouter";
import type { Tool } from "@/lib/tools";

const icons = { "book-open": BookOpen, calculator: Calculator, sparkles: Sparkles };

export function ToolLinks({ tools }: { tools: readonly Tool[] }) {
  if (tools.length === 0) return null;

  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {tools.map((tool) => {
        const Icon = icons[tool.icon];
        return (
          <li key={tool.id}>
            <Link href={tool.href} className="block h-full rounded-xl border border-border bg-card/70 p-5 transition-colors hover:border-primary/60 hover:bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">
              <Icon aria-hidden="true" className="mb-3 h-6 w-6 text-primary" />
              <h3 className="text-lg font-semibold text-foreground">{tool.name}</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{tool.description}</p>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

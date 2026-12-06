import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";

const DISCLOSURE_KEY = "fanficbinder-disclosure-dismissed";

export function DisclosureBanner() {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    try {
      setIsVisible(localStorage.getItem(DISCLOSURE_KEY) !== "true");
    } catch {
      setIsVisible(true);
    }
  }, []);

  const dismiss = () => {
    try {
      localStorage.setItem(DISCLOSURE_KEY, "true");
    } catch {
      // Non-critical: the notice can still be dismissed for this render.
    }
    setIsVisible(false);
  };

  if (!isVisible) return null;

  return (
    <aside aria-label="Privacy disclosure"
      className="mx-auto my-3 w-[calc(100%-1.5rem)] max-w-3xl rounded-lg border border-border bg-card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground leading-relaxed">
          FanFicBinder uses Google Analytics and offers optional Ko-fi donations. Exports are generated in your browser. Read the{" "}
          <Link href="/privacy/" className="text-primary hover:text-primary/80 font-medium">
            Privacy Policy
          </Link>
          .
        </p>
        <Button type="button" size="sm" onClick={dismiss} className="shrink-0">
          Got it
        </Button>
      </div>
    </aside>
  );
}

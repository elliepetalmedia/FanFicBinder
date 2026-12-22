import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";

const DISCLOSURE_KEY = "fanficbinder-disclosure-dismissed";

export function DisclosureBanner() {
  const [isVisible, setIsVisible] = useState(true);
  const [canDismiss, setCanDismiss] = useState(false);

  useEffect(() => {
    try {
      const dismissed = localStorage.getItem(DISCLOSURE_KEY) === "true";
      document.documentElement.classList.toggle("privacy-disclosure-dismissed", dismissed);
      setIsVisible(!dismissed);
    } catch {
      document.documentElement.classList.remove("privacy-disclosure-dismissed");
      setIsVisible(true);
    } finally {
      // The prerendered control is visible, but cannot accept a tap until React is ready.
      setCanDismiss(true);
    }
  }, []);

  const dismiss = () => {
    if (!canDismiss) return;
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
      className="privacy-disclosure mx-auto my-2 w-[calc(100%-1rem)] max-w-3xl rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-[1_1_12rem] text-sm text-muted-foreground leading-relaxed">
          FanFicBinder uses Google Analytics and offers optional Ko-fi donations. Exports are generated in your browser. Read the{" "}
          <Link href="/privacy/" className="text-primary hover:text-primary/80 font-medium">
            Privacy Policy
          </Link>
          .
        </p>
        <Button type="button" size="sm" onClick={dismiss} disabled={!canDismiss} className="min-h-11 shrink-0">
          Got it
        </Button>
      </div>
    </aside>
  );
}

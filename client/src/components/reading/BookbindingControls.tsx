import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Clipboard, Ruler } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { getCanonicalPath, getCanonicalPageUrl } from "@/lib/publicUrls";
import { formatNumber, parseNumericInput, type NumericInputOptions } from "@/lib/readingCalculator";
import { trackBookbindingEvent, type BookbindingCalculatorId } from "@/lib/bookbindingAnalytics";

export const controlClass = "min-h-11 w-full min-w-0 rounded-md border border-muted-foreground/60 bg-background px-3 py-2 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
export const fieldsClass = "grid min-w-0 gap-4 sm:grid-cols-2";
export const linkClass = "inline-flex min-h-11 items-center gap-1 font-medium text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

export type ResultRow = readonly [label: string, value: string];
export type PlanResult = { rows: readonly ResultRow[]; inputs: readonly ResultRow[]; notes: readonly string[] };

export function useCalculatorActivity(id: BookbindingCalculatorId, ready: boolean, handoffAccepted = false) {
  const started = useRef(false);
  const completed = useRef(false);
  const [engaged, setEngaged] = useState(false);
  const begin = useCallback(() => {
    if (started.current) return;
    started.current = true;
    trackBookbindingEvent("bookbinding_calculator_started", id);
    setEngaged(true);
  }, [id]);
  useEffect(() => {
    if (handoffAccepted) begin();
  }, [begin, handoffAccepted]);
  useEffect(() => {
    if (engaged && ready && !completed.current) {
      completed.current = true;
      trackBookbindingEvent("bookbinding_calculation_completed", id);
    }
  }, [id, engaged, ready]);
  return begin;
}

function parseField(raw: string, options: NumericInputOptions) {
  return parseNumericInput(options.integer ? raw : raw.trim().replace(/^([+-]?)\./, (_, sign: string) => `${sign}0.`), options);
}

export function fieldValue(raw: string, options: NumericInputOptions): number | undefined {
  const parsed = parseField(raw, options);
  if (parsed.error) throw new RangeError(parsed.error);
  return parsed.value ?? undefined;
}

export function tryPlan<T>(evaluate: () => T): { value: T | null; error: string } {
  try {
    return { value: evaluate(), error: "" };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { value: null, error: error.message };
  }
}

export function NumberField({ options, value, onChange, hint, error, maxLength = 30 }: {
  options: NumericInputOptions;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  maxLength?: number | null;
}) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  const validation = touched ? error ?? parseField(value, options).error : null;
  return <div className="grid min-w-0 content-start gap-1.5">
    <label htmlFor={id} className="text-sm font-medium">{options.label}</label>
    <input id={id} className={controlClass} type="text" inputMode={options.integer ? "numeric" : "decimal"}
      value={value} onChange={(event) => onChange(event.target.value)} onBlur={() => setTouched(true)}
      autoComplete="off" maxLength={maxLength ?? undefined} aria-invalid={validation ? true : undefined}
      aria-describedby={[hint && `${id}-hint`, validation && `${id}-error`].filter(Boolean).join(" ") || undefined} />
    {hint && <p id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</p>}
    {validation && <p id={`${id}-error`} className="text-sm font-medium text-red-300">{validation}</p>}
  </div>;
}

export function Choice({ label, value, onChange, children }: {
  label: string; value: string; onChange: (value: string) => void; children: ReactNode;
}) {
  const id = useId();
  return <div className="grid min-w-0 content-start gap-1.5">
    <label htmlFor={id} className="text-sm font-medium">{label}</label>
    <select id={id} className={controlClass} value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
  </div>;
}

export function Advanced({ title, children }: { title: string; children: ReactNode }) {
  return <details className="rounded-lg border border-border px-3">
    <summary className="min-h-11 cursor-pointer py-2.5 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{title}</summary>
    <div className="space-y-4 border-t border-border py-3">{children}</div>
  </details>;
}

export function CalculatorLayout({ heading, editor, children, focusOnTransfer = false }: {
  heading: string; editor: ReactNode; children: ReactNode; focusOnTransfer?: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnTransfer) headingRef.current?.focus();
  }, [focusOnTransfer]);
  return <section aria-label={heading} className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <div className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <h2 ref={headingRef} tabIndex={-1} className="scroll-mt-4 font-serif text-xl font-bold">{heading}</h2>
      {editor}
    </div>
    {children}
  </section>;
}

export function buildBookbindingSummary(title: string, path: string, plan: PlanResult): string {
  return [
    title, "", ...[...plan.inputs, ...plan.rows].map(([label, value]) => `${label}: ${value}`),
    "", ...plan.notes, "", getCanonicalPageUrl(path),
  ].join("\n");
}

export function Results({ title, path, calculator, plan, placeholder, error, children }: {
  title: string;
  path: string;
  calculator: BookbindingCalculatorId;
  plan: PlanResult | null;
  placeholder: string;
  error?: string;
  children?: ReactNode;
}) {
  const summary = plan ? buildBookbindingSummary(title, path, plan) : "";
  const [feedback, setFeedback] = useState<{ summary: string; status: "copied" | "manual" }>();
  const textArea = useRef<HTMLTextAreaElement>(null);
  const copied = feedback?.summary === summary && feedback.status === "copied";
  const manual = feedback?.summary === summary && feedback.status === "manual";
  useEffect(() => {
    if (manual) { textArea.current?.focus(); textArea.current?.select(); }
  }, [manual]);
  async function copy() {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary);
      setFeedback({ summary, status: "copied" });
      trackBookbindingEvent("bookbinding_summary_copied", calculator);
    } catch {
      setFeedback({ summary, status: "manual" });
    }
  }
  return <div className="min-w-0 space-y-4 rounded-xl border border-primary/35 bg-card p-4 sm:p-5">
    <h2 className="flex items-center gap-2 font-serif text-xl font-bold"><Ruler className="size-5 shrink-0 text-primary" aria-hidden="true" />{title}</h2>
    {!plan ? <p role="status" className="break-words text-sm text-muted-foreground">{error || placeholder}</p> : <>
      <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
        {plan.rows.map(([label, value], index) => <div key={label} className={`grid min-w-0 gap-1 px-3 py-2.5 ${index === 0 ? "bg-primary/10" : ""}`}>
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd aria-live={index === 0 ? "polite" : undefined}
            className={`break-words font-semibold tabular-nums ${index === 0 ? "text-2xl text-primary" : "text-base"}`}>{value}</dd>
        </div>)}
      </dl>
      <ul className="list-disc space-y-2 ps-5 text-sm text-muted-foreground">{plan.notes.map((note) => <li key={note}>{note}</li>)}</ul>
      <Button type="button" variant="outline" className="min-h-11" onClick={() => void copy()}><Clipboard aria-hidden="true" /> Copy planning summary</Button>
      <p role="status" className="text-sm">{copied ? "Planning summary copied." : manual ? "Copy the selected planning summary below." : ""}</p>
      {manual && <textarea ref={textArea} aria-label="Planning summary" readOnly value={summary} className={controlClass} rows={8} />}
      {children}
    </>}
  </div>;
}

export function NextCalculator({ path, calculator, children, onActivate }: {
  path: string; calculator: BookbindingCalculatorId; children: ReactNode; onActivate?: () => void;
}) {
  return <Link href={getCanonicalPath(path)} className={linkClass} onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
    trackBookbindingEvent("bookbinding_related_calculator_opened", calculator);
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) onActivate?.();
  }}>{children}<ArrowRight aria-hidden="true" className="size-4 shrink-0" /></Link>;
}

export const whole = (number: number) => formatNumber(number, 0);
export function range(low: number, high: number) {
  return low === high ? whole(low) : `${whole(low)}–${whole(high)}`;
}

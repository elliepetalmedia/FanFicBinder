import { useId } from "react";
import { convertLength, type LengthUnit, type SoftcoverWrapGeometry } from "@/lib/bookbinding";
import { formatFoldOffsets } from "@/lib/bookbindingFormatting";
import { formatNumber } from "@/lib/readingCalculator";

export function SoftcoverWrapDiagram({ wrap, unit }: { wrap: SoftcoverWrapGeometry; unit: LengthUnit }) {
  const id = useId();
  const measure = (valueMm: number) => `${formatNumber(convertLength(valueMm, "mm", unit), 3)} ${unit}`;
  const hasSpine = wrap.spineWidthMm > 0;
  const outer = { x: 26, y: 50, width: 402, height: 184 };
  const inset = wrap.bleedMm > 0 ? 13 : 0;
  const trim = { x: outer.x + inset, y: outer.y + inset, width: outer.width - 2 * inset, height: outer.height - 2 * inset };
  const spineWidth = hasSpine ? 64 : 0;
  const panelWidth = (trim.width - spineWidth) / 2;
  const firstFold = trim.x + panelWidth;
  const secondFold = firstFold + spineWidth;
  const centerY = trim.y + trim.height / 2;
  const width = measure(wrap.artworkWidthMm);
  const height = measure(wrap.artworkHeightMm);
  const foldOffsets = formatFoldOffsets(wrap, unit);
  const safe = wrap.safeInsetMm > 0;

  return <figure className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-5">
    <svg viewBox="0 0 480 266" role="img" aria-labelledby={`${id}-title ${id}-description`}
      className="mx-auto block h-auto w-full max-w-xl font-sans">
      <title id={`${id}-title`}>Softcover wrap diagram</title>
      <desc id={`${id}-description`}>
        Back cover, {hasSpine ? "spine, " : "single fold, "}and front cover from left to right. Artwork measures {width} by {height}.
        Fold {hasSpine ? "positions" : "position"} measured from the left edge of the artwork: {foldOffsets}.
      </desc>
      <g aria-hidden="true">
        <rect {...outer} className="fill-primary/20 stroke-primary" strokeWidth="2" />
        <rect {...trim} className="fill-background stroke-foreground" strokeWidth="2" strokeDasharray="5 3" />
        {hasSpine && <rect x={firstFold} y={trim.y} width={spineWidth} height={trim.height} className="fill-primary/15" />}
        {safe && [trim.x, secondFold].map((x) => <rect key={x} x={x + 16} y={trim.y + 19} width={panelWidth - 32} height={trim.height - 38}
          className="fill-none stroke-teal-300" strokeWidth="2" strokeDasharray="4 5" />)}
        {(hasSpine ? [firstFold, secondFold] : [firstFold]).map((x) => <line key={x} x1={x} x2={x} y1={trim.y} y2={trim.y + trim.height}
          className="stroke-primary" strokeWidth="2" />)}
        <g className="fill-foreground" textAnchor="middle" fontSize="19" fontWeight="600">
          <text x={trim.x + panelWidth / 2} y={centerY + 6}>Back cover</text>
          {hasSpine && <text x={firstFold + spineWidth / 2} y={centerY + 6}>Spine</text>}
          <text x={secondFold + panelWidth / 2} y={centerY + 6}>Front cover</text>
        </g>
        <path d={`M ${outer.x} 31 h ${outer.width} M ${outer.x} 23 v 16 M ${outer.x + outer.width} 23 v 16
          M 450 ${outer.y} v ${outer.height} M 442 ${outer.y} h 16 M 442 ${outer.y + outer.height} h 16`}
          fill="none" className="stroke-muted-foreground" strokeWidth="2" />
        <g textAnchor="middle" className="fill-foreground" fontSize="18">
          <text x={outer.x + outer.width / 2} y="19">{width}</text>
          <text transform={`translate(475 ${outer.y + outer.height / 2}) rotate(-90)`}>{height}</text>
        </g>
        <text y="258" x={outer.x + outer.width / 2} textAnchor="middle" fontSize="16" className="fill-muted-foreground">Artwork dimensions</text>
      </g>
    </svg>
    <figcaption className="space-y-2 text-sm text-muted-foreground">
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        <li className="flex items-center gap-2"><span aria-hidden="true" className="inline-block w-5 border-t-2 border-dashed border-foreground" />Trim boundary</li>
        <li className="flex items-center gap-2"><span aria-hidden="true" className="inline-block w-5 border-t-2 border-primary" />Fold {hasSpine ? "positions" : "position"}</li>
        {wrap.bleedMm > 0 && <li className="flex items-center gap-2"><span aria-hidden="true" className="inline-block size-4 border border-primary bg-primary/20" />Outer bleed</li>}
        {safe && <li className="flex items-center gap-2"><span aria-hidden="true" className="inline-block w-5 border-t-2 border-dashed border-teal-300" />Face safe areas</li>}
      </ul>
      <p>Schematic drawing. Read the labeled dimensions and fold measurements for planning, and confirm them with your printer.</p>
    </figcaption>
  </figure>;
}

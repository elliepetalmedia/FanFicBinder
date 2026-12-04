import { convertLength, type LengthUnit, type SoftcoverWrapGeometry } from "./bookbinding";
import { formatNumber } from "./readingCalculator";

const MAX_FOLD_OFFSET_DECIMALS = 6;

type FoldOffsetOrigin = "artwork" | "trim";

/** Format displayed fold offsets consistently while keeping thin spines distinguishable. */
export function formatFoldOffsets(
  wrap: Pick<SoftcoverWrapGeometry, "foldPositionsMm" | "spineWidthMm" | "bleedMm">,
  unit: LengthUnit,
  origin: FoldOffsetOrigin = "artwork",
): string {
  const originOffsetMm = origin === "trim" ? wrap.bleedMm : 0;
  const positionsMm = wrap.spineWidthMm > 0
    ? wrap.foldPositionsMm
    : [wrap.foldPositionsMm[0]];
  const gapInUnit = wrap.spineWidthMm > 0
    ? convertLength(wrap.spineWidthMm, "mm", unit)
    : 0;
  const decimals = gapInUnit > 0
    ? Math.min(MAX_FOLD_OFFSET_DECIMALS, Math.max(3, Math.ceil(-Math.log10(gapInUnit))))
    : 3;
  const values = positionsMm.map((positionMm) =>
    `${formatNumber(convertLength(positionMm - originOffsetMm, "mm", unit), decimals)} ${unit}`
  );

  if (values.length === 1) return values[0];
  const formatted = `${values[0]} and ${values[1]}`;
  if (values[0] !== values[1]) return formatted;

  const displayPrecision = formatNumber(10 ** -MAX_FOLD_OFFSET_DECIMALS, MAX_FOLD_OFFSET_DECIMALS);
  return `${formatted}. The fold separation is below the displayed precision of ${displayPrecision} ${unit}`;
}

/** Split recap text into whole grapheme clusters for counting and card wrapping. */
export function splitRecapGraphemes(value: string): string[] {
  if (typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    return Array.from(segmenter.segment(value), (part) => part.segment);
  }

  const codePoints = Array.from(value);
  if (codePoints.length === 0) return [];

  const marks = new RegExp("\\p{Mark}", "u");
  const clusters: string[] = [];
  let cluster = "";
  let joinNext = false;
  let regionalIndicatorsInRun = 0;

  for (const character of codePoints) {
    const point = character.codePointAt(0) ?? 0;
    const regionalIndicator = point >= 0x1f1e6 && point <= 0x1f1ff;
    const extend = marks.test(character)
      || point === 0x200c
      || (point >= 0xfe00 && point <= 0xfe0f)
      || (point >= 0xe0100 && point <= 0xe01ef)
      || (point >= 0x1f3fb && point <= 0x1f3ff)
      || (point >= 0xe0020 && point <= 0xe007f);
    const isJoiner = point === 0x200d;
    const joinsPrevious = !cluster || extend || isJoiner || joinNext
      || (regionalIndicator && regionalIndicatorsInRun % 2 === 1);

    if (joinsPrevious) cluster += character;
    else {
      clusters.push(cluster);
      cluster = character;
    }
    joinNext = isJoiner;
    regionalIndicatorsInRun = regionalIndicator ? regionalIndicatorsInRun + 1 : 0;
  }

  clusters.push(cluster);
  return clusters;
}

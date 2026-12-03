import assert from "node:assert/strict";
import { formatInspectionSummary, type EpubInspection } from "../client/src/lib/epubInspectionResult";

export function runEpubSummaryTests() {
  const result: EpubInspection = {
    version: "3.0", fileBytes: 1024, words: 12, partial: true, titles: ["Private title"],
    creators: ["Private creator"], metadata: [{ label: "Identifier", values: ["Private identifier"] }],
    extensions: [], unknownMetadata: 0, structure: [{ label: "Package location", values: ["Private folder"] }],
    documents: [{ title: "Private document title", position: 1, words: 12, included: true }],
    warnings: ["Private note"],
  };
  const defaults = { title: false, metadata: false, structure: false, link: false };
  const summary = formatInspectionSummary(result, defaults, ["Estimated reading time: 3 seconds"]);
  assert.doesNotMatch(summary, /Private|https:/);
  assert.match(summary, /Partial estimated word count: 12/);
  assert.match(summary, /Counted content documents: 1/);
  assert.match(summary, /Estimated reading time: 3 seconds/);
  const detailed = formatInspectionSummary(result, { title: true, metadata: true, structure: true, link: true }, []);
  assert.match(detailed, /Private title/);
  assert.match(detailed, /Private creator/);
  assert.match(detailed, /Private identifier/);
  assert.match(detailed, /Private folder/);
  assert.match(detailed, /https:\/\/fanficbinder\.com\/tools\/epub-inspector\/$/);
  assert.doesNotMatch(detailed, /Private document title|Private note/);
  assert.match(formatInspectionSummary({ ...result, words: null }, defaults, []), /Word count: unavailable/);
}

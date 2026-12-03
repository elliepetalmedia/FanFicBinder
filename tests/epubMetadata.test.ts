import assert from "node:assert/strict";
import {
  isValidEpubLanguageTag,
  isValidEpubPublicationDate,
  isValidEpubSeriesPosition,
} from "../client/src/lib/epubMetadata";

export function runEpubMetadataValidationTests() {
  for (const tag of ["en", "en-GB", "zh-Hant", "en-x-private", "i-klingon", "EN-gb"] as const) {
    assert.equal(isValidEpubLanguageTag(tag), true, `${tag} should be accepted`);
  }
  for (const tag of ["", "englishxx", "en--GB", "en-12", "en-abcde-abcde"] as const) {
    assert.equal(isValidEpubLanguageTag(tag), false, `${tag} should be rejected`);
  }

  for (const date of ["", "2024", "2024-02", "2024-02-29", "2023-12-31", "2024-02-29T23:59:59Z", "2024-02-29T23:59:59-08:00"] as const) {
    assert.equal(isValidEpubPublicationDate(date), true, `${date} should be accepted`);
  }
  for (const date of ["2023-02-29", "2024-13", "2024-04-31", "2024-01-01T24:00:00Z", "2024-01-01T00:00:00+14:01", "yesterday"] as const) {
    assert.equal(isValidEpubPublicationDate(date), false, `${date} should be rejected`);
  }

  for (const position of ["", "0.5", "1", "2.5", "100.25"] as const) {
    assert.equal(isValidEpubSeriesPosition(position), true, `${position} should be accepted`);
  }
  for (const position of ["0", "-1", "2.", ".5", "1e2", "NaN"] as const) {
    assert.equal(isValidEpubSeriesPosition(position), false, `${position} should be rejected`);
  }
}

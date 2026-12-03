import assert from "node:assert/strict";
import {
  buildRecommendation,
  buildRecommendationText,
  EMPTY_RECOMMENDATION,
  EXAMPLE_RECOMMENDATIONS,
  getRecommendationCardContent,
  visibleRecommendation,
  visibilityDefaults,
} from "../client/src/lib/recommendation";

export function runRecommendationTests() {
  const blank = buildRecommendation(EMPTY_RECOMMENDATION);
  assert.equal(blank.model, null);
  assert.ok(blank.errors.title);

  const titleOnly = buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "A story" });
  assert.ok(titleOnly.model);
  assert.equal(titleOnly.model.author, undefined);
  assert.equal(titleOnly.model.status, undefined);
  assert.equal(titleOnly.model.url, undefined);
  assert.equal(visibilityDefaults().url, false);
  assert.equal(visibilityDefaults().warnings, true);

  const populated = buildRecommendation({
    ...EMPTY_RECOMMENDATION,
    title: "The Midnight Library",
    author: "ExampleAuthor",
    fandom: "Example fandom",
    pairing: "A / B",
    source: "Example Archive",
    url: "https://archive.example/story/1",
    words: "120000",
    chapters: "12",
    status: "complete",
    rating: "Teen audiences",
    warningMode: "custom",
    warnings: ["Graphic violence"],
    warningCustom: "Temporary peril",
    tags: ["Slow burn", "found family", "slow burn"],
    review: "A *wonderful* story [read it]",
    personalRating: "4.5/5",
  }, { estimates: true, url: true });
  assert.ok(populated.model);
  assert.equal(populated.model.estimates?.wpm, 250);
  assert.equal(populated.model.estimates?.readingTime, "about 8 hours");
  assert.equal(populated.model.estimates?.pages, "400–480");
  assert.equal(populated.model.estimates?.referenceNovels, "1.5");
  assert.deepEqual(populated.model.tags, ["Slow burn", "found family"]);
  const content = getRecommendationCardContent(populated.model);
  assert.equal(content.title, "The Midnight Library");
  assert.equal(content.author, "ExampleAuthor");
  assert.equal(content.sourceUrl, "https://archive.example/story/1");
  assert.ok(content.details.some((item) => item.label === "Warnings" && item.value.includes("Temporary peril")));
  assert.ok(content.details.some((item) => item.label === "Estimated reading time" && item.value === "about 8 hours at 250 WPM"));
  const hiddenCard = getRecommendationCardContent({ ...populated.model, visibility: {
    ...populated.model.visibility, author: false, url: false, warnings: false, review: false, tags: false,
  } });
  assert.equal(hiddenCard.author, undefined);
  assert.equal(hiddenCard.sourceUrl, undefined);
  assert.equal(hiddenCard.review, undefined);
  assert.deepEqual(hiddenCard.badges, []);
  assert.ok(hiddenCard.details.every(({ label }) => label !== "Warnings"));

  const excluded = buildRecommendationText(visibleRecommendation({ ...populated.model, visibility: {
    ...populated.model.visibility, author: false, url: false, warnings: false, review: false, tags: false,
    personalRating: false, estimates: false,
  } }), "plain");
  assert.doesNotMatch(excluded, /ExampleAuthor|archive\.example|Graphic violence|Temporary peril|wonderful|Slow burn|4\.5|Estimated reading/);

  const markdown = buildRecommendationText(populated.model, "markdown");
  assert.match(markdown, /# The Midnight Library/);
  assert.match(markdown, /\\\*wonderful\\\*/);
  assert.match(markdown, /\[Read the original\]\(<https:\/\/archive\.example\/story\/1>\)/);
  assert.match(markdown, /Create your own recommendation card: https:\/\/fanficbinder\.com\/tools\/fanfiction-recommendation-card\/$/);

  for (const url of ["javascript:alert(1)", "data:text/html,hello", "https://user:pass@example.com/story",
    "https://@example.com/story", "https:///example.com/story", "https://example.com\\story",
    "https://example.com/%oops", "not a URL"]) {
    assert.ok(buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", url }).errors.url, url);
  }
  assert.ok(buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", url: "http://example.com/story" }).model);
  assert.ok(buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", words: "-1" }).errors.words);
  assert.ok(buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", chapters: "1000001" }).errors.chapters);
  assert.ok(buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", personalRating: "8/5" }).errors.personalRating);
  assert.ok(buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "<script>alert(1)</script>" }).model);
  const unsafeReview = buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", review: "<script>alert(1)</script> & stars" });
  assert.ok(unsafeReview.model);
  assert.match(buildRecommendationText(unsafeReview.model, "markdown"), /&lt;script&gt;/);
  assert.match(buildRecommendationText(unsafeReview.model, "markdown"), /&amp; stars/);

  const warnings = buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", warningMode: "none" });
  assert.ok(warnings.model);
  assert.equal(getRecommendationCardContent(warnings.model).details.find((item) => item.label === "Warnings")?.value, "No warnings apply");
  const noWarningsEntered = buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", warningMode: "unspecified" });
  assert.ok(noWarningsEntered.model);
  assert.deepEqual(getRecommendationCardContent(noWarningsEntered.model).details, [
    { label: "Warnings", value: "No warning information entered" },
  ]);
  const unknownStatus = buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", status: "unknown" });
  assert.ok(unknownStatus.model);
  assert.equal(getRecommendationCardContent(unknownStatus.model).details[0]?.value, "Unknown");
  const customRating = buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", rating: "custom", ratingCustom: "Teen and up" });
  assert.equal(customRating.model?.rating, "Teen and up");
  assert.ok(buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story", warningMode: "custom" }).errors.warningCustom);

  const fixture = buildRecommendation(EXAMPLE_RECOMMENDATIONS[0]);
  assert.ok(fixture.model);
  assert.match(fixture.model.title, /Cartographer/);
  assert.equal(fixture.model.attributionReminder, false);
  assert.equal(buildRecommendation({ ...EMPTY_RECOMMENDATION, title: "Story" }).model?.attributionReminder, true);

  return "Recommendation tests passed.";
}

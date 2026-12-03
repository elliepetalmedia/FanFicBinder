import { Link } from "wouter";
import { PublicSection } from "@/components/public/PublicPageShell";
import {
  calculateReading,
  DEFAULT_DAILY_MINUTES,
  DEFAULT_READING_WPM,
  formatDuration,
  formatNumber,
} from "@/lib/readingCalculator";

const referenceWordCounts = [
  1_000,
  5_000,
  10_000,
  25_000,
  50_000,
  100_000,
  250_000,
  500_000,
  1_000_000,
];

const referenceRows = referenceWordCounts.map((words) => ({
  ...calculateReading({
    words,
    readingWpm: DEFAULT_READING_WPM,
    dailyMinutes: DEFAULT_DAILY_MINUTES,
  }),
}));

const example100k = calculateReading({
  words: 100_000,
  readingWpm: DEFAULT_READING_WPM,
  dailyMinutes: DEFAULT_DAILY_MINUTES,
});
const example50k = calculateReading({
  words: 50_000,
  readingWpm: DEFAULT_READING_WPM,
  dailyMinutes: DEFAULT_DAILY_MINUTES,
});

export function ReadingCalculatorGuide() {
  return (
    <>
      <PublicSection title="How to estimate a fanfiction's reading time">
        <p>
          Enter the story's word count to see an estimated reading time, a range of printed pages, and a suggested daily pace. You can add an optional chapter count to estimate the average length and reading time per chapter. The calculator works from the numbers you enter; it does not look up stories or require a title, account, file, or story link.
        </p>
        <p>
          At the default estimate of {DEFAULT_READING_WPM} words per minute, {formatNumber(example100k.readingMinutes)} minutes of reading covers 100,000 words: {formatDuration(example100k.readingMinutes)}. At {DEFAULT_DAILY_MINUTES} minutes per day, that is about {example100k.readingDays} days. Your pace may differ, so adjust the reading speed and daily time to fit your own routine.
        </p>
      </PublicSection>

      <PublicSection title="Word count to estimated reading time and pages">
        <p>
          These examples use {DEFAULT_READING_WPM} words per minute and round page estimates up to whole pages. They are estimates for comparison, not a prediction of how long a particular reader will take or how a specific EPUB will paginate.
        </p>
        <div className="w-full">
          <table className="w-full table-fixed border-collapse text-left text-sm">
            <caption className="sr-only">Estimated reading time and printed page range by word count at 250 words per minute</caption>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="w-[34%] py-2 pr-2 font-semibold">Words</th>
                <th scope="col" className="w-[33%] px-1 py-2 font-semibold">Reading time</th>
                <th scope="col" className="w-[33%] py-2 pl-2 font-semibold">Printed pages</th>
              </tr>
            </thead>
            <tbody>
              {referenceRows.map((row) => (
                <tr key={row.words} className="border-b border-border/70 last:border-0">
                  <th scope="row" className="break-words py-2 pr-2 font-medium tabular-nums">{formatNumber(row.words)}</th>
                  <td className="break-words px-1 py-2 tabular-nums">{formatDuration(row.readingMinutes)}</td>
                  <td className="break-words py-2 pl-2 tabular-nums">{formatNumber(row.pagesMin)}–{formatNumber(row.pagesMax)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-muted-foreground">
          Printed-page estimates assume 250–300 words per page. The range and the reference novel length of 80,000 words are illustrative assumptions, not universal publishing standards. Actual pages vary with trim size, typography, line spacing, margins, and other layout choices. Ebook pages can also change with the reader's screen and font settings.
        </p>
      </PublicSection>

      <PublicSection title="What the calculator measures">
        <ul className="list-disc space-y-2 pl-6">
          <li><strong>Reading time:</strong> word count divided by your selected reading speed.</li>
          <li><strong>Printed pages:</strong> word count divided by 300 and 250 words per page; both estimates round upward.</li>
          <li><strong>Reference novels:</strong> word count divided by an illustrative 80,000-word benchmark.</li>
          <li><strong>Reading days:</strong> estimated reading minutes divided by your daily reading time, rounded up to a whole day.</li>
          <li><strong>Chapter averages:</strong> total words and reading time divided by the chapter count you enter. Chapters vary, so averages do not predict an individual chapter.</li>
          <li><strong>Progress:</strong> total words minus words read, or total words multiplied by the uncompleted percentage. Remaining time uses your reading speed; remaining days round up using your daily time.</li>
          <li><strong>Deadlines:</strong> remaining words and reading minutes divided by the number of days available. Approximate chapters per day use the average chapter length.</li>
          <li><strong>Listening:</strong> word count ÷ (narration words per minute × playback-speed multiplier). The illustrative starting point is 150 WPM at 1×.</li>
        </ul>
        <p>
          A duration expressed in days means 24 hours of reading or listening time per day. Scheduled reading days instead use the daily minutes you select. Displayed durations are rounded to the nearest minute, with seconds shown for short works; calculations retain full precision.
        </p>
        <p>
          Reading speed presets are convenient starting points, not tested personal measurements or a ranking. Choose a pace that feels comfortable and change it whenever you like.
        </p>
      </PublicSection>

      <PublicSection title="Frequently asked questions">
        <div className="space-y-5">
          <div>
            <h3 className="font-semibold text-foreground">How long does it take to read 100,000 words?</h3>
            <p>At 250 words per minute, 100,000 words take an estimated {example100k.readingMinutes} minutes, or {formatDuration(example100k.readingMinutes)}. At 30 minutes each day, that is about {example100k.readingDays} days of reading.</p>
          </div>
          <div>
            <h3 className="font-semibold text-foreground">How many printed pages is a 50,000-word fanfic?</h3>
            <p>Using the illustrative range of 250–300 words per printed page, 50,000 words is about {formatNumber(example50k.pagesMin)}–{formatNumber(example50k.pagesMax)} pages. The layout of a particular book can change the actual count.</p>
          </div>
          <div>
            <h3 className="font-semibold text-foreground">How does reading speed affect the estimate?</h3>
            <p>For the same word count, a higher words-per-minute setting produces a shorter estimated time. Presets are general starting points; use a speed that reflects your comfortable pace.</p>
          </div>
          <div>
            <h3 className="font-semibold text-foreground">How can I estimate the time to finish an AO3 story?</h3>
            <p>Enter the word count shown on the story page. FanFicBinder is independent and not affiliated with Archive of Our Own (AO3); this calculator does not retrieve AO3 pages or story metadata. You can use the same estimate for stories from other sites.</p>
          </div>
          <div>
            <h3 className="font-semibold text-foreground">Why does the printed-page estimate vary?</h3>
            <p>Page count depends on book dimensions, font and type size, line spacing, margins, chapter breaks, and other layout choices. The estimate gives a rough range from word count alone.</p>
          </div>
          <div>
            <h3 className="font-semibold text-foreground">How is listening time different from reading time?</h3>
            <p>Listening time uses an estimated narration speed and a playback-speed multiplier, while reading time uses your reading speed. Real narration includes pauses and expressive pacing. This calculator estimates time only; it does not create audio or an audiobook. Learn about exporting a text file for compatible read-aloud tools in our <Link href="/guides/reader-mode-html/" className="text-primary underline underline-offset-4">Reader Mode guide</Link>.</p>
          </div>
          <div>
            <h3 className="font-semibold text-foreground">How can I estimate the reading time for a series?</h3>
            <p>Add the word counts of the stories or volumes to get a combined estimate, or use the calculator's multiple-story option. The total is equivalent to calculating one story with the same combined word count; no story names or links are needed.</p>
          </div>
        </div>
      </PublicSection>

      <PublicSection title="Reading guides and tools">
        <p>
          See <Link href="/guides/read-fanfiction-offline/" className="text-primary underline underline-offset-4">how to read fanfiction offline</Link>, or browse the other available tools in the <Link href="/tools/" className="text-primary underline underline-offset-4">Tools directory</Link>.
        </p>
      </PublicSection>
    </>
  );
}

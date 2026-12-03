import { Link } from "wouter";
import { PublicSection } from "@/components/public/PublicPageShell";

export function RecapGuide() {
  return <>
    <PublicSection title="Your reading year, month, or moment">
      <p>Fanfiction Wrapped turns the reading records you choose to enter into a personal recap card. Use a calendar year, a month, a custom date range, or your all-time totals. You do not need an account, a reading tracker, or a complete record: one meaningful statistic is enough.</p>
      <ol className="list-decimal pl-6 space-y-2">
        <li>Choose your reading period and enter the statistics you know. Leave unknown fields blank; enter zero only when you mean zero.</li>
        <li>Select up to eight statistics, a visual theme, and a square or vertical card. Generate your preview and review its text alternative.</li>
        <li>Download the PNG, copy the text, or open your device’s share sheet. Nothing is posted automatically.</li>
      </ol>
      <p>Try the clearly marked example before entering your own history. The example is a separate mode and never fills or merges with your personal draft.</p>
    </PublicSection>
    <PublicSection title="What can go on a fanfic recap card?">
      <p>Show stories finished, words or chapters read, fandoms explored, a favorite fandom, pairing, or trope, or your longest completed story. Optional comparisons include reference novels, estimated printed pages, estimated reading time, period averages, and a factual milestone.</p>
      <p>For example, an entered total of 8,400,000 words equals 105 reference novels of 80,000 words, and an estimated 560 hours at 250 words per minute. A 120,000-word total gives an estimated 400–480 printed pages. These illustrate the formulas; they are not your statistics.</p>
      <p>The four original designs are Dark Academia, Romantic Fantasy, Minimalist Literary, and Celestial. Each includes a small FanFicBinder credit so another reader can find the tool. Cards use local system fonts and original procedural artwork, without fandom artwork or remote rendering.</p>
    </PublicSection>
    <PublicSection title="Get your numbers from records you control">
      <p>Use your own reading notes or manually review the word counts on stories you actually read. Count only words you read during the chosen period. Downloading, bookmarking, or archiving a story does not establish that you read or finished it.</p>
      <p>This is not an AO3 history importer. It never signs in to AO3, reads bookmarks, or retrieves a reading history. FanFicBinder is independent and is not affiliated with Archive of Our Own (AO3), Spotify, or another reading service.</p>
      <p>Enter aggregate totals directly. This tool does not provide a permanent reading tracker or automatically combine individual story records.</p>
    </PublicSection>
    <PublicSection title="Estimates and population assumptions">
      <ul className="list-disc pl-6 space-y-2">
        <li>Reference novels = words read ÷ 80,000. This is an illustrative comparison, not a universal novel length.</li>
        <li>Estimated reading time = words read ÷ your words-per-minute setting. The starting assumption is 250 WPM; the result is not measured reading activity.</li>
        <li>Printed pages range from words ÷ 300 to words ÷ 250, rounded up. Book dimensions, typography, spacing, and margins affect actual page counts.</li>
        <li>Average completed-story length is available only if you confirm that the words belong exclusively to the completed stories counted. Otherwise that average is omitted.</li>
        <li>Period averages use the entire selected period, including leap days. They do not imply daily reading, and a current year or month includes its remaining days. All-time totals have no frequency estimate.</li>
      </ul>
      <p>For progress, deadlines, or listening estimates, use the <Link href="/tools/reading-calculator/" className="text-primary underline underline-offset-4">Fanfiction Reading Calculator</Link>. No personal statistics move between tools automatically.</p>
    </PublicSection>
    <PublicSection title="You choose what leaves your device">
      <p>Inputs and generated images stay in temporary browser memory. They are not saved as drafts, uploaded, placed in URLs, or included in analytics. Reloading or leaving the page clears this draft. A download or explicit native share is your choice.</p>
      <p>Review both the card and copied text before sharing. You can omit any statistic, including fandoms, pairings, and tropes. Derived comparisons can also reveal information about the totals used to calculate them.</p>
      <p>Standard site analytics and the optional Ko-fi button remain governed by the <Link href="/privacy/" className="text-primary underline underline-offset-4">privacy policy</Link>. Recap interaction events contain only fixed event names and sanitized page metadata.</p>
      <p>Browse the <Link href="/tools/" className="text-primary underline underline-offset-4">Tools directory</Link>, or <Link href="/" className="text-primary underline underline-offset-4">create an EPUB with the converter</Link>.</p>
    </PublicSection>
  </>;
}

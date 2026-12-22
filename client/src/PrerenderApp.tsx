import { Suspense } from "react";
import { Router as WouterRouter, Switch, Route } from "wouter";
import { AppProviders } from "./AppProviders";
import Home from "@/pages/Home";
import About from "@/pages/about";
import Contact from "@/pages/contact";
import Privacy from "@/pages/privacy";
import FAQ from "@/pages/faq";
import GuidesHub from "@/pages/guides";
import Tools from "@/pages/tools";
import ReadingCalculator from "@/pages/reading-calculator";
import { BookbindingCalculators, WordCountToPages, BookbindingSignatureCalculator, BookSpineCalculator, BookCoverSizeCalculator } from "@/pages/bookbinding-calculators";
import FanfictionWrapped from "@/pages/fanfiction-wrapped";
import RecommendationCard from "@/pages/fanfiction-recommendation-card";
import EpubInspector from "@/pages/epub-inspector";
import EpubMetadataEditor from "@/pages/epub-metadata-editor";
import EpubCoverChanger from "@/pages/epub-cover-changer";
import CoverStudio from "@/pages/cover-studio";
import WebFictionToEpubGuide from "@/pages/guides/web-fiction-to-epub";
import FanfictionToEpubGuide from "@/pages/guides/fanfiction-to-epub";
import WebSerialToEpubGuide from "@/pages/guides/web-serial-to-epub";
import Ao3ToEpubGuide from "@/pages/guides/ao3-to-epub";
import RoyalRoadToEpubGuide from "@/pages/guides/royal-road-to-epub";
import ReaderModeHtmlGuide from "@/pages/guides/reader-mode-html";
import ReadFanfictionOfflineGuide from "@/pages/guides/read-fanfiction-offline";
import SaveWebFictionForEreaderGuide from "@/pages/guides/save-web-fiction-for-ereader";
import SendEpubToKindleGuide from "@/pages/guides/send-epub-to-kindle";
import EpubToEreaderGuide from "@/pages/guides/epub-to-ereader";
import WhenUrlFetchingFailsGuide from "@/pages/guides/when-url-fetching-fails";
import ManualEntryForBlockedSitesGuide from "@/pages/guides/manual-entry-for-blocked-sites";
import ReadablePageRequirementsGuide from "@/pages/guides/readable-page-requirements";

export function PrerenderApp({ path }: { path: string }) {
  return (
    <WouterRouter ssrPath={path}>
      {/* Prerender every provider, including the visible disclosure, inside the SSR router. */}
      <AppProviders>
        {path === "/" ? <Home /> : (
          <Suspense fallback={null}>
            <Switch>
            <Route path="/about" component={About} />
            <Route path="/contact" component={Contact} />
            <Route path="/privacy" component={Privacy} />
            <Route path="/faq" component={FAQ} />
            <Route path="/guides" component={GuidesHub} />
            <Route path="/tools" component={Tools} />
            <Route path="/tools/reading-calculator" component={ReadingCalculator} />
            <Route path="/tools/bookbinding-calculators" component={BookbindingCalculators} />
            <Route path="/tools/word-count-to-pages" component={WordCountToPages} />
            <Route path="/tools/bookbinding-signature-calculator" component={BookbindingSignatureCalculator} />
            <Route path="/tools/book-spine-calculator" component={BookSpineCalculator} />
            <Route path="/tools/book-cover-size-calculator" component={BookCoverSizeCalculator} />
            <Route path="/tools/fanfiction-wrapped" component={FanfictionWrapped} />
            <Route path="/tools/fanfiction-recommendation-card" component={RecommendationCard} />
            <Route path="/tools/epub-inspector" component={EpubInspector} />
            <Route path="/tools/epub-metadata-editor" component={EpubMetadataEditor} />
            <Route path="/tools/epub-cover-changer" component={EpubCoverChanger} />
            <Route path="/tools/cover-studio" component={CoverStudio} />
            <Route path="/guides/web-fiction-to-epub" component={WebFictionToEpubGuide} />
            <Route path="/guides/fanfiction-to-epub" component={FanfictionToEpubGuide} />
            <Route path="/guides/web-serial-to-epub" component={WebSerialToEpubGuide} />
            <Route path="/guides/ao3-to-epub" component={Ao3ToEpubGuide} />
            <Route path="/guides/royal-road-to-epub" component={RoyalRoadToEpubGuide} />
            <Route path="/guides/reader-mode-html" component={ReaderModeHtmlGuide} />
            <Route path="/guides/read-fanfiction-offline" component={ReadFanfictionOfflineGuide} />
            <Route path="/guides/save-web-fiction-for-ereader" component={SaveWebFictionForEreaderGuide} />
            <Route path="/guides/send-epub-to-kindle" component={SendEpubToKindleGuide} />
            <Route path="/guides/epub-to-ereader" component={EpubToEreaderGuide} />
            <Route path="/guides/when-url-fetching-fails" component={WhenUrlFetchingFailsGuide} />
            <Route path="/guides/manual-entry-for-blocked-sites" component={ManualEntryForBlockedSitesGuide} />
            <Route path="/guides/readable-page-requirements" component={ReadablePageRequirementsGuide} />
            </Switch>
          </Suspense>
        )}
      </AppProviders>
    </WouterRouter>
  );
}

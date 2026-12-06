import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { Link, Switch, Route, useLocation, useRoute } from "wouter";
import { AppProviders } from "./AppProviders";
import Home from "@/pages/Home";

const NotFound = lazy(() => import("@/pages/not-found"));
const About = lazy(() => import("@/pages/about"));
const Contact = lazy(() => import("@/pages/contact"));
const Privacy = lazy(() => import("@/pages/privacy"));
const FAQ = lazy(() => import("@/pages/faq"));
const GuidesHub = lazy(() => import("@/pages/guides"));
const Tools = lazy(() => import("@/pages/tools"));
const ReadingCalculator = lazy(() => import("@/pages/reading-calculator"));
const BookbindingCalculators = lazy(() => import("@/pages/bookbinding-calculators").then(({ BookbindingCalculators }) => ({ default: BookbindingCalculators })));
const WordCountToPages = lazy(() => import("@/pages/bookbinding-calculators").then(({ WordCountToPages }) => ({ default: WordCountToPages })));
const BookbindingSignatureCalculator = lazy(() => import("@/pages/bookbinding-calculators").then(({ BookbindingSignatureCalculator }) => ({ default: BookbindingSignatureCalculator })));
const BookSpineCalculator = lazy(() => import("@/pages/bookbinding-calculators").then(({ BookSpineCalculator }) => ({ default: BookSpineCalculator })));
const BookCoverSizeCalculator = lazy(() => import("@/pages/bookbinding-calculators").then(({ BookCoverSizeCalculator }) => ({ default: BookCoverSizeCalculator })));
const FanfictionWrapped = lazy(() => import("@/pages/fanfiction-wrapped"));
const RecommendationCard = lazy(() => import("@/pages/fanfiction-recommendation-card"));
const EpubInspector = lazy(() => import("@/pages/epub-inspector"));
const EpubMetadataEditor = lazy(() => import("@/pages/epub-metadata-editor"));
const EpubCoverChanger = lazy(() => import("@/pages/epub-cover-changer"));
const CoverStudio = lazy(() => import("@/pages/cover-studio"));
const WebFictionToEpubGuide = lazy(() => import("@/pages/guides/web-fiction-to-epub"));
const FanfictionToEpubGuide = lazy(() => import("@/pages/guides/fanfiction-to-epub"));
const WebSerialToEpubGuide = lazy(() => import("@/pages/guides/web-serial-to-epub"));
const Ao3ToEpubGuide = lazy(() => import("@/pages/guides/ao3-to-epub"));
const RoyalRoadToEpubGuide = lazy(() => import("@/pages/guides/royal-road-to-epub"));
const ReaderModeHtmlGuide = lazy(() => import("@/pages/guides/reader-mode-html"));
const ReadFanfictionOfflineGuide = lazy(() => import("@/pages/guides/read-fanfiction-offline"));
const SaveWebFictionForEreaderGuide = lazy(() => import("@/pages/guides/save-web-fiction-for-ereader"));
const SendEpubToKindleGuide = lazy(() => import("@/pages/guides/send-epub-to-kindle"));
const EpubToEreaderGuide = lazy(() => import("@/pages/guides/epub-to-ereader"));
const WhenUrlFetchingFailsGuide = lazy(() => import("@/pages/guides/when-url-fetching-fails"));
const ManualEntryForBlockedSitesGuide = lazy(() => import("@/pages/guides/manual-entry-for-blocked-sites"));
const ReadablePageRequirementsGuide = lazy(() => import("@/pages/guides/readable-page-requirements"));

function RouteFallback() {
  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center px-4">
      <p className="text-sm text-muted-foreground">Loading page...</p>
    </div>
  );
}

class RouteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="min-h-[60vh] container mx-auto px-4 py-12" aria-labelledby="route-error-heading">
        <h1 id="route-error-heading" className="font-serif text-2xl font-bold">This page couldn’t open</h1>
        <p className="mt-3">Reload to request the page again. Reloading ends any unfinished work held only in this tab.</p>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <button type="button" className="rounded-md bg-primary px-4 py-2 text-primary-foreground"
            onClick={() => window.location.reload()}>Reload page</button>
          <Link href="/" className="text-primary underline">Return to binder</Link>
        </div>
      </main>
    );
  }
}

function Router() {
  return (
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
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  const [location] = useLocation();
  const [isHome] = useRoute("/");
  // Keep this tab's unfinished entry and any in-flight autosave alive across route changes.
  const [binderOpened, setBinderOpened] = useState(isHome);
  if (isHome && !binderOpened) setBinderOpened(true);

  return (
    <AppProviders>
      {binderOpened && <Home active={isHome} />}
      {!isHome && (
        <RouteErrorBoundary key={location}>
          <Suspense fallback={<RouteFallback />}>
            <Router />
          </Suspense>
        </RouteErrorBoundary>
      )}
    </AppProviders>
  );
}

export default App;

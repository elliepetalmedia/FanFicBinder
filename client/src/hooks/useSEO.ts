import { useEffect } from "react";
import {
  DEFAULT_OG_IMAGE,
  getCanonicalUrl,
  getSeoJsonLd,
  type SeoRoute,
} from "@/lib/seo";

type SEOProps = Pick<SeoRoute, "title" | "description" | "ogType" | "twitterCard" | "path" | "jsonLd">;

const NOT_FOUND_TITLE = "Page not found | FanFicBinder";
const NOT_FOUND_DESCRIPTION = "That page could not be found. Browse the FanFicBinder tools, FAQ, or guides.";

function upsertMeta(document: Document, selector: string, create: () => HTMLMetaElement, content: string) {
  const existing = document.querySelector(selector);
  if (existing) {
    existing.setAttribute("content", content);
    return;
  }

  const meta = create();
  meta.content = content;
  document.head.appendChild(meta);
}

export function applyNotFoundSeo(document: Document): () => void {
  document.title = NOT_FOUND_TITLE;

  upsertMeta(document, "meta[name=\"description\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "description";
    return meta;
  }, NOT_FOUND_DESCRIPTION);
  upsertMeta(document, "meta[property=\"og:title\"]", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:title");
    return meta;
  }, NOT_FOUND_TITLE);
  upsertMeta(document, "meta[property=\"og:description\"]", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:description");
    return meta;
  }, NOT_FOUND_DESCRIPTION);
  upsertMeta(document, "meta[property=\"og:type\"]", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:type");
    return meta;
  }, "website");
  upsertMeta(document, "meta[property=\"og:image\"]", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:image");
    return meta;
  }, DEFAULT_OG_IMAGE);
  upsertMeta(document, "meta[name=\"twitter:card\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "twitter:card";
    return meta;
  }, "summary_large_image");
  upsertMeta(document, "meta[name=\"twitter:title\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "twitter:title";
    return meta;
  }, NOT_FOUND_TITLE);
  upsertMeta(document, "meta[name=\"twitter:description\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "twitter:description";
    return meta;
  }, NOT_FOUND_DESCRIPTION);
  upsertMeta(document, "meta[name=\"twitter:image\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "twitter:image";
    return meta;
  }, DEFAULT_OG_IMAGE);

  document.querySelector("link[rel=\"canonical\"]")?.remove();
  document.querySelector("meta[property=\"og:url\"]")?.remove();
  document.querySelectorAll("script[data-route-json-ld=\"true\"]").forEach((script) => script.remove());

  const existingRobots = document.querySelector("meta[name=\"robots\"]") as HTMLMetaElement | null;
  const robots = existingRobots ?? document.createElement("meta");
  const previousRobotsContent = existingRobots?.getAttribute("content") ?? null;
  const previousNoindexMarker = existingRobots?.getAttribute("data-route-noindex") ?? null;
  if (!existingRobots) {
    robots.name = "robots";
    document.head.appendChild(robots);
  }
  robots.content = "noindex, follow";
  robots.dataset.routeNoindex = "true";

  return () => {
    if (!existingRobots) {
      robots.remove();
      return;
    }
    if (previousRobotsContent === null) robots.removeAttribute("content");
    else robots.setAttribute("content", previousRobotsContent);
    if (previousNoindexMarker === null) robots.removeAttribute("data-route-noindex");
    else robots.setAttribute("data-route-noindex", previousNoindexMarker);
  };
}

export function useNotFoundSEO() {
  useEffect(() => applyNotFoundSeo(document), []);
}

export function applySeoRoute(document: Document, route: SEOProps) {
  const canonicalUrl = getCanonicalUrl(route as SeoRoute);

  document.title = route.title;

  upsertMeta(document, "meta[name=\"description\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "description";
    return meta;
  }, route.description);

  let canonical = document.querySelector("link[rel=\"canonical\"]") as HTMLLinkElement | null;
  if (!canonical) {
    canonical = document.createElement("link");
    canonical.rel = "canonical";
    document.head.appendChild(canonical);
  }
  canonical.href = canonicalUrl;

  upsertMeta(document, "meta[property=\"og:title\"]", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:title");
    return meta;
  }, route.title);

  upsertMeta(document, "meta[property=\"og:description\"]", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:description");
    return meta;
  }, route.description);

  upsertMeta(document, "meta[property=\"og:type\"]", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:type");
    return meta;
  }, route.ogType);

  upsertMeta(document, "meta[property=\"og:url\"]", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:url");
    return meta;
  }, canonicalUrl);

  upsertMeta(document, "meta[property=\"og:image\"]", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:image");
    return meta;
  }, DEFAULT_OG_IMAGE);

  upsertMeta(document, "meta[name=\"twitter:card\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "twitter:card";
    return meta;
  }, route.twitterCard);

  upsertMeta(document, "meta[name=\"twitter:title\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "twitter:title";
    return meta;
  }, route.title);

  upsertMeta(document, "meta[name=\"twitter:description\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "twitter:description";
    return meta;
  }, route.description);

  upsertMeta(document, "meta[name=\"twitter:image\"]", () => {
    const meta = document.createElement("meta");
    meta.name = "twitter:image";
    return meta;
  }, DEFAULT_OG_IMAGE);

  document.querySelectorAll("script[data-route-json-ld=\"true\"]").forEach((script) => script.remove());

  const jsonLd = getSeoJsonLd(route as SeoRoute);
  if (jsonLd.length > 0) {
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.dataset.routeJsonLd = "true";
    script.textContent = JSON.stringify(jsonLd.length === 1 ? jsonLd[0] : jsonLd);
    document.head.appendChild(script);
  }
}

export function useSEO(route: SEOProps, active = true) {
  useEffect(() => {
    if (!active) return;
    applySeoRoute(document, route);
    // Signal that the current public-route component committed on the client.
    const root = document.documentElement;
    root.dataset.fanficbinderRouteReady = route.path;
    return () => {
      if (root.dataset.fanficbinderRouteReady === route.path) delete root.dataset.fanficbinderRouteReady;
    };
  }, [route, active]);
}

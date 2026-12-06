import type { Express, Request, RequestHandler } from "express";
import { createServer, type Server } from "node:http";
import axios from "axios";

import { fetchReadableContent, isCrossSiteRequest, proxyErrorResponse, ProxyRequestError } from "../shared/proxy-fetch";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const RATE_LIMIT_MAX_CLIENTS = 10_000;
const proxyRateLimits = new Map<string, { count: number; resetAt: number }>();
const PROXY_SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
};

function isRateLimited(clientId: string, now = Date.now()): boolean {
  const existing = proxyRateLimits.get(clientId);
  if (!existing || existing.resetAt <= now) {
    if (!existing && proxyRateLimits.size >= RATE_LIMIT_MAX_CLIENTS) {
      const oldest = proxyRateLimits.keys().next().value;
      if (oldest) proxyRateLimits.delete(oldest);
    }
    proxyRateLimits.set(clientId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }
  existing.count += 1;
  return existing.count > RATE_LIMIT_MAX_REQUESTS;
}

export async function registerRoutes(app: Express): Promise<Server> {
  app.all("/api/proxy", createProxyRouteHandler());

  return createServer(app);
}

function proxyRequestUrl(req: Request): URL {
  // Express only trusts forwarded protocol metadata when the host configures trust proxy.
  const protocol = req.protocol;
  const authority = req.get("host");
  const requestTarget = req.originalUrl;
  if (
    (protocol !== "http" && protocol !== "https") ||
    typeof authority !== "string" || !authority || /[\s,/@\\?#]/.test(authority) ||
    typeof requestTarget !== "string" || !requestTarget.startsWith("/") || requestTarget.startsWith("//") ||
    /[\s\\#\u0000-\u001f]/.test(requestTarget)
  ) {
    throw new ProxyRequestError(400, "The proxy request URL or host is invalid.");
  }

  try {
    const origin = new URL(`${protocol}://${authority}`);
    if (
      !origin.hostname || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash
    ) {
      throw new Error("Invalid authority");
    }
    const requestUrl = new URL(requestTarget, origin);
    if (requestUrl.origin !== origin.origin) throw new Error("Invalid request target");
    return requestUrl;
  } catch {
    throw new ProxyRequestError(400, "The proxy request URL or host is invalid.");
  }
}

function requestHeaders(req: Request): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(req.headers).map(([name, value]) => [name, Array.isArray(value) ? value[0] : value]),
  );
}

function validateOriginHeader(origin: string | undefined): void {
  if (!origin || origin === "null") return;
  try {
    const parsed = new URL(origin);
    if (
      !["http:", "https:"].includes(parsed.protocol) || !parsed.hostname ||
      parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash
    ) {
      throw new Error("Invalid origin");
    }
  } catch {
    throw new ProxyRequestError(400, "The proxy request origin is invalid.");
  }
}

export function createProxyRouteHandler(
  fetcher: typeof fetchReadableContent = fetchReadableContent,
  rateLimit: typeof isRateLimited = isRateLimited,
): RequestHandler {
  return async (req, res, next) => {
    try {
      res.set(PROXY_SECURITY_HEADERS);
      if (req.method !== "GET") {
        return res.status(405).set("Allow", "GET").json({ error: "Only GET requests are supported." });
      }
      if (rateLimit(req.ip || req.socket.remoteAddress || "unknown")) {
        return res
          .status(429)
          .set("Retry-After", "60")
          .json({ error: "Too many proxy requests. Try again shortly.", kind: "local_rate_limit" });
      }

      const requestUrl = proxyRequestUrl(req);
      const headers = requestHeaders(req);
      validateOriginHeader(headers.origin);
      if (isCrossSiteRequest(headers, requestUrl)) {
        return res.status(403).json({ error: "Cross-site proxy requests are not allowed." });
      }

      const { url } = req.query;
      if (!url || typeof url !== "string") {
        return res.status(400).json({ error: "Enter a URL to fetch." });
      }

      const fetched = await fetcher(url);
      return res
        .status(200)
        .set({
          "Content-Type": "text/plain; charset=utf-8",
          "X-Source-Url": fetched.effectiveUrl,
          "X-Source-Kind": fetched.sourceKind === "plain-text" ? "plain-text" : "html",
        })
        .send(fetched.content);
    } catch (error) {
      if (!(error instanceof ProxyRequestError) && !axios.isAxiosError(error)) {
        return next(error);
      }
      const response = proxyErrorResponse(error);
      if (response.retryAfter) res.set("Retry-After", response.retryAfter);
      return res.status(response.status).json({ error: response.message, kind: response.kind });
    }
  };
}

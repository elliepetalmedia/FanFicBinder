import type { Express, RequestHandler } from "express";
import { createServer, type Server } from "node:http";

import { fetchReadableContent, isCrossSiteRequest, proxyErrorResponse } from "../shared/proxy-fetch";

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
  app.get("/api/proxy", createProxyRouteHandler());

  return createServer(app);
}

export function createProxyRouteHandler(
  fetcher: typeof fetchReadableContent = fetchReadableContent,
  rateLimit: typeof isRateLimited = isRateLimited,
): RequestHandler {
  return async (req, res) => {
    res.set(PROXY_SECURITY_HEADERS);
    if (rateLimit(req.ip || req.socket.remoteAddress || "unknown")) {
      return res
        .status(429)
        .set("Retry-After", "60")
        .json({ error: "Too many proxy requests. Try again shortly.", kind: "local_rate_limit" });
    }

    const requestUrl = new URL(req.originalUrl, `${req.protocol}://${req.get("host")}`);
    const headers = Object.fromEntries(
      Object.entries(req.headers).map(([name, value]) => [name, Array.isArray(value) ? value[0] : value]),
    );

    if (isCrossSiteRequest(headers, requestUrl)) {
      return res.status(403).json({ error: "Cross-site proxy requests are not allowed." });
    }

    const { url } = req.query;
    if (!url || typeof url !== "string") {
      return res.status(400).json({ error: "Enter a URL to fetch." });
    }

    try {
      const fetched = await fetcher(url);
      return res
        .status(200)
        .set({
          "Content-Type": "text/plain; charset=utf-8",
          "X-Source-Url": fetched.effectiveUrl,
        })
        .send(fetched.content);
    } catch (error) {
      const response = proxyErrorResponse(error);
      if (response.retryAfter) res.set("Retry-After", response.retryAfter);
      return res.status(response.status).json({ error: response.message, kind: response.kind });
    }
  };
}

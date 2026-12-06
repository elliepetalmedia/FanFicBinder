import axios from "axios";
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { AxiosRequestConfig, AxiosResponse } from "axios";
import { getAutomatedFetchRestriction } from "./automated-source-policy";

export const MAX_REDIRECTS = 5;
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 10_000;
export const TOTAL_FETCH_TIMEOUT_MS = 20_000;
const DNS_TIMEOUT_MS = 2_000;
const MAX_RETRY_AFTER_LENGTH = 128;

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15",
];

const BLOCKED_ADDRESSES = new net.BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  BLOCKED_ADDRESSES.addSubnet(network, prefix, "ipv4");
}

for (const [network, prefix] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96],
  ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 32], ["2001:2::", 48],
  ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) {
  BLOCKED_ADDRESSES.addSubnet(network, prefix, "ipv6");
}

export class ProxyRequestError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public kind: ProxyFailureKind = statusCode === 429 ? "upstream_rate_limit" : statusCode >= 500 ? "transient" : "permanent",
    public retryAfter?: string,
  ) {
    super(message);
  }
}

export type ProxyFailureKind = "local_rate_limit" | "upstream_rate_limit" | "transient" | "permanent";

export type ProxySourceKind = "html" | "plain-text";

export interface ProxyFetchResult {
  content: string;
  effectiveUrl: string;
  sourceKind?: ProxySourceKind;
}

export interface ProxyErrorResponse {
  status: number;
  message: string;
  kind: ProxyFailureKind;
  retryAfter?: string;
}

export function sanitizeRetryAfter(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > MAX_RETRY_AFTER_LENGTH) return undefined;
  const candidate = value.trim();
  if (/^\d{1,128}$/.test(candidate)) return candidate;
  if (!/^[A-Za-z0-9 ,:-]+$/.test(candidate)) return undefined;
  const timestamp = Date.parse(candidate);
  if (!Number.isFinite(timestamp)) return undefined;
  return new Date(timestamp).toUTCString();
}

export interface ResolvedTarget {
  url: URL;
  hostname: string;
  address: string;
  family: 4 | 6;
}

export type LookupResult = { address: string; family: number };
export type LookupAll = (hostname: string, options: { all: true }) => Promise<LookupResult[]>;
export type ProxyUpstreamRequest = (
  url: string,
  config: AxiosRequestConfig,
) => Promise<AxiosResponse<ArrayBuffer | Uint8Array | string>>;

export interface ProxyFetchDependencies {
  lookup?: LookupAll;
  request?: ProxyUpstreamRequest;
  now?: () => number;
}

function normalizeHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

export function isBlockedAddress(address: string): boolean {
  const normalized = normalizeHostname(address);
  const family = net.isIP(normalized);
  return family === 0 || BLOCKED_ADDRESSES.check(normalized, family === 4 ? "ipv4" : "ipv6");
}

async function lookupWithTimeout(hostname: string, lookup: LookupAll, timeoutMs: number): Promise<LookupResult[]> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      lookup(hostname, { all: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new ProxyRequestError(504, "The source site took too long to respond.")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function resolveAllowedTarget(
  rawUrl: string,
  lookup: LookupAll = dns.lookup,
  deadline = Date.now() + DNS_TIMEOUT_MS,
): Promise<ResolvedTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ProxyRequestError(400, "Enter a valid URL.");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new ProxyRequestError(400, "Only HTTP and HTTPS URLs can be fetched.");
  }
  if (parsed.username || parsed.password) {
    throw new ProxyRequestError(400, "URLs containing credentials cannot be fetched.");
  }
  const restriction = getAutomatedFetchRestriction(parsed);
  if (restriction) throw new ProxyRequestError(403, restriction, "permanent");
  parsed.hash = "";
  if ((parsed.protocol === "http:" && parsed.port && parsed.port !== "80") ||
      (parsed.protocol === "https:" && parsed.port && parsed.port !== "443")) {
    throw new ProxyRequestError(400, "Only standard HTTP and HTTPS ports can be fetched.");
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new ProxyRequestError(400, "Local and private network URLs cannot be fetched.");
  }

  const directFamily = net.isIP(hostname);
  if (directFamily) {
    if (isBlockedAddress(hostname)) {
      throw new ProxyRequestError(400, "Local and private network URLs cannot be fetched.");
    }
    return { url: parsed, hostname, address: hostname, family: directFamily as 4 | 6 };
  }

  try {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw new ProxyRequestError(504, "The source site took too long to respond.");
    const addresses = await lookupWithTimeout(hostname, lookup, Math.min(DNS_TIMEOUT_MS, remainingMs));
    if (addresses.length === 0 || addresses.some(({ address }) => isBlockedAddress(address))) {
      throw new ProxyRequestError(400, "Local and private network URLs cannot be fetched.");
    }
    const selected = addresses[0];
    return { url: parsed, hostname, address: selected.address, family: selected.family as 4 | 6 };
  } catch (error) {
    if (error instanceof ProxyRequestError) throw error;
    throw new ProxyRequestError(400, "The URL host could not be resolved.");
  }
}

export function createPinnedAgents(target: ResolvedTarget): { httpAgent: http.Agent; httpsAgent: https.Agent } {
  const lookup: import("node:net").LookupFunction = (hostname, options, callback) => {
    if (normalizeHostname(hostname) !== target.hostname) {
      callback(Object.assign(new Error("Unexpected hostname during connection"), { code: "EAI_FAIL" }), "", 0);
      return;
    }
    if (options?.all) {
      callback(null, [{ address: target.address, family: target.family }]);
      return;
    }
    callback(null, target.address, target.family);
  };
  return {
    httpAgent: new http.Agent({ keepAlive: false, lookup }),
    httpsAgent: new https.Agent({ keepAlive: false, lookup }),
  };
}

export function isReadableContentType(contentType: string): boolean {
  const mimeType = contentType.split(";", 1)[0].trim().toLowerCase();
  return mimeType === "text/html" || mimeType === "application/xhtml+xml" || mimeType === "text/plain";
}

function responseBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === "string") {
    if (Buffer.byteLength(data, "utf8") > MAX_RESPONSE_BYTES) {
      throw new ProxyRequestError(413, "The source page is too large to import.");
    }
    return Buffer.from(data, "utf8");
  }
  throw new ProxyRequestError(502, "The source site returned an unreadable response.");
}

function charsetParameter(value: string): string | undefined {
  const match = /(?:^|;)\s*charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;\s]*))/i.exec(value);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function htmlTagEnd(source: string, start: number): number {
  let quote = "";
  for (let index = start + 1; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (character === quote) quote = "";
    } else if (character === "\"" || character === "'") {
      quote = character;
    } else if (character === ">") {
      return index;
    }
  }
  return -1;
}

function htmlTagAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const tagName = /^<[A-Za-z][A-Za-z0-9:-]*/.exec(tag)?.[0].length ?? 1;
  let index = tagName;
  while (index < tag.length - 1) {
    while (/\s|\//.test(tag[index] ?? "")) index += 1;
    const nameStart = index;
    while (index < tag.length && !/[\s=/>]/.test(tag[index] ?? "")) index += 1;
    if (index === nameStart) {
      index += 1;
      continue;
    }
    const name = tag.slice(nameStart, index).toLowerCase();
    while (/\s/.test(tag[index] ?? "")) index += 1;
    let value = "";
    if (tag[index] === "=") {
      index += 1;
      while (/\s/.test(tag[index] ?? "")) index += 1;
      const quote = tag[index] === "\"" || tag[index] === "'" ? tag[index] : "";
      if (quote) {
        index += 1;
        const valueStart = index;
        while (index < tag.length && tag[index] !== quote) index += 1;
        value = tag.slice(valueStart, index);
        if (tag[index] === quote) index += 1;
      } else {
        const valueStart = index;
        while (index < tag.length && !/[\s>]/.test(tag[index] ?? "")) index += 1;
        value = tag.slice(valueStart, index);
      }
    }
    if (!attributes.has(name)) attributes.set(name, value);
  }
  return attributes;
}

function htmlMetaTags(sample: string): string[] {
  const tags: string[] = [];
  const rawTextElements = new Set(["script", "style", "textarea", "title"]);
  let index = 0;
  while (index < sample.length) {
    const start = sample.indexOf("<", index);
    if (start < 0) break;
    if (sample.startsWith("<!--", start)) {
      const commentEnd = sample.indexOf("-->", start + 4);
      index = commentEnd < 0 ? sample.length : commentEnd + 3;
      continue;
    }
    const tagMatch = /^<([A-Za-z][A-Za-z0-9:-]*)(?=[\s/>])/i.exec(sample.slice(start));
    if (!tagMatch) {
      index = start + 1;
      continue;
    }
    const tagName = tagMatch[1].toLowerCase();
    const end = htmlTagEnd(sample, start);
    if (end < 0) break;
    if (tagName === "meta") tags.push(sample.slice(start, end + 1));
    index = end + 1;

    if (rawTextElements.has(tagName)) {
      const closingTag = new RegExp("</\\s*" + tagName + "\\b", "ig");
      closingTag.lastIndex = index;
      const closingMatch = closingTag.exec(sample);
      if (!closingMatch) break;
      const closingEnd = htmlTagEnd(sample, closingMatch.index);
      if (closingEnd < 0) break;
      index = closingEnd + 1;
    }
  }
  return tags;
}

function htmlDeclaredCharset(bytes: Uint8Array): string | undefined {
  const sample = new TextDecoder("windows-1252").decode(bytes.subarray(0, 1024));
  const xmlEncoding = /^\s*<\?xml\b[^?]*\bencoding\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s?]+))/i.exec(sample);
  if (xmlEncoding) return xmlEncoding[1] ?? xmlEncoding[2] ?? xmlEncoding[3];

  for (const tag of htmlMetaTags(sample)) {
    const attributes = htmlTagAttributes(tag);
    if (attributes.has("charset")) return attributes.get("charset");
    if (attributes.get("http-equiv")?.trim().toLowerCase() === "content-type") {
      const declared = attributes.get("content");
      if (declared !== undefined) {
        const charset = charsetParameter(declared);
        if (charset !== undefined) return charset;
      }
    }
  }
  return undefined;
}

function decodeReadableContent(bytes: Uint8Array, contentType: string): string {
  let payload = bytes;
  let charset = charsetParameter(contentType);
  const mimeType = contentType.split(";", 1)[0].trim().toLowerCase();
  const isHtml = mimeType === "text/html" || mimeType === "application/xhtml+xml";

  if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0xfe && bytes[3] === 0xff) {
    charset = "utf-32be";
    payload = bytes.subarray(4);
  } else if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0x00 && bytes[3] === 0x00) {
    charset = "utf-32le";
    payload = bytes.subarray(4);
  } else if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    charset = "utf-8";
    payload = bytes.subarray(3);
  } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    charset = "utf-16be";
    payload = bytes.subarray(2);
  } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    charset = "utf-16le";
    payload = bytes.subarray(2);
  } else if (!charset && isHtml) {
    charset = htmlDeclaredCharset(bytes);
  }

  const selectedCharset = charset === undefined ? "utf-8" : charset.trim();
  if (!selectedCharset) {
    throw new ProxyRequestError(
      415,
      "The source page declares an empty character encoding. Use Manual Entry for this page instead.",
      "permanent",
    );
  }
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(selectedCharset, { fatal: true });
  } catch {
    const displayCharset = /^[A-Za-z0-9._-]{1,40}$/.test(selectedCharset) ? selectedCharset : "unknown";
    throw new ProxyRequestError(
      415,
      "The source page uses an unsupported character encoding (" +
        displayCharset +
        "). Use Manual Entry for this page instead.",
      "permanent",
    );
  }
  try {
    return decoder.decode(payload);
  } catch {
    throw new ProxyRequestError(
      415,
      "The source page contains bytes that do not match its declared or detected character encoding. Use Manual Entry for this page instead.",
      "permanent",
    );
  }
}

export async function fetchReadableContent(
  initialUrl: string,
  dependencies: ProxyFetchDependencies = {},
): Promise<ProxyFetchResult> {
  const now = dependencies.now ?? Date.now;
  const lookup = dependencies.lookup ?? dns.lookup;
  const request: ProxyUpstreamRequest = dependencies.request ?? ((url, config) => axios.get<ArrayBuffer>(url, config));
  const deadline = now() + TOTAL_FETCH_TIMEOUT_MS;
  let target = await resolveAllowedTarget(initialUrl, lookup, deadline);
  const userAgent = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
    const remainingMs = deadline - now();
    if (remainingMs <= 0) throw new ProxyRequestError(504, "The source site took too long to respond.");
    const requestTimeoutMs = Math.min(FETCH_TIMEOUT_MS, remainingMs);
    const response = await request(target.url.toString(), {
      headers: {
        "User-Agent": userAgent,
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
        "Accept-Language": "en-US,en;q=0.5",
        DNT: "1",
      },
      timeout: requestTimeoutMs,
      signal: AbortSignal.timeout(requestTimeoutMs),
      maxRedirects: 0,
      maxContentLength: MAX_RESPONSE_BYTES,
      maxBodyLength: MAX_RESPONSE_BYTES,
      responseType: "arraybuffer",
      transformResponse: [(data) => data],
      validateStatus: () => true,
      proxy: false,
      ...createPinnedAgents(target),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.location;
      if (!location) {
        throw new ProxyRequestError(502, "The source site returned a redirect without a destination.", "permanent");
      }
      if (redirectCount === MAX_REDIRECTS) {
        throw new ProxyRequestError(502, "The source site redirected too many times.", "permanent");
      }
      let redirectUrl: string;
      try {
        redirectUrl = new URL(location, target.url).toString();
      } catch {
        throw new ProxyRequestError(502, "The source site returned an invalid redirect destination.", "permanent");
      }
      target = await resolveAllowedTarget(redirectUrl, lookup, deadline);
      continue;
    }
    if (response.status === 429) {
      const sourceRetryAfter = response.headers["retry-after"];
      const retryAfterValue = typeof sourceRetryAfter === "string" ? sourceRetryAfter.trim() : "";
      if (/^\d+$/.test(retryAfterValue) && retryAfterValue.length > MAX_RETRY_AFTER_LENGTH) {
        throw new ProxyRequestError(
          429,
          "The source requested a wait that exceeds the supported automatic retry range.",
          "permanent",
        );
      }
      throw new ProxyRequestError(
        429,
        "The source site is rate limiting requests. Wait a bit, then try again.",
        "upstream_rate_limit",
        sanitizeRetryAfter(sourceRetryAfter),
      );
    }
    if (response.status >= 500) {
      throw new ProxyRequestError(
        response.status === 503 ? 503 : 502,
        response.status === 503 ? "The source site is temporarily unavailable." : "The source site could not complete the request.",
        "transient",
        sanitizeRetryAfter(response.headers["retry-after"]),
      );
    }
    if (response.status === 404) throw new ProxyRequestError(404, "The source URL was not found.", "permanent");
    if (response.status === 408 || response.status === 425) {
      throw new ProxyRequestError(
        502,
        "The source site could not complete the request yet.",
        "transient",
        sanitizeRetryAfter(response.headers["retry-after"]),
      );
    }
    if (response.status >= 400) {
      throw new ProxyRequestError(502, `The source site returned HTTP ${response.status}.`, "permanent");
    }

    const contentType = String(response.headers["content-type"] || "");
    if (!isReadableContentType(contentType)) {
      throw new ProxyRequestError(415, "The source URL did not return an HTML or plain-text page.");
    }
    const bytes = responseBytes(response.data);
    if (bytes.byteLength > MAX_RESPONSE_BYTES) {
      throw new ProxyRequestError(413, "The source page is too large to import.");
    }
    const sourceKind: ProxySourceKind = contentType.split(";", 1)[0].trim().toLowerCase() === "text/plain"
      ? "plain-text"
      : "html";
    return { content: decodeReadableContent(bytes, contentType), effectiveUrl: target.url.toString(), sourceKind };
  }
  throw new ProxyRequestError(502, "The source site redirected too many times.");
}

export function isCrossSiteRequest(headers: Record<string, string | undefined>, requestUrl: URL): boolean {
  if (headers["sec-fetch-site"] === "cross-site") return true;
  const origin = headers.origin;
  if (!origin) return false;
  try {
    return new URL(origin).origin !== requestUrl.origin;
  } catch {
    return true;
  }
}

export function proxyErrorResponse(error: unknown): ProxyErrorResponse {
  if (error instanceof ProxyRequestError) {
    return {
      status: error.statusCode,
      message: error.message,
      kind: error.kind,
      retryAfter: error.retryAfter,
    };
  }
  if (axios.isAxiosError(error) && (error.code === "ECONNABORTED" || error.code === "ERR_CANCELED")) {
    return { status: 504, message: "The source site took too long to respond.", kind: "transient" };
  }
  if (axios.isAxiosError(error) && error.code === "ERR_BAD_RESPONSE") {
    return { status: 413, message: "The source page is too large to import.", kind: "permanent" };
  }
  return { status: 502, message: "The source page could not be fetched.", kind: "transient" };
}

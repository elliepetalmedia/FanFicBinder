export type ProxyFailureKind = "local_rate_limit" | "upstream_rate_limit" | "transient" | "permanent";

export const PROXY_MIN_REQUEST_INTERVAL_MS = 2_100;

export class ProxyFetchError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly kind: ProxyFailureKind,
    public readonly retryAfterMs: number | null,
    public readonly retryAfterAt?: string,
  ) {
    super(message);
    this.name = "ProxyFetchError";
  }
}

type PacerOptions = {
  intervalMs?: number;
  now?: () => number;
  delay?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
};

export type ProxyPacer = ((url?: string, signal?: AbortSignal, maxWaitMs?: number) => Promise<void>) & {
  deferUntil: (url: string, kind: ProxyFailureKind, deadline: string) => void;
};

function abortError(): DOMException {
  return new DOMException("The request was cancelled.", "AbortError");
}

function defaultDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  if (milliseconds <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createProxyPacer(options: PacerOptions = {}): ProxyPacer {
  const intervalMs = options.intervalMs ?? PROXY_MIN_REQUEST_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const delay = options.delay ?? defaultDelay;
  let nextAvailableAt = 0;
  let globalDeadline = BigInt(0);
  const hostDeadlines = new Map<string, bigint>();
  let queue = Promise.resolve();

  const wait = ((url, signal, maxWaitMs) => {
    const request = queue.then(async () => {
      const host = url ? new URL(url).hostname : "";
      let waited = 0;
      while (true) {
        if (signal?.aborted) throw abortError();
        const currentTime = Math.floor(now());
        const requestStart = Math.max(nextAvailableAt, currentTime);
        let deadline = BigInt(Math.floor(requestStart));
        if (globalDeadline > deadline) deadline = globalDeadline;
        const hostDeadline = hostDeadlines.get(host);
        if (hostDeadline && hostDeadline > deadline) deadline = hostDeadline;
        const remaining = deadline - BigInt(currentTime);
        if (remaining <= BigInt(0)) break;
        if (maxWaitMs !== undefined && remaining > BigInt(Math.max(0, maxWaitMs - waited))) {
          const kind = deadline === globalDeadline ? "local_rate_limit" : "upstream_rate_limit";
          throw new ProxyFetchError("The source asked the importer to wait. Resume later to continue.",
            429, kind, Number(remaining), deadline.toString());
        }
        const waitMs = Number(remaining > BigInt(60_000) ? BigInt(60_000) : remaining);
        await delay(waitMs, signal);
        waited += waitMs;
      }
      const startedAt = Math.floor(now());
      nextAvailableAt = startedAt + intervalMs;
      const currentTime = BigInt(startedAt);
      if (globalDeadline <= currentTime) globalDeadline = BigInt(0);
      if (hostDeadlines.get(host) && hostDeadlines.get(host)! <= currentTime) hostDeadlines.delete(host);
    });
    queue = request.catch(() => undefined);
    return request;
  }) as ProxyPacer;

  wait.deferUntil = (url, kind, deadline) => {
    let deadlineValue: bigint;
    try {
      deadlineValue = BigInt(deadline);
    } catch {
      return;
    }
    if (deadlineValue <= BigInt(Math.floor(now()))) return;
    if (kind === "local_rate_limit") {
      if (deadlineValue > globalDeadline) globalDeadline = deadlineValue;
      return;
    }
    let host: string;
    try {
      host = new URL(url).hostname;
    } catch {
      return;
    }
    const existingDeadline = hostDeadlines.get(host) ?? BigInt(0);
    if (deadlineValue > existingDeadline) hostDeadlines.set(host, deadlineValue);
    if (hostDeadlines.size > 256) {
      const oldestHost = hostDeadlines.keys().next().value;
      if (oldestHost) hostDeadlines.delete(oldestHost);
    }
  };
  return wait;
}

export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  const deadline = parseRetryAfterDeadline(value, now);
  if (deadline === null) return null;
  const remaining = BigInt(deadline) - BigInt(Math.floor(now));
  if (remaining <= BigInt(0)) return 0;
  const milliseconds = Number(remaining);
  return Number.isFinite(milliseconds) ? milliseconds : Number.POSITIVE_INFINITY;
}

export function parseRetryAfterDeadline(value: string | null, now = Date.now()): string | null {
  if (!value || value.length > 128) return null;
  const trimmed = value.trim();
  if (/^\d{1,128}$/.test(trimmed)) {
    return (BigInt(Math.floor(now)) + BigInt(trimmed) * BigInt(1_000)).toString();
  }
  if (!/^[A-Za-z0-9 ,:-]+$/.test(trimmed)) return null;
  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) return null;
  return String(Math.floor(timestamp));
}

export function classifyProxyFailure(status: number, kind: string | null): ProxyFailureKind {
  if (kind === "local_rate_limit" || kind === "upstream_rate_limit" || kind === "transient" || kind === "permanent") {
    return kind;
  }
  if (status === 429) return "local_rate_limit";
  return status >= 500 ? "transient" : "permanent";
}

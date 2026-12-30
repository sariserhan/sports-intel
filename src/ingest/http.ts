import { assertCollectable, type SourceDefinition } from "../registry/sources.js";

const MAX_ATTEMPTS = 4;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_RETRY_AFTER_MS = 60_000;
const USER_AGENT = "sports-intel/0.3 (+https://leaguecred.com; research ingestion; no scraping)";

export class AccessDeniedError extends Error {
  constructor(url: string, status: number) {
    super(`${url} answered ${status}. Access controls are not worked around; the run stops here.`);
    this.name = "AccessDeniedError";
  }
}

export class BudgetExceededError extends Error {}
export class HttpFetchError extends Error {}
export class OddsQuotaExhausted extends Error {}

export type LedgerEntry = {
  sourceId: string;
  url: string;
  host: string;
  attempt: number;
  httpStatus: number | null;
  outcome: string;
  bytes: number;
};

export type HttpDeps = {
  fetch: typeof fetch;
  openfootballToken?: string;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** Requests this source has already made in the last 24 hours. */
  requestsToday: () => Promise<number>;
  record: (entry: LedgerEntry) => Promise<void>;
};

export type HttpResponse = { body: Uint8Array; contentType: string | null; url: string; headers: Record<string, string> };

/**
 * The only way this project reaches the network. A source that is blocked,
 * costs money, or asks for a host it did not declare never gets a request out.
 * It never follows redirects, because a redirect is a host
 * nobody approved. Attempts count against the budget, so retries cannot exceed it.
 */
export class GuardedHttpClient {
  private lastRequestAt: number | null = null;

  constructor(
    private readonly source: SourceDefinition,
    private readonly deps: HttpDeps,
  ) {
    assertCollectable(source);
  }

  /**
   * `secretQuery` is added to the request alone. The URL that is logged, stored,
   * or put in an error never contains it.
   */
  async get(rawUrl: string, accept = "application/json", secretQuery: Readonly<Record<string, string>> = {}): Promise<HttpResponse> {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") throw new HttpFetchError(`Refusing non-HTTPS URL ${rawUrl}.`);
    if (!this.source.allowedHosts.includes(url.hostname)) {
      throw new HttpFetchError(`${url.hostname} is not an allowed host for ${this.source.sourceId}.`);
    }

    let failure = "no attempt made";
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      await this.spendBudget();
      await this.throttle();

      const entry = { sourceId: this.source.sourceId, url: rawUrl, host: url.hostname, attempt };
      let response: Response;
      try {
        const requestUrl = new URL(rawUrl);
        for (const [name, value] of Object.entries(secretQuery)) requestUrl.searchParams.set(name, value);
        const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: accept };
        // Shared runners can exhaust anonymous GitHub API limits. Never send
        // the job token to raw downloads, another repo, or a redirected URL.
        if (this.deps.openfootballToken && this.source.sourceId === "openfootball-football-json" &&
            url.origin === "https://api.github.com" && url.pathname.startsWith("/repos/openfootball/football.json/")) {
          headers.Authorization = "Bearer " + this.deps.openfootballToken;
        }
        response = await this.deps.fetch(requestUrl.toString(), {
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        failure = "network error";
        await this.deps.record({ ...entry, httpStatus: null, outcome: "network_error", bytes: 0 });
        await this.backoff(attempt, null);
        continue;
      }

      const { status } = response;
      // Only the provider's explicit quota error is recoverable. Never mask bad keys or rate limits.
      if (url.hostname === "api.the-odds-api.com" && [401, 403, 429].includes(status)) {
        const body = await response.clone().json().catch(() => null);
        if (body?.error_code === "OUT_OF_USAGE_CREDITS") {
          await this.deps.record({ ...entry, httpStatus: status, outcome: "failed", bytes: 0 });
          throw new OddsQuotaExhausted();
        }
      }
      if (status === 401 || status === 403 || status === 451) {
        await this.deps.record({ ...entry, httpStatus: status, outcome: "access_denied", bytes: 0 });
        throw new AccessDeniedError(rawUrl, status);
      }
      if (status >= 300 && status < 400) {
        await this.deps.record({ ...entry, httpStatus: status, outcome: "redirect_refused", bytes: 0 });
        throw new HttpFetchError(`${rawUrl} redirected; redirects are not followed.`);
      }
      if (status === 429 || status >= 500) {
        failure = `HTTP ${status}`;
        await this.deps.record({ ...entry, httpStatus: status, outcome: "retryable", bytes: 0 });
        await this.backoff(attempt, response.headers.get("retry-after"));
        continue;
      }
      if (!response.ok) {
        await this.deps.record({ ...entry, httpStatus: status, outcome: "failed", bytes: 0 });
        throw new HttpFetchError(`${rawUrl} answered ${status}.`);
      }

      const body = new Uint8Array(await response.arrayBuffer());
      const limit = this.source.quota.maxResponseBytes ?? MAX_BYTES;
      if (body.byteLength > limit) {
        await this.deps.record({ ...entry, httpStatus: status, outcome: "too_large", bytes: body.byteLength });
        throw new HttpFetchError(`${rawUrl} is ${body.byteLength} bytes, over the ${limit} limit.`);
      }
      await this.deps.record({ ...entry, httpStatus: status, outcome: "ok", bytes: body.byteLength });
      return { body, contentType: response.headers.get("content-type"), url: rawUrl, headers: Object.fromEntries(response.headers.entries()) };
    }
    throw new HttpFetchError(`${rawUrl} failed after ${MAX_ATTEMPTS} attempts: ${failure}`);
  }

  private async spendBudget() {
    if ((await this.deps.requestsToday()) >= this.source.quota.maxRequestsPerDay) {
      throw new BudgetExceededError(`${this.source.sourceId} reached its limit of ${this.source.quota.maxRequestsPerDay} requests a day.`);
    }
  }

  private async throttle() {
    const interval = this.source.quota.minIntervalMs;
    if (this.lastRequestAt !== null) {
      const wait = this.lastRequestAt + interval - this.deps.now();
      if (wait > 0) await this.deps.sleep(wait);
    }
    this.lastRequestAt = this.deps.now();
  }

  private async backoff(attempt: number, retryAfter: string | null) {
    if (attempt === MAX_ATTEMPTS) return;
    const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
    const delay = Number.isFinite(seconds) ? seconds * 1000 : 1000 * 2 ** (attempt - 1);
    await this.deps.sleep(Math.min(delay, MAX_RETRY_AFTER_MS));
  }
}

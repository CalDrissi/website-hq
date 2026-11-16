/**
 * Thin wrapper over the Cloudflare REST API (api.cloudflare.com/client/v4).
 * Handles bearer auth, the success/errors envelope, and typed errors. Uses the
 * global `fetch` (Node 18+). Deploy hooks are intentionally NOT routed through
 * here — they use their own unauthenticated URL (see pages.ts).
 */

import type { CfApiResponse } from "./types.js";
import type { CloudflareCredentials } from "./config.js";

/** Error carrying the Cloudflare error list + HTTP status. */
export class CloudflareApiError extends Error {
  override name = "CloudflareApiError";
  readonly status: number;
  readonly errors: Array<{ code: number; message: string }>;

  constructor(message: string, status: number, errors: Array<{ code: number; message: string }> = []) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "DELETE";
  /** JSON body; omitted for GET. */
  body?: unknown;
  /** Query string params. */
  query?: Record<string, string | number | undefined>;
  signal?: AbortSignal;
}

export class CloudflareClient {
  constructor(
    private readonly credentials: CloudflareCredentials,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get accountId(): string {
    return this.credentials.accountId;
  }

  /** Perform a request against a path (relative to the client/v4 base). */
  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = "GET", body, query, signal } = options;
    const url = this.buildUrl(path, query);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.credentials.apiToken}`,
      Accept: "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch (err) {
      throw new CloudflareApiError(
        `Network error calling ${method} ${path}: ${(err as Error).message}`,
        0,
      );
    }

    const text = await res.text();
    const envelope = text ? (safeJson(text) as CfApiResponse<T> | null) : null;

    if (!res.ok || (envelope && envelope.success === false)) {
      const errors = envelope?.errors ?? [];
      const detail = errors.length ? errors.map((e) => `${e.code}: ${e.message}`).join("; ") : res.statusText;
      throw new CloudflareApiError(`${method} ${path} failed (${res.status}): ${detail}`, res.status, errors);
    }

    if (!envelope) {
      throw new CloudflareApiError(`${method} ${path} returned a non-JSON body`, res.status);
    }
    return envelope.result;
  }

  private buildUrl(path: string, query?: Record<string, string | number | undefined>): string {
    const base = this.credentials.apiBaseUrl.replace(/\/$/, "");
    const url = new URL(`${base}${path.startsWith("/") ? path : `/${path}`}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

import { PubliqApiError, type ProblemDetails } from "./errors.js";
import { fetchWithTimeout } from "./fetch.js";
import type { TokenProvider } from "./token-provider.js";

/** Query string values; arrays become repeated parameters. `undefined` values are omitted. */
type QueryParams = Record<string, string | number | boolean | string[] | undefined>;

interface RequestOptions {
  query?: QueryParams;
  body?: unknown;
}

/**
 * Minimal JSON-over-HTTP client for one publiq API.
 *
 * Adds the bearer token, serializes JSON bodies, turns non-2xx responses into
 * {@link PubliqApiError}, and retries exactly once with a fresh token on `401`,
 * as publiq's authentication docs prescribe for expired tokens.
 */
export class PubliqHttpClient {
  /**
   * @param baseUrl - Base URL of the API, e.g. `https://io-test.uitdatabank.be`.
   * @param tokens - Token source; omit for public APIs such as the Taxonomy API.
   */
  constructor(
    private readonly baseUrl: string,
    private readonly tokens?: TokenProvider,
  ) {}

  /**
   * Sends a request and returns the parsed JSON body, or `undefined` for empty responses.
   *
   * @throws {PubliqApiError} When the API answers with a non-2xx status.
   */
  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const first = await this.send(method, path, options);
    let { response, text } = first;
    if (response.status === 401 && first.token !== undefined && this.tokens) {
      this.tokens.invalidate(first.token);
      ({ response, text } = await this.send(method, path, options));
    }

    if (!response.ok) throw new PubliqApiError(response.status, parseProblem(response, text));
    return parseJsonBody(response, text) as T;
  }

  /** Sends one request; also returns the token it used, so a 401 can invalidate exactly that one. */
  private async send(method: string, path: string, options: RequestOptions) {
    const headers: Record<string, string> = { accept: "application/json" };
    const token = await this.tokens?.getToken();
    if (token !== undefined) headers.authorization = `Bearer ${token}`;
    if (options.body !== undefined) headers["content-type"] = "application/json";

    const fetched = await fetchWithTimeout(buildUrl(this.baseUrl, path, options.query), {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    return { ...fetched, token };
  }
}

function buildUrl(baseUrl: string, path: string, query: QueryParams = {}): URL {
  const url = new URL(path, baseUrl);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    const values = Array.isArray(value) ? value : [String(value)];
    for (const item of values) url.searchParams.append(key, item);
  }
  return url;
}

/** Parses a successful response body; an empty body (e.g. `204 No Content`) is `undefined`. */
function parseJsonBody(response: Response, text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // A proxy or maintenance page can answer 200 with HTML: report it instead of a SyntaxError.
    throw new PubliqApiError(response.status, {
      title: "Unexpected response",
      detail: `Expected JSON from ${response.url || "the publiq API"}, but the body could not be parsed.`,
    });
  }
}

/** Parses an error body as RFC 7807 problem details, or synthesizes one (e.g. for HTML pages). */
function parseProblem(response: Response, text: string): ProblemDetails {
  const fallback = { status: response.status, title: response.statusText || "Request failed" };
  try {
    const parsed: unknown = JSON.parse(text);
    // `null`, a string or an array would crash the error formatting further on.
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? parsed
      : fallback;
  } catch {
    return fallback;
  }
}

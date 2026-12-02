import { PubliqApiError, type ProblemDetails } from "./errors.js";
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
    let response = await this.send(method, path, options);
    if (response.status === 401 && this.tokens) {
      this.tokens.invalidate();
      response = await this.send(method, path, options);
    }

    const text = await response.text();
    if (!response.ok) throw new PubliqApiError(response.status, parseProblem(response, text));
    return (text ? JSON.parse(text) : undefined) as T;
  }

  private async send(method: string, path: string, options: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.tokens) headers.authorization = `Bearer ${await this.tokens.getToken()}`;
    if (options.body !== undefined) headers["content-type"] = "application/json";

    return fetch(buildUrl(this.baseUrl, path, options.query), {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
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

function parseProblem(response: Response, text: string): ProblemDetails {
  try {
    return JSON.parse(text) as ProblemDetails;
  } catch {
    return { status: response.status, title: response.statusText || "Request failed" };
  }
}

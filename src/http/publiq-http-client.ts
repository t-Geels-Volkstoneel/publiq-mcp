import { z } from "zod";
import { PubliqApiError, type ProblemDetails } from "./errors.js";
import { fetchWithTimeout } from "./fetch.js";
import type { TokenProvider } from "./token-provider.js";

/** Query string values; arrays become repeated parameters. `undefined` values are omitted. */
type QueryParams = Record<string, string | number | boolean | string[] | undefined>;

interface RequestOptions {
  query?: QueryParams;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as `multipart/form-data`, e.g. for an image upload. Takes the place of `body`. */
  form?: FormData;
}

/**
 * Minimal JSON-over-HTTP client for one publiq API.
 *
 * Adds the bearer token, serializes JSON (or multipart) bodies, turns non-2xx responses into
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
    /** Aborts this client's requests, e.g. when the MCP client cancels the tool call. */
    private readonly signal?: AbortSignal,
  ) {}

  /** A client for the same API whose requests are aborted when `signal` is. Shares the tokens. */
  withSignal(signal: AbortSignal): PubliqHttpClient {
    return new PubliqHttpClient(this.baseUrl, this.tokens, signal);
  }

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
    let body: string | FormData | undefined;
    if (options.form) {
      // No content-type header: fetch sets it, including the multipart boundary.
      body = options.form;
    } else if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    const fetched = await fetchWithTimeout(buildUrl(this.baseUrl, path, options.query), {
      method,
      headers,
      body,
      signal: this.signal,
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
      // Origin and path only: the query string holds the model's search text.
      detail: `Expected JSON from ${describeEndpoint(response.url)}, but the body could not be parsed.`,
    });
  }
}

/** Longest problem text passed on to the model; upstream text is untrusted and can be huge. */
const MAX_PROBLEM_TEXT = 500;
const MAX_SCHEMA_ERRORS = 20;

const problemText = z
  .string()
  .transform((value) => value.slice(0, MAX_PROBLEM_TEXT))
  .optional()
  .catch(undefined);

/**
 * The RFC 7807 fields this client uses. Each field falls back to `undefined` when it has an
 * unexpected shape, so a malformed error body can never crash the error handling itself.
 */
const problemSchema = z.object({
  type: problemText,
  title: problemText,
  detail: problemText,
  schemaErrors: z
    .array(z.object({ jsonPointer: z.string().max(MAX_PROBLEM_TEXT), error: problemText }))
    .transform((errors) =>
      errors.slice(0, MAX_SCHEMA_ERRORS).map((schemaError) => ({
        jsonPointer: schemaError.jsonPointer,
        error: schemaError.error ?? "invalid",
      })),
    )
    .optional()
    .catch(undefined),
});

/** Parses an error body as RFC 7807 problem details, or synthesizes one (e.g. for HTML pages). */
function parseProblem(response: Response, text: string): ProblemDetails {
  const fallback = { title: response.statusText || "Request failed" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fallback;
  }
  const problem = problemSchema.safeParse(parsed);
  if (!problem.success) return fallback;
  return { ...problem.data, title: problem.data.title ?? fallback.title };
}

/** `https://host/path` without the query string, for error messages. */
function describeEndpoint(url: string): string {
  if (!url) return "the publiq API";
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

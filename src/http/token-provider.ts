import { z } from "zod";
import { PubliqApiError } from "./errors.js";
import { fetchWithTimeout } from "./fetch.js";

/** Supplies bearer tokens for publiq API requests. */
export interface TokenProvider {
  /** Returns a valid access token, requesting a new one when none is cached. */
  getToken(): Promise<string>;
  /**
   * Drops `token` from the cache so the next {@link getToken} call fetches a fresh one.
   * Does nothing when the cache already holds a newer token, e.g. because a concurrent
   * request refreshed it first.
   */
  invalidate(token: string): void;
}

/** Refresh this long before the reported expiry, so a token never expires mid-request. */
const EXPIRY_MARGIN_MS = 30_000;

/** The part of the OAuth2 token response this provider needs (RFC 6749, section 5.1). */
const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});

/**
 * Obtains client access tokens with the OAuth2 client-credentials flow and caches them until
 * shortly before they expire. Concurrent callers share one in-flight token request.
 *
 * See https://docs.publiq.be/docs/authentication/methods/client-access-token.
 */
export class ClientCredentialsTokenProvider implements TokenProvider {
  private cached: { token: string; expiresAt: number } | undefined;
  private pending: Promise<string> | undefined;

  /**
   * @param authUrl - Base URL of the UiTiD authorization server.
   * @param clientId - publiq client id.
   * @param clientSecret - publiq client secret.
   * @param now - Clock, injectable for tests.
   */
  constructor(
    private readonly authUrl: string,
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly now: () => number = Date.now,
  ) {}

  async getToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt > this.now()) return this.cached.token;
    this.pending ??= this.requestToken().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  invalidate(token: string): void {
    if (this.cached?.token === token) this.cached = undefined;
  }

  private async requestToken(): Promise<string> {
    const { response, text } = await fetchWithTimeout(
      new URL("/realms/uitid/protocol/openid-connect/token", this.authUrl),
      {
        method: "POST",
        // A redirect would resend the form, client secret included, to another address.
        redirect: "error",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: this.clientId,
          client_secret: this.clientSecret,
        }),
      },
    );
    if (!response.ok) {
      // The OAuth error body may echo request details, so only its error code is surfaced.
      const body = parseJson(text) as { error?: unknown } | null | undefined;
      throw new PubliqApiError(response.status, {
        title: "Could not obtain an access token",
        detail: `The authorization server answered "${oauthErrorCode(body) ?? response.statusText}". Check UITDATABANK_CLIENT_ID and UITDATABANK_CLIENT_SECRET.`,
      });
    }
    const parsed = tokenResponseSchema.safeParse(parseJson(text));
    if (!parsed.success) {
      throw new PubliqApiError(response.status, {
        title: "Could not obtain an access token",
        detail: "The authorization server answered without a usable access_token and expires_in.",
      });
    }
    const body = parsed.data;
    this.cached = {
      token: body.access_token,
      expiresAt: this.now() + body.expires_in * 1000 - EXPIRY_MARGIN_MS,
    };
    return body.access_token;
  }
}

/** Parses JSON, or returns `undefined` when the text is not JSON (e.g. an HTML error page). */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The OAuth `error` code (e.g. `invalid_client`), if it looks like one. Anything else is dropped. */
function oauthErrorCode(body: { error?: unknown } | null | undefined): string | undefined {
  const code = body?.error;
  return typeof code === "string" && /^[\w.-]{1,64}$/.test(code) ? code : undefined;
}

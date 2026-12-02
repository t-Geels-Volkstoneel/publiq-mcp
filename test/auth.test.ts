import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { PubliqApiError } from "../src/http/errors.js";
import { PubliqHttpClient } from "../src/http/publiq-http-client.js";
import { ClientCredentialsTokenProvider } from "../src/http/token-provider.js";
import {
  MOCK_CLIENT_ID,
  MOCK_CLIENT_SECRET,
  startMockServer,
  type MockServer,
} from "../src/mock/server.js";

let mock: MockServer | undefined;
afterEach(async () => {
  await mock?.close();
  mock = undefined;
});

describe("ClientCredentialsTokenProvider", () => {
  it("caches the token and shares one request between concurrent callers", async () => {
    mock = await startMockServer();
    const tokens = new ClientCredentialsTokenProvider(
      mock.urls.auth,
      MOCK_CLIENT_ID,
      MOCK_CLIENT_SECRET,
    );

    const [first, second] = await Promise.all([tokens.getToken(), tokens.getToken()]);
    expect(first).toBe(second);
    expect(await tokens.getToken()).toBe(first);
  });

  it("requests a new token shortly before the cached one expires", async () => {
    mock = await startMockServer();
    let now = 0;
    const tokens = new ClientCredentialsTokenProvider(
      mock.urls.auth,
      MOCK_CLIENT_ID,
      MOCK_CLIENT_SECRET,
      () => now,
    );

    const first = await tokens.getToken();
    now = 3600 * 1000 - 1000; // within the refresh margin of the mock's one-hour tokens
    expect(await tokens.getToken()).not.toBe(first);
  });

  it("explains rejected credentials without echoing the secret", async () => {
    mock = await startMockServer();
    const tokens = new ClientCredentialsTokenProvider(mock.urls.auth, MOCK_CLIENT_ID, "wrong");

    const error = await tokens.getToken().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PubliqApiError);
    expect(String(error)).toContain("invalid_client");
    expect(String(error)).not.toContain("wrong");
  });
});

describe("PubliqHttpClient", () => {
  it("retries once with a fresh token when the API answers 401", async () => {
    let clock = new Date("2026-01-01T00:00:00Z");
    mock = await startMockServer({ tokenTtlSeconds: 60, now: () => clock });
    // The provider's own clock never advances, so only the 401 can trigger a refresh.
    const tokens = new ClientCredentialsTokenProvider(
      mock.urls.auth,
      MOCK_CLIENT_ID,
      MOCK_CLIENT_SECRET,
      () => 0,
    );
    const http = new PubliqHttpClient(mock.urls.search, tokens);
    await http.request("GET", "/events/");

    clock = new Date("2026-01-01T00:05:00Z"); // the mock now considers the token expired

    await expect(http.request("GET", "/events/")).resolves.toMatchObject({ totalItems: 0 });
  });

  it("keeps a token another request already refreshed", async () => {
    mock = await startMockServer();
    const tokens = new ClientCredentialsTokenProvider(
      mock.urls.auth,
      MOCK_CLIENT_ID,
      MOCK_CLIENT_SECRET,
    );
    const stale = await tokens.getToken();
    tokens.invalidate(stale);
    const fresh = await tokens.getToken();

    tokens.invalidate(stale); // a second request that also failed with the stale token
    expect(await tokens.getToken()).toBe(fresh);
  });

  it("turns problem+json responses into PubliqApiError", async () => {
    mock = await startMockServer();
    const http = new PubliqHttpClient(mock.urls.entry);

    const error = await http
      .request("GET", "/events/does-not-exist")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PubliqApiError);
    expect((error as PubliqApiError).status).toBe(404);
  });
});

/** Starts a throwaway HTTP server that answers every request with the given status and body. */
async function startFakeApi(status: number, body: string) {
  const server = createHttpServer((_request, response) => {
    response.writeHead(status).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { url, close };
}

describe("unexpected upstream responses", () => {
  it("reports a 200 response that is not JSON as an API error, not a crash", async () => {
    const api = await startFakeApi(200, "<html>maintenance</html>");
    try {
      const error = await new PubliqHttpClient(api.url)
        .request("GET", "/terms")
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(PubliqApiError);
      expect(String(error)).toContain("could not be parsed");
    } finally {
      await api.close();
    }
  });

  it("handles an error body that is valid JSON but not an object", async () => {
    const api = await startFakeApi(502, "null");
    try {
      const error = await new PubliqHttpClient(api.url)
        .request("GET", "/terms")
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(PubliqApiError);
      expect((error as PubliqApiError).status).toBe(502);
    } finally {
      await api.close();
    }
  });

  it("rejects a token response without an access token", async () => {
    const api = await startFakeApi(200, JSON.stringify({ token_type: "Bearer" }));
    try {
      const tokens = new ClientCredentialsTokenProvider(api.url, "id", "secret");
      await expect(tokens.getToken()).rejects.toThrow(/access_token/);
    } finally {
      await api.close();
    }
  });

  it("names the host when a service cannot be reached", async () => {
    const api = await startFakeApi(200, "{}");
    await api.close(); // nothing listens on this port any more

    await expect(new PubliqHttpClient(api.url).request("GET", "/terms")).rejects.toThrow(
      `Could not reach ${api.url}`,
    );
  });
});

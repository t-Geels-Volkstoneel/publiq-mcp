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

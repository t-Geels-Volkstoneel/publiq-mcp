import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("defaults to the mock environment, which needs no credentials", () => {
    expect(loadConfig({})).toEqual({ environment: "mock", readOnly: false, serveGuide: true });
  });

  it("uses publiq's test URLs with credentials", () => {
    const config = loadConfig({
      UITDATABANK_ENV: "test",
      UITDATABANK_CLIENT_ID: "id",
      UITDATABANK_CLIENT_SECRET: "secret",
      UITDATABANK_READ_ONLY: "true",
    });
    expect(config).toMatchObject({
      environment: "test",
      readOnly: true,
      urls: {
        auth: "https://account-test.uitid.be",
        entry: "https://io-test.uitdatabank.be",
        search: "https://search-test.uitdatabank.be",
      },
    });
  });

  it("lets individual URLs be overridden", () => {
    const config = loadConfig({
      UITDATABANK_ENV: "production",
      UITDATABANK_CLIENT_ID: "id",
      UITDATABANK_CLIENT_SECRET: "secret",
      UITDATABANK_ENTRY_URL: "http://localhost:4100",
    });
    expect(config).toMatchObject({
      urls: { entry: "http://localhost:4100", search: "https://search.uitdatabank.be" },
    });
  });

  it("refuses to send credentials to a remote URL over plain http", () => {
    expect(() =>
      loadConfig({
        UITDATABANK_ENV: "test",
        UITDATABANK_CLIENT_ID: "id",
        UITDATABANK_CLIENT_SECRET: "secret",
        UITDATABANK_AUTH_URL: "http://account-test.uitid.be",
      }),
    ).toThrow(/https/);
  });

  it("rejects a URL override with a path, which the clients would silently drop", () => {
    expect(() =>
      loadConfig({
        UITDATABANK_ENV: "test",
        UITDATABANK_CLIENT_ID: "id",
        UITDATABANK_CLIENT_SECRET: "secret",
        UITDATABANK_ENTRY_URL: "https://example.org/uitdatabank",
      }),
    ).toThrow(/origin/);
  });

  it("does not fall back to the mock when credentials are set without an environment", () => {
    expect(() =>
      loadConfig({ UITDATABANK_CLIENT_ID: "id", UITDATABANK_CLIENT_SECRET: "secret" }),
    ).toThrow(/UITDATABANK_ENV is not/);
  });

  it("treats empty variables as unset, as MCP client configs often pass them", () => {
    expect(
      loadConfig({ UITDATABANK_ENV: "", UITDATABANK_CLIENT_ID: "", UITDATABANK_ENTRY_URL: "" }),
    ).toEqual({ environment: "mock", readOnly: false, serveGuide: true });
  });

  it("serves the guide unless UITDATABANK_SERVE_GUIDE turns it off", () => {
    expect(loadConfig({ UITDATABANK_SERVE_GUIDE: "" })).toMatchObject({ serveGuide: true });
    expect(loadConfig({ UITDATABANK_SERVE_GUIDE: "false" })).toMatchObject({ serveGuide: false });
    expect(loadConfig({ UITDATABANK_SERVE_GUIDE: "0" })).toMatchObject({ serveGuide: false });
  });

  it("requires credentials outside the mock", () => {
    expect(() => loadConfig({ UITDATABANK_ENV: "production" })).toThrow(ConfigError);
  });

  it("rejects unknown environments", () => {
    expect(() => loadConfig({ UITDATABANK_ENV: "staging" })).toThrow(/UITDATABANK_ENV/);
  });
});

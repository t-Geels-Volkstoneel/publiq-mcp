import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("defaults to the mock environment, which needs no credentials", () => {
    expect(loadConfig({})).toEqual({ environment: "mock", readOnly: false });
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

  it("requires credentials outside the mock", () => {
    expect(() => loadConfig({ UITDATABANK_ENV: "production" })).toThrow(ConfigError);
  });

  it("rejects unknown environments", () => {
    expect(() => loadConfig({ UITDATABANK_ENV: "staging" })).toThrow(/UITDATABANK_ENV/);
  });
});

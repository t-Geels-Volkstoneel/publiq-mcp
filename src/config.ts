import { z } from "zod";

/** The publiq environments this server can talk to. `mock` runs an in-process fake. */
const ENVIRONMENTS = ["mock", "test", "production"] as const;
type Environment = (typeof ENVIRONMENTS)[number];

/** Base URLs of every publiq service the server calls. */
export interface ServiceUrls {
  /** OAuth2 authorization server (UiTiD). */
  auth: string;
  /** UiTdatabank Entry API: writes and single-event reads. */
  entry: string;
  /** UiTdatabank Search API: searching events and places. */
  search: string;
  /** Taxonomy API: event types and themes. */
  taxonomy: string;
}

const PUBLIQ_URLS: Record<Exclude<Environment, "mock">, ServiceUrls> = {
  test: {
    auth: "https://account-test.uitid.be",
    entry: "https://io-test.uitdatabank.be",
    search: "https://search-test.uitdatabank.be",
    taxonomy: "https://taxonomy.uitdatabank.be",
  },
  production: {
    auth: "https://account.uitid.be",
    entry: "https://io.uitdatabank.be",
    search: "https://search.uitdatabank.be",
    taxonomy: "https://taxonomy.uitdatabank.be",
  },
};

/** Fully resolved configuration for a real (non-mock) environment. */
interface RemoteConfig {
  environment: "test" | "production";
  clientId: string;
  clientSecret: string;
  readOnly: boolean;
  urls: ServiceUrls;
}

/** Configuration for the in-process mock: no credentials, URLs are known after start-up. */
interface MockConfig {
  environment: "mock";
  readOnly: boolean;
}

type Config = RemoteConfig | MockConfig;

/** Thrown when environment variables are missing or invalid. */
export class ConfigError extends Error {
  override name = "ConfigError";
}

const booleanFlag = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((value) => value === "true" || value === "1");

const optionalUrl = z.url().optional();

const envSchema = z.object({
  UITDATABANK_ENV: z.enum(ENVIRONMENTS).default("mock"),
  UITDATABANK_CLIENT_ID: z.string().trim().min(1).optional(),
  UITDATABANK_CLIENT_SECRET: z.string().trim().min(1).optional(),
  UITDATABANK_READ_ONLY: booleanFlag,
  UITDATABANK_AUTH_URL: optionalUrl,
  UITDATABANK_ENTRY_URL: optionalUrl,
  UITDATABANK_SEARCH_URL: optionalUrl,
  UITDATABANK_TAXONOMY_URL: optionalUrl,
});

/**
 * Reads the server configuration from environment variables.
 *
 * Defaults to the `mock` environment so the server is usable without publiq credentials.
 * Individual service URLs can be overridden, e.g. to point at a standalone mock server.
 *
 * @param env - The environment to read, normally `process.env`.
 * @returns The validated configuration.
 * @throws {ConfigError} When a variable is invalid or credentials are missing for test/production.
 */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  const vars = parsed.data;

  if (vars.UITDATABANK_ENV === "mock") {
    return { environment: "mock", readOnly: vars.UITDATABANK_READ_ONLY };
  }

  if (!vars.UITDATABANK_CLIENT_ID || !vars.UITDATABANK_CLIENT_SECRET) {
    throw new ConfigError(
      `UITDATABANK_CLIENT_ID and UITDATABANK_CLIENT_SECRET are required when UITDATABANK_ENV is "${vars.UITDATABANK_ENV}". ` +
        "Request client credentials on https://platform.publiq.be, or set UITDATABANK_ENV=mock to try the server without them.",
    );
  }

  const defaults = PUBLIQ_URLS[vars.UITDATABANK_ENV];
  return {
    environment: vars.UITDATABANK_ENV,
    clientId: vars.UITDATABANK_CLIENT_ID,
    clientSecret: vars.UITDATABANK_CLIENT_SECRET,
    readOnly: vars.UITDATABANK_READ_ONLY,
    urls: {
      auth: vars.UITDATABANK_AUTH_URL ?? defaults.auth,
      entry: vars.UITDATABANK_ENTRY_URL ?? defaults.entry,
      search: vars.UITDATABANK_SEARCH_URL ?? defaults.search,
      taxonomy: vars.UITDATABANK_TAXONOMY_URL ?? defaults.taxonomy,
    },
  };
}

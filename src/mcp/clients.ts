import type { ServiceUrls } from "../config.js";
import { PubliqHttpClient } from "../http/publiq-http-client.js";
import { ClientCredentialsTokenProvider } from "../http/token-provider.js";
import { EntryApi } from "../uitdatabank/entry-api.js";
import { SearchApi } from "../uitdatabank/search-api.js";
import { TaxonomyApi } from "../uitdatabank/taxonomy-api.js";

/** The API clients the MCP tools depend on. */
export interface UitdatabankClients {
  entryApi: EntryApi;
  searchApi: SearchApi;
  taxonomyApi: TaxonomyApi;
}

/**
 * Wires the API clients for one environment. Entry and Search API share a single
 * client-credentials token; the Taxonomy API is public.
 */
export function createClients(
  urls: ServiceUrls,
  clientId: string,
  clientSecret: string,
): UitdatabankClients {
  const tokens = new ClientCredentialsTokenProvider(urls.auth, clientId, clientSecret);
  return {
    entryApi: new EntryApi(new PubliqHttpClient(urls.entry, tokens), urls.entry),
    searchApi: new SearchApi(new PubliqHttpClient(urls.search, tokens)),
    taxonomyApi: new TaxonomyApi(new PubliqHttpClient(urls.taxonomy)),
  };
}

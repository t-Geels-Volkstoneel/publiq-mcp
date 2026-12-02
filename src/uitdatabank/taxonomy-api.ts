import type { PubliqHttpClient } from "../http/publiq-http-client.js";
import type { Term } from "./types.js";

/**
 * Read-only wrapper around the public Taxonomy API, which lists the event types and themes
 * an event can be classified with. See https://docs.publiq.be/docs/uitdatabank/taxonomy-api/terms.
 */
export class TaxonomyApi {
  private terms: Promise<Term[]> | undefined;

  constructor(private readonly http: PubliqHttpClient) {}

  /**
   * Returns the terms applicable to events. The taxonomy rarely changes, so the list is
   * fetched once per server process; a failed fetch is not cached.
   */
  async getEventTerms(): Promise<Term[]> {
    this.terms ??= this.fetchEventTerms().catch((error: unknown) => {
      this.terms = undefined;
      throw error;
    });
    return this.terms;
  }

  private async fetchEventTerms(): Promise<Term[]> {
    const response = await this.http.request<{ terms: Term[] }>("GET", "/terms");
    return response.terms.filter((term) => term.scope.includes("events"));
  }
}

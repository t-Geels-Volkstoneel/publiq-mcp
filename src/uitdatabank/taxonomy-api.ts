import type { PubliqHttpClient } from "../http/publiq-http-client.js";
import { z } from "zod";
import type { Term } from "./types.js";

/**
 * The fields of `GET /terms` this server uses. Validated, so an unexpected answer gives a
 * clear error instead of "Cannot read properties of undefined" deep inside a tool.
 */
const termsResponseSchema = z.object({
  terms: z.array(
    z.object({
      id: z.string(),
      domain: z.string(),
      // Loose on purpose: one odd translation must not hide the whole taxonomy.
      name: z.record(z.string(), z.string()),
      scope: z.array(z.string()).default([]),
    }),
  ),
});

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
    const response = termsResponseSchema.parse(await this.http.request("GET", "/terms"));
    return response.terms.filter((term) => term.scope.includes("events"));
  }
}

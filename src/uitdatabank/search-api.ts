import type { PubliqHttpClient } from "../http/publiq-http-client.js";
import type { WorkflowStatus } from "./schemas.js";
import type { EventDocument, PagedCollection, PlaceDocument } from "./types.js";

/** Filters for {@link SearchApi.searchEvents}. All are optional. */
interface EventSearch {
  text?: string;
  /** Advanced Lucene query, e.g. `labels:foo AND terms.id:0.50.4.0.0`. */
  q?: string;
  /**
   * Restrict to these workflow statuses. When set, Search API's default filters on
   * workflow status and availability are lifted, so drafts and past events are found too.
   */
  workflowStatus?: WorkflowStatus[];
  dateFrom?: string;
  dateTo?: string;
  locationId?: string;
  organizerId?: string;
  labels?: string[];
  start?: number;
  limit?: number;
}

/** Filters for {@link SearchApi.searchPlaces}. */
interface PlaceSearch {
  text?: string;
  postalCode?: string;
  limit?: number;
}

/**
 * Read-only wrapper around the UiTdatabank Search API.
 * See https://docs.publiq.be/docs/uitdatabank/search-api/introduction.
 */
export class SearchApi {
  constructor(private readonly http: PubliqHttpClient) {}

  async searchEvents(search: EventSearch): Promise<PagedCollection<EventDocument>> {
    const { workflowStatus, labels, ...rest } = search;
    const includesUnpublished = workflowStatus !== undefined && workflowStatus.length > 0;
    return this.http.request("GET", "/events/", {
      query: {
        ...rest,
        embed: true,
        "labels[]": labels,
        // Search API combines multiple workflow statuses with a comma.
        workflowStatus: includesUnpublished ? workflowStatus.join(",") : undefined,
        // Drafts are never "available", so the availability filters must go too.
        // See https://docs.publiq.be/docs/uitdatabank/search-api/filters/default-filters.
        availableFrom: includesUnpublished ? "*" : undefined,
        availableTo: includesUnpublished ? "*" : undefined,
      },
    });
  }

  async searchPlaces(search: PlaceSearch): Promise<PagedCollection<PlaceDocument>> {
    return this.http.request("GET", "/places/", { query: { ...search, embed: true } });
  }
}

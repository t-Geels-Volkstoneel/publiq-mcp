import { z } from "zod";
import { PubliqApiError } from "../http/errors.js";
import type { PubliqHttpClient } from "../http/publiq-http-client.js";
import type { WorkflowStatus } from "./schemas.js";
import type { EventDocument, OrganizerDocument, PagedCollection, PlaceDocument } from "./types.js";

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

/** Filters for {@link SearchApi.searchOrganizers}. */
interface OrganizerSearch {
  /** Matches names that start with, or contain a word starting with, this text. */
  name?: string;
  /** Exact website; publiq ignores differences such as `www.` or a trailing slash. */
  website?: string;
  limit?: number;
}

/**
 * Read-only wrapper around the UiTdatabank Search API.
 * See https://docs.publiq.be/docs/uitdatabank/search-api/introduction.
 */
export class SearchApi {
  constructor(private readonly http: PubliqHttpClient) {}

  /** The same API, with every request aborted when `signal` is (see `EntryApi.withSignal`). */
  withSignal(signal: AbortSignal): SearchApi {
    return new SearchApi(this.http.withSignal(signal));
  }

  async searchEvents(search: EventSearch): Promise<PagedCollection<EventDocument>> {
    const { workflowStatus, labels, ...rest } = search;
    const includesUnpublished = workflowStatus !== undefined && workflowStatus.length > 0;
    const response = await this.http.request("GET", "/events/", {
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
    return parsePage<EventDocument>(response);
  }

  async searchPlaces(search: PlaceSearch): Promise<PagedCollection<PlaceDocument>> {
    const response = await this.http.request("GET", "/places/", {
      query: { ...search, embed: true },
    });
    return parsePage<PlaceDocument>(response);
  }

  /** See https://docs.publiq.be/docs/uitdatabank/entry-api/organizers/finding-and-reusing-organizers. */
  async searchOrganizers(search: OrganizerSearch): Promise<PagedCollection<OrganizerDocument>> {
    const response = await this.http.request("GET", "/organizers/", {
      query: { ...search, embed: true },
    });
    return parsePage<OrganizerDocument>(response);
  }
}

/**
 * The parts of a Search API page the summaries rely on. Members are checked one by one, so a
 * single odd document is left out instead of failing the whole search with a TypeError.
 */
const pageSchema = z.object({
  itemsPerPage: z.number().catch(0),
  totalItems: z.number(),
  member: z.array(z.unknown()),
});
const memberSchema = z.looseObject({ "@id": z.string() });

function parsePage<T>(response: unknown): PagedCollection<T> {
  const page = pageSchema.safeParse(response);
  if (!page.success) {
    throw new PubliqApiError(200, {
      title: "Unexpected response",
      detail: "The Search API answered without totalItems and member.",
    });
  }
  const member = page.data.member.filter((item) => memberSchema.safeParse(item).success);
  // Only `@id` is checked here; the summaries read every other field defensively.
  return { ...page.data, member: member as T[] };
}

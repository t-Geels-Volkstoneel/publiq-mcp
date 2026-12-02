import type {
  EventDocument,
  OrganizerDocument,
  PagedCollection,
  PlaceDocument,
} from "../uitdatabank/types.js";
import { sameWebsite } from "./organizer-store.js";
import { MockProblem } from "./problems.js";

const DEFAULT_LIMIT = 30;
/** Search API's own maximum page size. */
const MAX_LIMIT = 2000;
const PUBLISHED = ["READY_FOR_VALIDATION", "APPROVED"];
/** Search API's wildcard that disables a default filter. */
const ANY = "*";

/**
 * Implements the subset of `GET /events/` that the MCP server uses, including Search API's
 * default filters: only published events that are currently available.
 * See https://docs.publiq.be/docs/uitdatabank/search-api/filters/default-filters.
 */
export function searchEvents(
  events: EventDocument[],
  params: URLSearchParams,
  now: Date,
): PagedCollection<EventDocument | { "@id": string; "@type": string }> {
  if (params.has("q")) {
    throw new MockProblem({
      status: 400,
      title: "Not supported by the mock",
      detail:
        "The mock Search API does not support advanced 'q' queries. Use 'text' and the other filters.",
    });
  }
  const nowMs = now.getTime();
  const workflowStatuses = listParam(params, "workflowStatus");
  const availableFrom = params.get("availableFrom");
  const availableTo = params.get("availableTo");
  const labels = listParam(params, "labels");

  const matches = events.filter(
    (event) =>
      matchesWorkflowStatus(event, workflowStatuses) &&
      (availableFrom === ANY || !event.availableFrom || Date.parse(event.availableFrom) <= nowMs) &&
      (availableTo === ANY || !event.availableTo || Date.parse(event.availableTo) >= nowMs) &&
      matchesText(event, params.get("text")) &&
      overlaps(event, params.get("dateFrom"), params.get("dateTo")) &&
      endsWithId(event.location?.["@id"], params.get("locationId")) &&
      endsWithId(
        (event.organizer as { "@id"?: string } | undefined)?.["@id"],
        params.get("organizerId"),
      ) &&
      labels.every((label) => event.labels?.includes(label)),
  );
  return page(matches, params, "Event");
}

/** Implements the subset of `GET /places/` that the MCP server uses. */
export function searchPlaces(places: PlaceDocument[], params: URLSearchParams) {
  const postalCode = params.get("postalCode");
  const matches = places.filter(
    (place) =>
      matchesText(place, params.get("text")) &&
      (!postalCode ||
        Object.values(place.address ?? {}).some((address) => address.postalCode === postalCode)),
  );
  return page(matches, params, "Place");
}

/**
 * Implements the subset of `GET /organizers/` that the MCP server uses: `name` matches from the start
 * of any word in the name, `website` ignores `www.` and a trailing slash. Only `ACTIVE`
 * organizers are returned, like Search API's default filter.
 */
export function searchOrganizers(organizers: OrganizerDocument[], params: URLSearchParams) {
  const name = params.get("name")?.toLowerCase();
  const website = params.get("website");
  const matches = organizers.filter(
    (organizer) =>
      organizer.workflowStatus === "ACTIVE" &&
      (!name ||
        Object.values(organizer.name).some((value) =>
          ` ${value.toLowerCase()}`.includes(` ${name}`),
        )) &&
      (!website || sameWebsite(organizer.url, website)),
  );
  return page(matches, params, "Organizer");
}

/** Applies paging, and returns only references unless `embed=true`, like Search API. */
function page<T extends { "@id": string }>(
  items: T[],
  params: URLSearchParams,
  type: "Event" | "Place" | "Organizer",
) {
  const start = pagingParam(params, "start", 0);
  const limit = Math.min(pagingParam(params, "limit", DEFAULT_LIMIT), MAX_LIMIT);
  const embed = params.get("embed") === "true";
  const member = items
    .slice(start, start + limit)
    .map((item) => (embed ? item : { "@id": item["@id"], "@type": type }));
  return {
    "@context": "http://www.w3.org/ns/hydra/context.jsonld",
    "@type": "PagedCollection",
    itemsPerPage: limit,
    totalItems: items.length,
    member,
  };
}

/** Reads `start` or `limit`: a whole number of at least 0, else a 400 like Search API. */
function pagingParam(params: URLSearchParams, name: string, fallback: number): number {
  const raw = params.get(name);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new MockProblem({
      status: 400,
      title: "Invalid query parameter",
      detail: `${name} must be a whole number of 0 or more.`,
    });
  }
  return value;
}

/**
 * Reads a multi-valued parameter in every spelling publiq documents: comma-separated
 * (`workflowStatus=A,B`, per the OpenAPI spec), repeated, with brackets (`labels[]=x`) and
 * with quotes around the value (`labels="ook voor kinderen"`, per the filter guides).
 */
function listParam(params: URLSearchParams, name: string): string[] {
  return [...params.getAll(name), ...params.getAll(`${name}[]`)]
    .flatMap((value) => value.split(","))
    .map((value) => value.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
}

function matchesWorkflowStatus(event: EventDocument, requested: string[]): boolean {
  const allowed = requested.length > 0 ? requested : PUBLISHED;
  return allowed.includes(ANY) || allowed.includes(event.workflowStatus);
}

/** Case-insensitive match on every word, against the whole document's text. */
function matchesText(document: object, text: string | null): boolean {
  if (!text) return true;
  const haystack = JSON.stringify(document).toLowerCase();
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

function overlaps(event: EventDocument, dateFrom: string | null, dateTo: string | null): boolean {
  if (dateFrom && event.endDate && Date.parse(event.endDate) < Date.parse(dateFrom)) return false;
  if (dateTo && event.startDate && Date.parse(event.startDate) > Date.parse(dateTo)) return false;
  return true;
}

function endsWithId(reference: string | undefined, id: string | null): boolean {
  return !id || (reference?.endsWith(`/${id}`) ?? false);
}

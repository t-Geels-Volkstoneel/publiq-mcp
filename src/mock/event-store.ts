import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  bookingAvailabilitySchema,
  bookingInfoSchema,
  calendarSchema,
  contactPointSchema,
  languageSchema,
  localizedTextSchema,
  priceInfoSchema,
  statusSchema,
  typicalAgeRangeSchema,
  withBasePriceName,
  type BookingAvailability,
  type BookingInfo,
  type Calendar,
  type PriceInfo,
  type Status,
} from "../uitdatabank/schemas.js";
import type { EventDocument, PlaceDocument, Term } from "../uitdatabank/types.js";
import placesFixture from "./fixtures/places.json" with { type: "json" };
import termsFixture from "./fixtures/terms.json" with { type: "json" };
import { EVENT_GALLERY, ImageStore } from "./image-store.js";
import {
  basePriceWithoutName,
  forbidden,
  invalidData,
  invalidWorkflowStatusTransition,
  notFound,
  parseBody,
} from "./problems.js";

const referenceSchema = z.object({ "@id": z.string() });

/** `POST /events` body, structurally validated; reference checks happen in {@link EventStore}. */
const newEventSchema = z.intersection(
  calendarSchema,
  z.object({
    mainLanguage: languageSchema,
    name: localizedTextSchema,
    description: localizedTextSchema.optional(),
    // The docs examples send only `id`; the official schema also allows `domain`. Accept both.
    terms: z.array(z.object({ id: z.string(), domain: z.string().optional() })).min(1),
    location: referenceSchema,
    organizer: referenceSchema.optional(),
    typicalAgeRange: typicalAgeRangeSchema.optional(),
    priceInfo: priceInfoSchema.optional(),
    bookingInfo: bookingInfoSchema.optional(),
    contactPoint: contactPointSchema.optional(),
    labels: z.array(z.string()).optional(),
    mediaObject: z.array(referenceSchema).optional(),
    workflowStatus: z.enum(["DRAFT", "READY_FOR_VALIDATION"]).optional(),
    availableFrom: z.iso.datetime({ offset: true }).optional(),
  }),
);

const PROPERTY_SCHEMAS = {
  typicalAgeRange: typicalAgeRangeSchema,
  priceInfo: priceInfoSchema,
  bookingInfo: bookingInfoSchema,
  contactPoint: contactPointSchema,
} as const;

/** The mock's stored event: the public document plus who may edit it. */
interface StoredEvent {
  creator: string;
  document: EventDocument;
}

/** Id of the client every fixture-created event belongs to, so tests can provoke a 403. */
const OTHER_CREATOR = "someone-else@clients";

/**
 * In-memory implementation of the Entry API's event rules.
 *
 * Mirrors the documented server-side behaviour that matters to clients: references must exist,
 * exactly one event type, the name must exist in the main language, workflow transitions,
 * creator-only edits, and derived properties such as start/end date and top-level status.
 */
export class EventStore {
  private readonly events = new Map<string, StoredEvent>();
  private readonly places: PlaceDocument[];
  readonly terms: Term[] = termsFixture.terms;

  /**
   * @param baseUrl - Public base URL of the mock, used in JSON-LD `@id`s.
   * @param now - Clock, injectable for tests.
   * @param images - Uploaded images that events can link to.
   */
  constructor(
    private readonly baseUrl: string,
    private readonly now: () => Date = () => new Date(),
    readonly images: ImageStore = new ImageStore(baseUrl),
  ) {
    this.places = placesFixture.places.map(({ id, ...place }) => ({
      ...place,
      "@id": this.url(`/places/${id}`),
    }));
  }

  allEvents(): EventDocument[] {
    return [...this.events.values()].map((stored) => stored.document);
  }

  allPlaces(): PlaceDocument[] {
    return this.places;
  }

  /** Implements `POST /events`. */
  create(body: unknown, creator: string): EventDocument {
    const input = parseBody(newEventSchema, body);
    const id = randomUUID();
    const timestamp = this.now().toISOString();

    if (!input.name[input.mainLanguage]) {
      throw invalidData([
        {
          jsonPointer: `/name/${input.mainLanguage}`,
          error: "Required property in mainLanguage is missing.",
        },
      ]);
    }
    const terms = this.resolveTerms(input.terms.map((term) => term.id));
    const images = this.images.resolve(input.mediaObject ?? [], "/mediaObject");
    for (const [index, term] of input.terms.entries()) {
      if (term.domain && term.domain !== terms[index]?.domain) {
        throw invalidData([
          {
            jsonPointer: `/terms/${index}/domain`,
            error: `Term ${term.id} is not a ${term.domain}.`,
          },
        ]);
      }
    }

    // Shape matches a real io-test document created with the docs example (see test fixtures).
    const document = withoutUndefined({
      "@id": this.url(`/events/${id}`),
      "@context": "/contexts/event",
      mainLanguage: input.mainLanguage,
      name: input.name,
      description: input.description,
      terms,
      location: this.resolvePlace(input.location["@id"]),
      organizer: input.organizer,
      typicalAgeRange: input.typicalAgeRange ?? "-",
      priceInfo: input.priceInfo && withBasePriceName(input.priceInfo),
      bookingInfo: input.bookingInfo && withDefaultUrlLabel(input.bookingInfo),
      contactPoint: input.contactPoint,
      labels: input.labels,
      workflowStatus: input.workflowStatus ?? "DRAFT",
      availableFrom: input.availableFrom,
      created: timestamp,
      modified: timestamp,
      creator,
      calendarType: input.calendarType,
      attendanceMode: "offline",
      audience: { audienceType: "everyone" },
      languages: [input.mainLanguage],
      completedLanguages: [input.mainLanguage],
    }) as EventDocument;
    this.applyCalendar(document, input);
    this.images.setImages(document, EVENT_GALLERY, images);
    this.events.set(id, { creator, document });
    return document;
  }

  /** Implements `GET /events/{id}`. Events are publicly readable, also when deleted. */
  get(eventId: string): EventDocument {
    const stored = this.events.get(eventId);
    if (!stored) throw notFound(`The event with id "${eventId}" was not found.`);
    return stored.document;
  }

  /**
   * Runs a change on an event the caller may edit, then bumps `modified`.
   *
   * A deleted event can still be changed: the Entry API accepts and stores such changes (seen on
   * io-test, December 2026). Only publishing it again is refused, in {@link setWorkflowStatus}.
   *
   * @throws 404 when the event does not exist; 403 when the caller is not its creator.
   */
  update(eventId: string, editor: string, change: (event: EventDocument) => void): void {
    const stored = this.events.get(eventId);
    if (!stored) {
      throw notFound(`The event with id "${eventId}" was not found.`);
    }
    if (stored.creator !== editor) {
      throw forbidden(`You do not have permission to edit event "${eventId}".`);
    }
    change(stored.document);
    stored.document.modified = this.now().toISOString();
  }

  /** Adds an event created by another client, to exercise permission errors. */
  seedForeignEvent(body: unknown): EventDocument {
    return this.create(body, OTHER_CREATOR);
  }

  // --- Operations used by the granular PUT/DELETE endpoints -------------------------------

  setWorkflowStatus(event: EventDocument, body: unknown): void {
    const input = parseBody(
      z.object({
        workflowStatus: z.literal("READY_FOR_VALIDATION"),
        availableFrom: z.iso.datetime({ offset: true }).optional(),
      }),
      body,
    );
    if (event.workflowStatus === "DELETED") {
      throw invalidWorkflowStatusTransition(event.workflowStatus, input.workflowStatus);
    }
    if (event.workflowStatus !== "DRAFT" && event.workflowStatus !== "READY_FOR_VALIDATION") {
      // REJECTED and APPROVED are moderator-owned states.
      throw invalidData([
        {
          jsonPointer: "/workflowStatus",
          error: `Cannot publish an event with workflowStatus ${event.workflowStatus}.`,
        },
      ]);
    }
    event.workflowStatus = input.workflowStatus;
    if (input.availableFrom) event.availableFrom = input.availableFrom;
  }

  setCalendar(event: EventDocument, body: unknown): void {
    this.applyCalendar(event, parseBody(calendarSchema, body));
  }

  /** Applies a status to the event and every date, as `PUT /events/{id}/status` does. */
  setStatus(event: EventDocument, body: unknown): void {
    const status = parseBody(statusSchema, body);
    if (status.type === "Available" && status.reason) {
      throw invalidData([
        {
          jsonPointer: "/reason",
          error: "A reason is only allowed when the event is not available.",
        },
      ]);
    }
    event.status = status;
    for (const subEvent of subEventsOf(event)) subEvent.status = status;
  }

  setBookingAvailability(event: EventDocument, body: unknown): void {
    const availability = parseBody(bookingAvailabilitySchema, body);
    event.bookingAvailability = availability;
    for (const subEvent of subEventsOf(event)) subEvent.bookingAvailability = availability;
  }

  setLocalized(
    event: EventDocument,
    property: "name" | "description",
    language: string,
    body: unknown,
  ): void {
    const parsedLanguage = parseBody(languageSchema, language);
    const value = parseBody(z.object({ [property]: z.string().trim().min(1) }), body)[property];
    event[property] = { ...(event[property] as object | undefined), [parsedLanguage]: value };
  }

  setTerm(event: EventDocument, domain: "eventtype" | "theme", termId: string): void {
    const [term] = this.resolveTerms([termId], domain);
    if (!term) return;
    event.terms = [...(event.terms ?? []).filter((existing) => existing.domain !== domain), term];
    event.availableTo = computeAvailableTo(event);
  }

  setLocation(event: EventDocument, placeId: string): void {
    event.location = this.resolvePlace(this.url(`/places/${placeId}`));
  }

  /** Replaces a whole property after validating it, for the simple `PUT /events/{id}/<property>` endpoints. */
  setProperty(event: EventDocument, property: keyof typeof PROPERTY_SCHEMAS, body: unknown): void {
    const schema = PROPERTY_SCHEMAS[property];
    // typical-age-range wraps its value in an object; the other endpoints take the value itself.
    const value =
      property === "typicalAgeRange"
        ? parseBody(z.object({ typicalAgeRange: schema }), body).typicalAgeRange
        : parseBody(schema, body);
    // Unlike POST /events, the real price-info endpoint fills in no default base price name.
    if (
      property === "priceInfo" &&
      (value as PriceInfo).some((price) => price.category === "base" && !price.name)
    ) {
      throw basePriceWithoutName();
    }
    event[property] =
      property === "bookingInfo" ? withDefaultUrlLabel(value as BookingInfo) : value;
  }

  /** The mock has no organizer fixtures, so any UUID is accepted as an organizer. */
  setOrganizer(event: EventDocument, organizerId: string): void {
    event.organizer = { "@id": this.url(`/organizers/${parseBody(z.uuid(), organizerId)}`) };
  }

  addLabel(event: EventDocument, label: string): void {
    const labels = event.labels ?? [];
    if (!labels.includes(label)) event.labels = [...labels, label];
  }

  removeLabel(event: EventDocument, label: string): void {
    event.labels = (event.labels ?? []).filter((existing) => existing !== label);
  }

  // --- Helpers ------------------------------------------------------------------------------

  private url(path: string): string {
    return new URL(path, this.baseUrl).href;
  }

  /** Validates term ids against the taxonomy and enforces exactly one event type on create. */
  private resolveTerms(
    termIds: string[],
    expectedDomain?: "eventtype" | "theme",
  ): EventDocument["terms"] & object {
    const resolved = termIds.map((termId, index) => {
      const term = this.terms.find((candidate) => candidate.id === termId);
      if (!term || (expectedDomain && term.domain !== expectedDomain)) {
        throw invalidData([
          {
            jsonPointer: `/terms/${index}/id`,
            error: `Unknown ${expectedDomain ?? "term"} id "${termId}".`,
          },
        ]);
      }
      return { id: term.id, domain: term.domain, label: term.name.nl ?? term.id };
    });
    if (!expectedDomain && resolved.filter((term) => term.domain === "eventtype").length !== 1) {
      throw invalidData([
        { jsonPointer: "/terms", error: "Exactly one term of domain eventtype is required." },
      ]);
    }
    return resolved;
  }

  private resolvePlace(reference: string): NonNullable<EventDocument["location"]> {
    const place = this.places.find((candidate) => candidate["@id"] === reference);
    if (!place) {
      throw invalidData([
        { jsonPointer: "/location/@id", error: `Place "${reference}" does not exist.` },
      ]);
    }
    return { "@id": place["@id"], name: place.name, address: place.address };
  }

  /** Stores the calendar and recomputes the properties the Entry API derives from it. */
  private applyCalendar(event: EventDocument, calendar: Calendar): void {
    this.replaceCalendar(event, calendar);
    event.availableTo = computeAvailableTo(event);
  }

  private replaceCalendar(event: EventDocument, calendar: Calendar): void {
    delete event.subEvent;
    delete event.startDate;
    delete event.endDate;
    delete event.openingHours;
    event.calendarType = calendar.calendarType;

    if (calendar.calendarType === "periodic" || calendar.calendarType === "permanent") {
      Object.assign(event, calendar);
      event.status ??= { type: "Available" };
      event.bookingAvailability ??= { type: "Available" };
      return;
    }

    // Date order is already checked by calendarSchema, so nothing below can throw halfway.
    const subEvents = calendar.subEvent.map((subEvent, index) => ({
      id: index,
      "@type": "Event",
      ...subEvent,
      status: subEvent.status ?? ({ type: "Available" } satisfies Status),
      bookingAvailability:
        subEvent.bookingAvailability ?? ({ type: "Available" } satisfies BookingAvailability),
    }));
    event.subEvent = subEvents;
    event.startDate = byTime(subEvents.map((subEvent) => subEvent.startDate))[0];
    event.endDate = byTime(subEvents.map((subEvent) => subEvent.endDate)).at(-1);
    event.status = deriveStatus(subEvents.map((subEvent) => subEvent.status));
    event.bookingAvailability = subEvents.some(
      (subEvent) => subEvent.bookingAvailability.type === "Available",
    )
      ? { type: "Available" }
      : { type: "Unavailable" };
  }
}

/** Event types whose registration closes when they start, so they stop being listed then. */
const ENDS_AT_START = new Set(["0.3.1.0.0", "0.57.0.0.0"]); // Lessenreeks, Kamp of vakantie
/** What the real API reports as `availableTo` for permanent offers. */
const FAR_FUTURE = "2100-01-01T00:00:00+00:00";

/**
 * Until when calendars list the event, per the Entry API docs: the end date, except for
 * courses and camps (start date) and permanent events (far future).
 */
function computeAvailableTo(event: EventDocument): string | undefined {
  if (event.calendarType === "permanent") return FAR_FUTURE;
  const endsAtStart = event.terms?.some((term) => ENDS_AT_START.has(term.id));
  return endsAtStart ? event.startDate : event.endDate;
}

/**
 * Placeholder for publiq's default booking `urlLabel`. The docs say a default is filled in
 * in all four languages when `url` is set without `urlLabel`, but they do not give the exact
 * text. These are the first suggested values from
 * https://docs.publiq.be/docs/uitdatabank/entry-api/shared/booking-and-contact-info#urllabel
 */
const DEFAULT_BOOKING_URL_LABEL = {
  nl: "Koop tickets",
  fr: "Achetez des tickets",
  en: "Buy tickets",
  de: "Tickets kaufen",
} as const;

/** Fills in {@link DEFAULT_BOOKING_URL_LABEL} when a url has no label; other booking info stays. */
function withDefaultUrlLabel(bookingInfo: BookingInfo): BookingInfo {
  if (!bookingInfo.url || bookingInfo.urlLabel) return bookingInfo;
  return { ...bookingInfo, urlLabel: { ...DEFAULT_BOOKING_URL_LABEL } };
}

/** Drops `undefined` properties, so documents only contain what was set, as the real API does. */
function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

/** Sorts ISO date-times chronologically; plain string sorting breaks across timezone offsets. */
function byTime(dateTimes: string[]): string[] {
  return [...dateTimes].toSorted((a, b) => Date.parse(a) - Date.parse(b));
}

function subEventsOf(
  event: EventDocument,
): { status?: Status; bookingAvailability?: BookingAvailability }[] {
  return (event.subEvent as { status?: Status }[] | undefined) ?? [];
}

/**
 * Top-level status rule from the Entry API docs: Available if any date is available, else
 * TemporarilyUnavailable if any date is postponed, else Unavailable.
 */
function deriveStatus(statuses: Status[]): Status {
  if (statuses.some((status) => status.type === "Available")) return { type: "Available" };
  if (statuses.some((status) => status.type === "TemporarilyUnavailable"))
    return { type: "TemporarilyUnavailable" };
  return statuses.length === 1 && statuses[0] ? statuses[0] : { type: "Unavailable" };
}

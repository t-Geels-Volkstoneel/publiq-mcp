import type { Language, LocalizedText } from "../../uitdatabank/schemas.js";
import type { EventDocument, PlaceDocument } from "../../uitdatabank/types.js";

/** Returns the text in the requested language, falling back to Dutch, then to any language. */
export function pickLanguage(
  text: LocalizedText | undefined,
  language: Language,
): string | undefined {
  if (!text || typeof text !== "object") return undefined;
  return text[language] ?? text.nl ?? Object.values(text)[0];
}

/** Extracts the trailing UUID from a JSON-LD `@id` such as `https://…/events/<uuid>`. */
function idFromReference(reference: string): string {
  return reference.split("/").findLast(Boolean) ?? reference;
}

/**
 * Reduces an event to what a model needs to pick it from a list.
 * Full documents are large; get_event returns those on request.
 */
export function summarizeEvent(event: EventDocument) {
  return {
    id: idFromReference(event["@id"]),
    name: pickLanguage(event.name, event.mainLanguage),
    workflowStatus: event.workflowStatus,
    status: event.status?.type,
    bookingAvailability: event.bookingAvailability?.type,
    calendarType: event.calendarType,
    startDate: event.startDate,
    endDate: event.endDate,
    // The spec allows a bare reference, the real API embeds the place: support both.
    location:
      pickLanguage(event.location?.name, event.mainLanguage) ??
      (typeof event.location?.["@id"] === "string"
        ? idFromReference(event.location["@id"])
        : undefined),
    // Checked, not trusted: one malformed document must not break a whole search page.
    eventType: Array.isArray(event.terms)
      ? event.terms.find((term) => term.domain === "eventtype")?.label
      : undefined,
    labels: event.labels,
  };
}

/** Reduces a place to its id, name and address. */
export function summarizePlace(place: PlaceDocument) {
  const address = place.address?.nl ?? Object.values(place.address ?? {})[0];
  return {
    id: idFromReference(place["@id"]),
    name: pickLanguage(place.name, "nl"),
    address: address
      ? [
          address.streetAddress,
          `${address.postalCode ?? ""} ${address.addressLocality ?? ""}`.trim(),
        ]
          .filter(Boolean)
          .join(", ")
      : undefined,
  };
}

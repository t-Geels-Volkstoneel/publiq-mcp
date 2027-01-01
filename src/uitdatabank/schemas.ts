/**
 * Zod schemas for the parts of the UiTdatabank event model this server writes.
 *
 * They mirror the official JSON schemas in https://github.com/cultuurnet/apidocs
 * (`projects/uitdatabank/models/event-*.json` and `common-*.json`). They are deliberately
 * not exhaustive: the Entry API remains the source of truth and reports anything we miss.
 */
import { z } from "zod";

const LANGUAGES = ["nl", "fr", "de", "en"] as const;
export const languageSchema = z.enum(LANGUAGES).describe("Language code: nl, fr, de or en.");
export type Language = z.infer<typeof languageSchema>;

/**
 * Upper bounds on model-supplied input. Real events stay far below them; they exist so a
 * looping or manipulated model cannot send megabytes of data or thousands of requests.
 */
export const LIMITS = {
  /** Longest description, reason or other free text, in characters. */
  text: 20_000,
  /** publiq's maximum length of an event name. */
  name: 90,
  /** Dates in a `multiple` calendar: more than one per day for a year. */
  dates: 500,
  /** Entries in short lists: prices, opening hours, phone numbers, labels per call. */
  list: 20,
} as const;

const nonBlank = z.string().trim().min(1).max(LIMITS.text);

/** A text with a value per language, e.g. `{ "nl": "Concert", "en": "Concert" }`. */
export const localizedTextSchema = z.partialRecord(languageSchema, nonBlank);

/** An event name per language, at most {@link LIMITS.name} characters each. */
export const localizedNameSchema = z.partialRecord(
  languageSchema,
  z.string().trim().min(1).max(LIMITS.name),
);

/**
 * A web address for people to open. Only http(s): `javascript:` or `data:` links on a public
 * calendar would be a security risk for its visitors.
 */
const webUrl = z.url({ protocol: /^https?$/, error: "Use an http or https URL." });
export { webUrl as webUrlSchema };
export type LocalizedText = z.infer<typeof localizedTextSchema>;

/** ISO-8601 date-time with an offset, as the Entry API requires. */
const dateTime = z.iso
  .datetime({ offset: true })
  .describe("ISO-8601 date-time with timezone offset, e.g. 2026-06-21T20:00:00+02:00.");

const uuid = z.uuid();

const statusTypeSchema = z
  .enum(["Available", "TemporarilyUnavailable", "Unavailable"])
  .describe(
    "Available = happening as planned, TemporarilyUnavailable = postponed, Unavailable = cancelled.",
  );

/** Cancellation/postponement status of an event or one of its dates. */
export const statusSchema = z
  .object({
    type: statusTypeSchema,
    reason: localizedTextSchema
      .optional()
      .describe("Optional explanation per language. Only allowed for (Temporarily)Unavailable."),
  })
  // The Entry API rejects this too, but checking here stops update_event before it has
  // applied earlier steps (it has no rollback).
  .refine((status) => status.type !== "Available" || !status.reason, {
    error: "A reason is only allowed when the event is cancelled or postponed.",
    path: ["reason"],
  });
export type Status = z.infer<typeof statusSchema>;

export const bookingAvailabilitySchema = z.object({
  type: z.enum(["Available", "Unavailable"]).describe("Unavailable = sold out / fully booked."),
});
export type BookingAvailability = z.infer<typeof bookingAvailabilitySchema>;

/** True when `endDate` is not before `startDate`. Compared as instants, so offsets may differ. */
const datesInOrder = (dates: { startDate: string; endDate: string }) =>
  Date.parse(dates.endDate) >= Date.parse(dates.startDate);
const DATES_IN_ORDER = { error: "endDate must not be before startDate.", path: ["endDate"] };

const subEventSchema = z
  .object({
    startDate: dateTime,
    endDate: dateTime,
    status: statusSchema.optional(),
    bookingAvailability: bookingAvailabilitySchema.optional(),
  })
  .refine(datesInOrder, DATES_IN_ORDER);

const openingHoursSchema = z.object({
  opens: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, "Use HH:MM"),
  closes: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, "Use HH:MM"),
  dayOfWeek: z
    .array(z.enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]))
    .min(1),
});

/**
 * When an event takes place. Mirrors the four `calendarType`s of the Entry API:
 * one date, several dates, a recurring period, or permanently.
 */
export const calendarSchema = z.discriminatedUnion("calendarType", [
  z.object({
    calendarType: z.literal("single"),
    subEvent: z.array(subEventSchema).length(1).describe("Exactly one date."),
  }),
  z.object({
    calendarType: z.literal("multiple"),
    subEvent: z.array(subEventSchema).min(2).max(LIMITS.dates).describe("Two or more dates."),
  }),
  z
    .object({
      calendarType: z.literal("periodic"),
      startDate: dateTime,
      endDate: dateTime,
      openingHours: z.array(openingHoursSchema).max(LIMITS.list).optional(),
    })
    .refine(datesInOrder, DATES_IN_ORDER),
  z.object({
    calendarType: z.literal("permanent"),
    openingHours: z.array(openingHoursSchema).max(LIMITS.list).optional(),
  }),
]);
export type Calendar = z.infer<typeof calendarSchema>;

/** "min-max" with optional bounds, per the Entry API docs: "6-12", "-12", "18-" or "-". */
export const typicalAgeRangeSchema = z
  .string()
  .regex(/^\d*-\d*$/, 'Use "min-max", e.g. "6-12", "18-" or "-" for all ages.')
  .refine(
    (range) => {
      const [min = "", max = ""] = range.split("-");
      return min === "" || max === "" || Number(min) <= Number(max);
    },
    { error: "The minimum age must not be above the maximum age." },
  );

export const priceInfoSchema = z
  .array(
    z.object({
      category: z.enum(["base", "tariff"]),
      price: z.number().min(0),
      priceCurrency: z.literal("EUR").default("EUR"),
      name: localizedTextSchema
        .optional()
        .describe("Required for tariffs, e.g. { nl: 'Jongeren' }."),
    }),
  )
  .min(1)
  .max(LIMITS.list)
  .refine((items) => items.filter((item) => item.category === "base").length === 1, {
    error: 'Exactly one price with category "base" is required.',
  })
  .refine((items) => items.every((item) => item.category === "base" || item.name), {
    error: "Every tariff needs a name.",
  });
export type PriceInfo = z.infer<typeof priceInfoSchema>;

/**
 * The name UiTdatabank gives a base price sent without one on `POST /events`.
 * `PUT /events/{id}/price-info` does not fill it in, although the schema says it does: publiq's
 * test environment answers a nameless base price with a 500.
 */
const DEFAULT_BASE_PRICE_NAME = {
  nl: "Basistarief",
  fr: "Tarif de base",
  en: "Base tariff",
  de: "Basisrate",
} as const;

/** Gives a nameless base price {@link DEFAULT_BASE_PRICE_NAME}; other entries stay as they are. */
export function withBasePriceName(priceInfo: PriceInfo): PriceInfo {
  return priceInfo.map((price) =>
    price.category === "base" && !price.name ? { ...price, name: DEFAULT_BASE_PRICE_NAME } : price,
  );
}

/**
 * Ticket booking details. `urlLabel` is optional even when `url` is set: publiq then fills in
 * a default label in nl, fr, de and en. See
 * https://docs.publiq.be/docs/uitdatabank/entry-api/shared/booking-and-contact-info#urllabel
 */
export const bookingInfoSchema = z.object({
  phone: nonBlank.optional(),
  email: z.email().optional(),
  url: webUrl.optional(),
  // Official urlLabel schema has minProperties: 1; an empty object is not a label.
  urlLabel: localizedTextSchema
    .refine((label) => Object.keys(label).length > 0, {
      error: "urlLabel needs at least one language.",
    })
    .optional()
    .describe(
      "Button text per language. Optional even when url is set: publiq then supplies a default.",
    ),
  availabilityStarts: dateTime.optional(),
  availabilityEnds: dateTime.optional(),
});
export type BookingInfo = z.infer<typeof bookingInfoSchema>;

export const contactPointSchema = z.object({
  phone: z.array(nonBlank).max(LIMITS.list).default([]),
  email: z.array(z.email()).max(LIMITS.list).default([]),
  url: z.array(webUrl).max(LIMITS.list).default([]),
});
export type ContactPoint = z.infer<typeof contactPointSchema>;

/** Who holds the copyright on an image, shown as attribution. publiq allows 2–250 characters. */
export const copyrightHolderSchema = z.string().trim().min(2).max(250);

/** A postal address in one language, as on places and organizers. */
export const addressSchema = z.object({
  streetAddress: z
    .string()
    .trim()
    .min(1)
    .max(LIMITS.name * 2),
  postalCode: z.string().trim().min(1).max(10),
  addressLocality: z
    .string()
    .trim()
    .min(1)
    .max(LIMITS.name * 2),
  addressCountry: z
    .string()
    .regex(/^[A-Z]{2}$/, "Use a two-letter ISO 3166 country code, e.g. BE.")
    .default("BE"),
});
export type Address = z.infer<typeof addressSchema>;

export const workflowStatusSchema = z.enum([
  "DRAFT",
  "READY_FOR_VALIDATION",
  "APPROVED",
  "REJECTED",
  "DELETED",
]);
export type WorkflowStatus = z.infer<typeof workflowStatusSchema>;

export { uuid as uuidSchema, dateTime as dateTimeSchema };

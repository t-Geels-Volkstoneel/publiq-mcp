import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { applyEventUpdate } from "../../uitdatabank/event-update.js";
import {
  bookingAvailabilitySchema,
  bookingInfoSchema,
  calendarSchema,
  contactPointSchema,
  dateTimeSchema,
  languageSchema,
  LIMITS,
  localizedNameSchema,
  localizedTextSchema,
  priceInfoSchema,
  statusSchema,
  typicalAgeRangeSchema,
  uuidSchema,
} from "../../uitdatabank/schemas.js";
import type { NewEvent } from "../../uitdatabank/types.js";
import type { UitdatabankClients } from "../clients.js";
import { errorResult, jsonResult, runTool } from "../tool-result.js";

/** Term ids look like `0.50.4.0.0`: digits (and letters) separated by single dots. */
const termId = z
  .string()
  .max(40)
  .regex(/^\w+(\.\w+)*$/, "Use a term id from list_event_types, e.g. 0.50.4.0.0");
/** Labels become part of a URL path, so `.` and `..` (which would change the path) are refused. */
const label = z
  .string()
  // NFC, so "é" typed as one or as two code points is the same label.
  .transform((value) => value.normalize("NFC").trim())
  .pipe(
    z
      .string()
      .min(2)
      .max(255)
      .refine((value) => value !== "..", { error: '".." is not a valid label.' })
      // Zero-width and control characters make labels that look alike but never match.
      .refine((value) => !/[\p{Cf}\p{Cc}]/u.test(value), {
        error: "Labels must not contain invisible or control characters.",
      }),
  );
/** A list of distinct labels, capped so one call cannot fan out into thousands of requests. */
const labels = z
  .array(label)
  .max(LIMITS.list)
  .transform((values) => [...new Set(values)]);

/** Registers the tools that change data in UiTdatabank. Skipped in read-only mode. */
export function registerWriteTools(server: McpServer, { entryApi }: UitdatabankClients): void {
  server.registerTool(
    "create_event",
    {
      title: "Create event",
      description:
        "Create a new event in UiTdatabank. Before calling: find the location with search_places " +
        "and the event type with list_event_types. The event is created as a DRAFT unless " +
        "publish is true. Returns the new event's id. Not idempotent: if a call times out, " +
        "check with search_events whether the event exists before calling again.",
      inputSchema: {
        mainLanguage: languageSchema.default("nl"),
        name: z
          .string()
          .trim()
          .min(1)
          .max(LIMITS.name)
          .describe("Plain-text title in the main language."),
        description: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Plain text; line breaks allowed."),
        eventTypeId: termId.describe("Exactly one 'eventtype' term id."),
        themeId: termId.optional().describe("Recommended: one 'theme' term id."),
        locationId: uuidSchema.describe("Id of an existing place, from search_places."),
        calendar: calendarSchema,
        organizerId: uuidSchema.optional(),
        typicalAgeRange: typicalAgeRangeSchema.optional(),
        priceInfo: priceInfoSchema.optional(),
        bookingInfo: bookingInfoSchema.optional(),
        contactPoint: contactPointSchema.optional(),
        labels: labels.optional(),
        publish: z
          .boolean()
          .default(false)
          .describe(
            "true = publish immediately (READY_FOR_VALIDATION) instead of keeping a draft.",
          ),
        availableFrom: dateTimeSchema
          .optional()
          .describe("Only with publish: true. Show the event on calendars from then on."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    (input) =>
      runTool(async () => {
        if (input.availableFrom && !input.publish) {
          return errorResult(
            "availableFrom only applies when publishing. Pass publish: true, or leave out availableFrom and set it later with publish_event.",
          );
        }
        const { mainLanguage, name, description, eventTypeId, themeId, locationId, calendar } =
          input;
        const event: NewEvent = {
          ...calendar,
          mainLanguage,
          name: { [mainLanguage]: name },
          description: description ? { [mainLanguage]: description } : undefined,
          // The official schema needs `domain` to tell the one event type from the theme.
          terms: themeId
            ? [
                { id: eventTypeId, domain: "eventtype" },
                { id: themeId, domain: "theme" },
              ]
            : [{ id: eventTypeId, domain: "eventtype" }],
          location: entryApi.placeReference(locationId),
          organizer: input.organizerId ? entryApi.organizerReference(input.organizerId) : undefined,
          typicalAgeRange: input.typicalAgeRange,
          priceInfo: input.priceInfo,
          bookingInfo: input.bookingInfo,
          contactPoint: input.contactPoint,
          labels: input.labels,
          workflowStatus: input.publish ? "READY_FOR_VALIDATION" : "DRAFT",
          availableFrom: input.publish ? input.availableFrom : undefined,
        };
        const created = await entryApi.createEvent(event);
        return jsonResult({
          id: created.id,
          url: created.url,
          workflowStatus: event.workflowStatus,
        });
      }),
  );

  server.registerTool(
    "update_event",
    {
      title: "Update event",
      description:
        "Change one or more properties of an existing event. Only the properties you pass are " +
        "changed. To cancel or postpone, set status (cancels/postpones all dates); to mark as " +
        "sold out, set bookingAvailability. name and description take a value per language, " +
        "which also adds translations. calendar replaces all dates. contactPoint, priceInfo and " +
        "bookingInfo are replaced as a whole: call get_event first and send the complete new " +
        "value, or the parts you leave out are removed.",
      inputSchema: {
        eventId: uuidSchema,
        name: localizedNameSchema.optional(),
        description: localizedTextSchema.optional(),
        calendar: calendarSchema.optional(),
        status: statusSchema.optional(),
        bookingAvailability: bookingAvailabilitySchema.optional(),
        typicalAgeRange: typicalAgeRangeSchema.optional(),
        priceInfo: priceInfoSchema.optional(),
        bookingInfo: bookingInfoSchema.optional(),
        contactPoint: contactPointSchema.optional(),
        eventTypeId: termId.optional(),
        themeId: termId.optional(),
        locationId: uuidSchema.optional(),
        organizerId: uuidSchema.optional(),
        addLabels: labels.optional(),
        removeLabels: labels.optional(),
      },
      annotations: {
        readOnlyHint: false,
        // calendar, contactPoint, priceInfo and bookingInfo overwrite existing values.
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    ({ eventId, ...changes }, { signal }) =>
      runTool(async () => {
        const conflicting = changes.addLabels?.filter((value) =>
          changes.removeLabels?.includes(value),
        );
        if (conflicting?.length) {
          return errorResult(
            `Labels in both addLabels and removeLabels: ${conflicting.join(", ")}. Pick one.`,
          );
        }
        const result = await applyEventUpdate(entryApi, eventId, changes, signal);
        if (result.applied.length === 0 && !result.failed) {
          return errorResult("Nothing to update: pass at least one property to change.");
        }
        if (!result.failed) return jsonResult({ eventId, updated: result.applied });
        return errorResult(
          [
            `Update of event ${eventId} stopped at "${result.failed.step}".`,
            result.failed.error,
            `Already applied: ${result.applied.join(", ") || "nothing"}.`,
            `Not attempted: ${result.skipped.join(", ") || "nothing"}.`,
            "Call get_event to see the current state before trying again.",
          ].join("\n"),
        );
      }),
  );

  server.registerTool(
    "publish_event",
    {
      title: "Publish event",
      description:
        "Publish a draft event so it appears on UiTinVlaanderen and other calendars " +
        "(workflowStatus READY_FOR_VALIDATION). Optionally only from availableFrom on.",
      inputSchema: { eventId: uuidSchema, availableFrom: dateTimeSchema.optional() },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    ({ eventId, availableFrom }) =>
      runTool(async () => {
        await entryApi.publishEvent(eventId, availableFrom);
        return jsonResult({ eventId, workflowStatus: "READY_FOR_VALIDATION", availableFrom });
      }),
  );

  server.registerTool(
    "delete_event",
    {
      title: "Delete event",
      description:
        "Permanently delete an event (workflowStatus DELETED). This cannot be undone. Only for " +
        "duplicates or events entered by mistake: to call off an event, use update_event with " +
        "status Unavailable instead. Past events must not be deleted; they disappear by themselves.",
      inputSchema: { eventId: uuidSchema },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    ({ eventId }) =>
      runTool(async () => {
        await entryApi.deleteEvent(eventId);
        return jsonResult({ eventId, workflowStatus: "DELETED" });
      }),
  );
}

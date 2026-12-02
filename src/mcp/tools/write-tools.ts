import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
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
import { imageIds } from "./organizer-image-tools.js";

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

const NOTHING_TO_UPDATE = "Nothing to update: pass at least one property to change.";

/** Registers the tools that change data in UiTdatabank. Skipped in read-only mode. */
export function registerWriteTools(server: McpServer, { entryApi }: UitdatabankClients): void {
  server.registerTool(
    "create_event",
    {
      title: "Create event",
      description:
        "Create a new event in UiTdatabank. Before calling: find the location with search_places " +
        "and the event type with list_event_types, and reuse an organizer from " +
        "search_organizers. The event is created as a DRAFT unless " +
        "publish is true. Returns the new event's id. Not idempotent: if a call times out, " +
        "check with search_events whether the event exists before calling again.",
      inputSchema: z.object({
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
        organizerId: uuidSchema
          .optional()
          .describe(
            "Recommended. Managers of this organizer can then also edit the event on uitdatabank.be.",
          ),
        typicalAgeRange: typicalAgeRangeSchema.optional(),
        priceInfo: priceInfoSchema.optional(),
        bookingInfo: bookingInfoSchema.optional(),
        contactPoint: contactPointSchema.optional(),
        labels: labels.optional(),
        imageIds: imageIds
          .optional()
          .describe("Ids from upload_image; the first becomes the main image."),
        publish: z
          .boolean()
          .default(false)
          .describe(
            "true = publish immediately (READY_FOR_VALIDATION) instead of keeping a draft.",
          ),
        availableFrom: dateTimeSchema
          .optional()
          .describe("Only with publish: true. Show the event on calendars from then on."),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    (input, { mcpReq: { signal } }) =>
      runTool(async () => {
        const api = entryApi.withSignal(signal);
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
          location: api.placeReference(locationId),
          organizer: input.organizerId ? api.organizerReference(input.organizerId) : undefined,
          typicalAgeRange: input.typicalAgeRange,
          priceInfo: input.priceInfo,
          bookingInfo: input.bookingInfo,
          contactPoint: input.contactPoint,
          labels: input.labels,
          mediaObject: input.imageIds?.map((id) => api.imageReference(id)),
          workflowStatus: input.publish ? "READY_FOR_VALIDATION" : "DRAFT",
          availableFrom: input.publish ? input.availableFrom : undefined,
        };
        const created = await api.createEvent(event);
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
        "value, or the parts you leave out are removed. Images: addImages links images from " +
        "upload_image, mainImageId picks the one calendars show, removeImages unlinks.",
      inputSchema: z.object({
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
        addImages: imageIds.optional().describe("Ids from upload_image to link to the event."),
        mainImageId: uuidSchema
          .optional()
          .describe("Id of a linked (or just added) image to show first on calendars."),
        removeImages: imageIds.optional().describe("Ids of images to unlink from the event."),
      }),
      annotations: {
        readOnlyHint: false,
        // calendar, contactPoint, priceInfo and bookingInfo overwrite existing values.
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    ({ eventId, ...changes }, { mcpReq }) =>
      runTool(async () => {
        if (Object.keys(changes).length === 0) {
          return errorResult(NOTHING_TO_UPDATE);
        }
        const conflict = findConflict(changes);
        if (conflict) return errorResult(conflict);
        const { signal } = mcpReq;
        const api = entryApi.withSignal(signal);
        // The Entry API accepts (and stores) changes to a deleted event, so without this check
        // the update would report success for an event no calendar shows any more (seen on
        // io-test, December 2026). An unknown id also fails here, before any change is sent.
        const current = await api.getEvent(eventId);
        if (current.workflowStatus === "DELETED") {
          return errorResult(
            `Event ${eventId} is deleted, so changes would never be shown. Deleting is irreversible: create a new event instead.`,
          );
        }
        const result = await applyEventUpdate(api, eventId, changes, {
          signal,
          onStepApplied: progressReporter(mcpReq),
        });
        if (result.applied.length === 0 && !result.failed) {
          return errorResult(NOTHING_TO_UPDATE);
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
      inputSchema: z.object({ eventId: uuidSchema, availableFrom: dateTimeSchema.optional() }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    ({ eventId, availableFrom }, { mcpReq: { signal } }) =>
      runTool(async () => {
        await entryApi.withSignal(signal).publishEvent(eventId, availableFrom);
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
      inputSchema: z.object({ eventId: uuidSchema }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
      // Deleting cannot be undone, so a person must approve every call. Claude Code then shows
      // the permission prompt each time, even in auto and bypassPermissions modes, and a
      // non-interactive run is denied. Other clients ignore the key. See
      // https://code.claude.com/docs/en/mcp#require-approval-for-a-specific-tool.
      _meta: { "anthropic/requiresUserInteraction": true },
    },
    ({ eventId }, { mcpReq: { signal } }) =>
      runTool(async () => {
        await entryApi.withSignal(signal).deleteEvent(eventId);
        return jsonResult({ eventId, workflowStatus: "DELETED" });
      }),
  );
}

/**
 * Reports each applied step of an update as MCP progress, when the client asked for progress
 * with a `progressToken`. An update sends one request per property, so it can take a while;
 * progress also tells clients such as Claude Code that the call is still alive. See
 * https://ts.sdk.modelcontextprotocol.io/v2/servers/logging-progress-cancellation.
 */
function progressReporter(
  mcpReq: ServerContext["mcpReq"],
): ((applied: number, total: number, step: string) => Promise<void>) | undefined {
  const progressToken = mcpReq._meta?.progressToken;
  if (progressToken === undefined) return undefined;
  return (applied, total, step) =>
    mcpReq.notify({
      method: "notifications/progress",
      params: { progressToken, progress: applied, total, message: `Applied ${step}` },
    });
}

/** The values that appear in both lists. */
const both = (added: string[] = [], removed: string[] = []) =>
  added.filter((value) => removed.includes(value));

/**
 * Finds contradictory changes, such as a label that is both added and removed. They are
 * refused before any request, because the update has no rollback.
 */
function findConflict(changes: {
  addLabels?: string[];
  removeLabels?: string[];
  addImages?: string[];
  removeImages?: string[];
  mainImageId?: string;
}): string | undefined {
  const labelConflicts = both(changes.addLabels, changes.removeLabels);
  if (labelConflicts.length > 0) {
    return `Labels in both addLabels and removeLabels: ${labelConflicts.join(", ")}. Pick one.`;
  }
  const imageConflicts = both(changes.addImages, changes.removeImages);
  if (imageConflicts.length > 0) {
    return `Images in both addImages and removeImages: ${imageConflicts.join(", ")}. Pick one.`;
  }
  if (changes.mainImageId && changes.removeImages?.includes(changes.mainImageId)) {
    return "mainImageId is also in removeImages. Pick another main image or keep it.";
  }
  return undefined;
}

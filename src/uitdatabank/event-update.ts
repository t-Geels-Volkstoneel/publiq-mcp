import type { EntryApi } from "./entry-api.js";
import type {
  BookingAvailability,
  BookingInfo,
  Calendar,
  ContactPoint,
  Language,
  LocalizedText,
  PriceInfo,
  Status,
} from "./schemas.js";

/** The changes {@link applyEventUpdate} can make. Omitted properties stay untouched. */
interface EventChanges {
  name?: LocalizedText;
  description?: LocalizedText;
  calendar?: Calendar;
  status?: Status;
  bookingAvailability?: BookingAvailability;
  typicalAgeRange?: string;
  priceInfo?: PriceInfo;
  bookingInfo?: BookingInfo;
  contactPoint?: ContactPoint;
  eventTypeId?: string;
  themeId?: string;
  locationId?: string;
  organizerId?: string;
  addLabels?: string[];
  removeLabels?: string[];
  addImages?: string[];
  mainImageId?: string;
  removeImages?: string[];
}

/** Outcome of {@link applyEventUpdate}: which steps ran, which one failed, which never ran. */
interface EventUpdateResult {
  applied: string[];
  failed?: { step: string; error: string };
  skipped: string[];
}

interface UpdateStep {
  name: string;
  run: () => Promise<void>;
}

/**
 * Applies changes to an existing event through the Entry API's granular endpoints, one request
 * per changed property, so properties that are not mentioned are never overwritten.
 *
 * The Entry API has no transactions: steps run in order and stop at the first failure.
 * The result tells exactly which steps were applied, so the caller can report a partial update.
 *
 * @param entryApi - Entry API client.
 * @param eventId - Id of the event to change.
 * @param changes - The properties to change.
 * @param options.signal - Aborted when the MCP client cancels the call; remaining steps are
 *   skipped.
 * @param options.onStepApplied - Called after each applied step, e.g. to report progress. Its
 *   errors are logged and ignored: the update itself went fine, and the caller must still learn
 *   exactly which steps were applied.
 */
export async function applyEventUpdate(
  entryApi: EntryApi,
  eventId: string,
  changes: EventChanges,
  options: {
    signal?: AbortSignal;
    onStepApplied?: (applied: number, total: number, step: string) => Promise<void>;
  } = {},
): Promise<EventUpdateResult> {
  const { signal, onStepApplied } = options;
  const steps = planSteps(entryApi, eventId, changes);
  const applied: string[] = [];

  for (const [index, step] of steps.entries()) {
    try {
      // The client gave up: stop instead of changing the event after it stopped listening.
      signal?.throwIfAborted();
      // Sequential on purpose: stop at the first failure and report exactly what was applied.
      // oxlint-disable-next-line no-await-in-loop
      await step.run();
      applied.push(step.name);
    } catch (error) {
      return {
        applied,
        failed: { step: step.name, error: error instanceof Error ? error.message : String(error) },
        skipped: steps.slice(index + 1).map((skippedStep) => skippedStep.name),
      };
    }
    try {
      // oxlint-disable-next-line no-await-in-loop
      await onStepApplied?.(applied.length, steps.length, step.name);
    } catch (error) {
      console.error("publiq-uitdatabank MCP: progress callback failed:", error);
    }
  }
  return { applied, skipped: [] };
}

type StepPlanner = (api: EntryApi, eventId: string, changes: EventChanges) => UpdateStep[];

/** Plans one request for a property that maps to a single endpoint, when it is set. */
function single<K extends keyof EventChanges>(
  property: K,
  stepName: string,
  run: (api: EntryApi, eventId: string, value: NonNullable<EventChanges[K]>) => Promise<void>,
): StepPlanner {
  return (api, eventId, changes) => {
    const value = changes[property];
    if (value === undefined) return [];
    return [{ name: stepName, run: () => run(api, eventId, value) }];
  };
}

/** Plans one request per language for a translatable property. */
function perLanguage(
  property: "name" | "description",
  run: (api: EntryApi, eventId: string, language: Language, value: string) => Promise<void>,
): StepPlanner {
  return (api, eventId, changes) =>
    Object.entries(changes[property] ?? {}).map(([language, value]) => ({
      name: `${property}.${language}`,
      run: () => run(api, eventId, language as Language, value),
    }));
}

/** Plans one request per entry of a list, such as labels or image ids. */
function perItem(
  property: "addLabels" | "removeLabels" | "addImages" | "removeImages",
  stepPrefix: string,
  run: (api: EntryApi, eventId: string, item: string) => Promise<void>,
): StepPlanner {
  return (api, eventId, changes) =>
    (changes[property] ?? []).map((item) => ({
      name: `${stepPrefix}:${item}`,
      run: () => run(api, eventId, item),
    }));
}

/**
 * Every property {@link applyEventUpdate} supports, in the order the requests are sent.
 * The calendar comes before status and booking availability: it replaces all dates, and a
 * status change must apply to the new dates.
 */
const PLANNERS: StepPlanner[] = [
  perLanguage("name", (api, id, language, value) => api.updateName(id, language, value)),
  perLanguage("description", (api, id, language, value) =>
    api.updateDescription(id, language, value),
  ),
  single("calendar", "calendar", (api, id, value) => api.updateCalendar(id, value)),
  single("status", "status", (api, id, value) => api.updateStatus(id, value)),
  single("bookingAvailability", "bookingAvailability", (api, id, value) =>
    api.updateBookingAvailability(id, value),
  ),
  single("typicalAgeRange", "typicalAgeRange", (api, id, value) =>
    api.updateTypicalAgeRange(id, value),
  ),
  single("priceInfo", "priceInfo", (api, id, value) => api.updatePriceInfo(id, value)),
  single("bookingInfo", "bookingInfo", (api, id, value) => api.updateBookingInfo(id, value)),
  single("contactPoint", "contactPoint", (api, id, value) => api.updateContactPoint(id, value)),
  single("eventTypeId", "eventType", (api, id, value) => api.updateEventType(id, value)),
  single("themeId", "theme", (api, id, value) => api.updateTheme(id, value)),
  single("locationId", "location", (api, id, value) => api.updateLocation(id, value)),
  single("organizerId", "organizer", (api, id, value) => api.updateOrganizer(id, value)),
  perItem("addLabels", "addLabel", (api, id, label) => api.addLabel(id, label)),
  perItem("removeLabels", "removeLabel", (api, id, label) => api.removeLabel(id, label)),
  // Add before choosing the main image, so a new image can become the main one.
  perItem("addImages", "addImage", (api, id, imageId) => api.addImage(id, imageId)),
  single("mainImageId", "mainImage", (api, id, value) => api.setMainImage(id, value)),
  perItem("removeImages", "removeImage", (api, id, imageId) => api.removeImage(id, imageId)),
];

function planSteps(api: EntryApi, eventId: string, changes: EventChanges): UpdateStep[] {
  return PLANNERS.flatMap((plan) => plan(api, eventId, changes));
}

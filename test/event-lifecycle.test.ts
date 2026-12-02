import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  JAZZ,
  newEventInput,
  PLACE_ID,
  singleDate,
  startHarness,
  textOf,
  type Harness,
} from "./harness.js";

interface CreatedEvent {
  id: string;
  workflowStatus: string;
}
interface SearchResult {
  totalItems: number;
  events: { id: string; name: string; workflowStatus: string; status: string }[];
}

let harness: Harness;
beforeEach(async () => {
  harness = await startHarness();
});
afterEach(async () => {
  await harness.close();
});

describe("event lifecycle", () => {
  it("creates a draft that is only found when searching for drafts", async () => {
    const created = await harness.callJson<CreatedEvent>("create_event", newEventInput());
    expect(created.workflowStatus).toBe("DRAFT");

    const event = await harness.callJson("get_event", { eventId: created.id });
    expect(event).toMatchObject({
      mainLanguage: "nl",
      name: { nl: "Jazz op het plein" },
      calendarType: "single",
      startDate: "2099-06-21T20:00:00+02:00",
      workflowStatus: "DRAFT",
      status: { type: "Available" },
      location: { name: { nl: "Ancienne Belgique" } },
    });

    const published = await harness.callJson<SearchResult>("search_events", { text: "jazz" });
    expect(published.totalItems).toBe(0);

    const drafts = await harness.callJson<SearchResult>("search_events", {
      text: "jazz",
      workflowStatus: ["DRAFT"],
    });
    expect(drafts.events).toEqual([
      expect.objectContaining({ id: created.id, name: "Jazz op het plein" }),
    ]);
  });

  it("publishes a draft so it shows up in a default search", async () => {
    const { id } = await harness.callJson<CreatedEvent>("create_event", newEventInput());

    await harness.callJson("publish_event", { eventId: id });

    const result = await harness.callJson<SearchResult>("search_events", { text: "jazz" });
    expect(result.events.map((event) => event.workflowStatus)).toEqual(["READY_FOR_VALIDATION"]);
  });

  it("can publish immediately on create", async () => {
    const created = await harness.callJson<CreatedEvent>(
      "create_event",
      newEventInput({ publish: true }),
    );
    expect(created.workflowStatus).toBe("READY_FOR_VALIDATION");
  });

  it("updates only the given properties, including translations, status and labels", async () => {
    const { id } = await harness.callJson<CreatedEvent>(
      "create_event",
      newEventInput({ description: "Een zomeravond vol jazz." }),
    );

    const update = await harness.callJson("update_event", {
      eventId: id,
      name: { fr: "Jazz sur la place" },
      status: { type: "Unavailable", reason: { nl: "Afgelast wegens storm." } },
      bookingAvailability: { type: "Unavailable" },
      typicalAgeRange: "12-",
      priceInfo: [{ category: "base", price: 12 }],
      addLabels: ["zomer"],
    });
    expect(update).toEqual({
      eventId: id,
      updated: [
        "name.fr",
        "status",
        "bookingAvailability",
        "typicalAgeRange",
        "priceInfo",
        "addLabel:zomer",
      ],
    });

    const event = await harness.callJson("get_event", { eventId: id });
    expect(event).toMatchObject({
      name: { nl: "Jazz op het plein", fr: "Jazz sur la place" },
      description: { nl: "Een zomeravond vol jazz." },
      status: { type: "Unavailable", reason: { nl: "Afgelast wegens storm." } },
      subEvent: [{ status: { type: "Unavailable" }, bookingAvailability: { type: "Unavailable" } }],
      typicalAgeRange: "12-",
      // The price-info endpoint refuses a nameless base price, so the client adds the default.
      priceInfo: [
        { category: "base", price: 12, priceCurrency: "EUR", name: { nl: "Basistarief" } },
      ],
      labels: ["zomer"],
    });
  });

  it("replaces the calendar and recomputes start and end date", async () => {
    const { id } = await harness.callJson<CreatedEvent>("create_event", newEventInput());

    await harness.callJson("update_event", {
      eventId: id,
      calendar: {
        calendarType: "multiple",
        subEvent: [
          // Same day, different offsets: 20:00+02:00 (18:00Z) is earlier than 19:30+00:00,
          // although a plain string sort puts it last. Listed in the wrong order on purpose.
          { startDate: "2099-07-01T19:30:00+00:00", endDate: "2099-07-01T21:00:00+00:00" },
          { startDate: "2099-07-01T20:00:00+02:00", endDate: "2099-07-01T22:00:00+02:00" },
        ],
      },
    });

    const event = await harness.callJson("get_event", { eventId: id });
    expect(event).toMatchObject({
      calendarType: "multiple",
      startDate: "2099-07-01T20:00:00+02:00",
      endDate: "2099-07-01T21:00:00+00:00",
    });
  });

  it("deletes an event and refuses further changes to it", async () => {
    const { id } = await harness.callJson<CreatedEvent>("create_event", newEventInput());

    await harness.callJson("delete_event", { eventId: id });

    const event = await harness.callJson("get_event", { eventId: id });
    expect(event).toMatchObject({ workflowStatus: "DELETED" });
    const publish = await harness.call("publish_event", { eventId: id });
    expect(publish.isError).toBe(true);
    expect(textOf(publish)).toContain("invalid-workflow-status-transition");
    // The Entry API itself would accept and store this change, so the tool must refuse it.
    const update = await harness.call("update_event", { eventId: id, name: { nl: "Te laat" } });
    expect(update.isError).toBe(true);
    expect(textOf(update)).toContain("is deleted");
    expect(await harness.callJson("get_event", { eventId: id })).toMatchObject({
      name: { nl: "Jazz op het plein" },
    });
  });

  it("reports an unknown event before sending any change", async () => {
    const result = await harness.call("update_event", {
      eventId: "00000000-0000-4000-8000-000000000000",
      name: { nl: "x" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("404");
    expect(textOf(result)).not.toContain("stopped at");
  });
});

describe("errors reach the model as tool errors", () => {
  it("reports Entry API validation errors with their JSON pointer", async () => {
    const result = await harness.call(
      "create_event",
      newEventInput({ locationId: "00000000-0000-4000-8000-000000000000" }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("publiq API error 400: Invalid body data");
    expect(textOf(result)).toContain("/location/@id");
  });

  it("rejects a theme passed as event type", async () => {
    const result = await harness.call("create_event", newEventInput({ eventTypeId: JAZZ }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Exactly one term of domain eventtype");
  });

  it("rejects invalid input before calling the API", async () => {
    const result = await harness.call(
      "create_event",
      newEventInput({
        calendar: { calendarType: "single", subEvent: [{ startDate: "tomorrow" }] },
      }),
    );
    expect(result.isError).toBe(true);
    expect(harness.mock.store.allEvents()).toHaveLength(0);
  });

  it("reports a 403 for events created by someone else", async () => {
    const foreign = harness.mock.store.seedForeignEvent({
      mainLanguage: "nl",
      name: { nl: "Andermans event" },
      terms: [{ id: "0.50.4.0.0" }],
      location: { "@id": `${harness.mock.urls.entry}/places/${PLACE_ID}` },
      ...singleDate("2099-01-01"),
    });
    const eventId = foreign["@id"].split("/").at(-1);

    const result = await harness.call("delete_event", { eventId });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("publiq API error 403: Forbidden");
  });

  it("reports which update steps were applied when one fails", async () => {
    const { id } = await harness.callJson<CreatedEvent>("create_event", newEventInput());

    const result = await harness.call("update_event", {
      eventId: id,
      name: { nl: "Nieuwe titel" },
      themeId: "0.50.4.0.0", // an event type, not a theme
      addLabels: ["zomer"],
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('stopped at "theme"');
    expect(textOf(result)).toContain("Already applied: name.nl.");
    expect(textOf(result)).toContain("Not attempted: addLabel:zomer.");
  });

  it("refuses a '..' label, which would turn the request into DELETE /events/{id}/", async () => {
    const { id } = await harness.callJson<CreatedEvent>("create_event", newEventInput());

    const attempts = [{ removeLabels: [".."] }, { eventTypeId: ".." }, { themeId: "." }];
    const results = await Promise.all(
      attempts.map((args) => harness.call("update_event", { eventId: id, ...args })),
    );
    expect(results.map((result) => result.isError)).toEqual([true, true, true]);
    const event = await harness.callJson("get_event", { eventId: id });
    expect(event).toMatchObject({ workflowStatus: "DRAFT" });
  });

  it("checks cross-field rules before sending any update request", async () => {
    const { id } = await harness.callJson<CreatedEvent>("create_event", newEventInput());

    const result = await harness.call("update_event", {
      eventId: id,
      name: { nl: "Mag niet doorgaan" },
      status: { type: "Available", reason: { nl: "Geen reden nodig" } },
    });

    expect(result.isError).toBe(true);
    const event = await harness.callJson("get_event", { eventId: id });
    expect(event).toMatchObject({ name: { nl: "Jazz op het plein" } });
  });

  it("rejects an end date before the start date", async () => {
    const result = await harness.call(
      "create_event",
      newEventInput({
        calendar: {
          calendarType: "single",
          subEvent: [
            { startDate: "2099-06-21T20:00:00+02:00", endDate: "2099-06-21T19:00:00+02:00" },
          ],
        },
      }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("endDate must not be before startDate");
  });

  it("does not silently drop availableFrom on a draft", async () => {
    const result = await harness.call(
      "create_event",
      newEventInput({ availableFrom: "2099-06-01T00:00:00+02:00" }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("availableFrom only applies when publishing");
    expect(harness.mock.store.allEvents()).toHaveLength(0);
  });

  it("asks for at least one change", async () => {
    const result = await harness.call("update_event", {
      eventId: "00000000-0000-4000-8000-000000000000",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Nothing to update");
  });
});

describe("lookups", () => {
  it("finds places by postal code", async () => {
    const result = await harness.callJson<{ places: { id: string; name: string }[] }>(
      "search_places",
      { postalCode: "1000" },
    );
    expect(result.places).toEqual([
      { id: PLACE_ID, name: "Ancienne Belgique", address: "Anspachlaan 110, 1000 Brussel" },
    ]);
  });

  it("lists event types in the requested language", async () => {
    const terms = await harness.callJson<{ id: string; name: string }[]>("list_event_types", {
      domain: "eventtype",
      language: "fr",
    });
    expect(terms).toContainEqual({ id: "0.50.4.0.0", domain: "eventtype", name: "Concert" });
    expect(terms.every((term) => term.id.startsWith("0."))).toBe(true);
  });
});

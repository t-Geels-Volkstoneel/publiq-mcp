/**
 * Booking info: `urlLabel` is optional when a `url` is set. The client must send the omitted
 * field unchanged; the mock fills in publiq's default label on read.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newEventInput, startHarness, textOf, type Harness } from "./harness.js";

/** Same placeholder the mock stores; publiq's docs do not publish the exact default text. */
const DEFAULT_URL_LABEL = {
  nl: "Koop tickets",
  fr: "Achetez des tickets",
  en: "Buy tickets",
  de: "Tickets kaufen",
};

interface CreatedEvent {
  id: string;
}

interface EventBooking {
  bookingInfo?: {
    url?: string;
    urlLabel?: Record<string, string>;
    phone?: string;
    email?: string;
  };
}

let harness: Harness;
beforeEach(async () => {
  harness = await startHarness();
});
afterEach(async () => {
  await harness.close();
});

/** Records JSON bodies the MCP server sends to the mock Entry API. */
function recordEntryBodies() {
  const bodies: unknown[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.href.startsWith(harness.mock.urls.entry) && typeof init?.body === "string") {
      bodies.push(JSON.parse(init.body) as unknown);
    }
    return realFetch(input, init);
  };
  return {
    bodies,
    restore() {
      globalThis.fetch = realFetch;
    },
  };
}

describe("booking info urlLabel", () => {
  it("creates an event with a url and no label, and reads back the default label", async () => {
    const recorded = recordEntryBodies();
    try {
      const { id } = await harness.callJson<CreatedEvent>(
        "create_event",
        newEventInput({ bookingInfo: { url: "https://example.com/tickets" } }),
      );

      expect(recorded.bodies).toContainEqual(
        expect.objectContaining({ bookingInfo: { url: "https://example.com/tickets" } }),
      );

      const event = await harness.callJson<EventBooking>("get_event", { eventId: id });
      expect(event.bookingInfo).toEqual({
        url: "https://example.com/tickets",
        urlLabel: DEFAULT_URL_LABEL,
      });
    } finally {
      recorded.restore();
    }
  });

  it("updates booking info with a url and no label, without sending a urlLabel", async () => {
    const { id } = await harness.callJson<CreatedEvent>("create_event", newEventInput());
    const recorded = recordEntryBodies();
    try {
      await harness.callJson("update_event", {
        eventId: id,
        bookingInfo: { url: "https://example.com/reserve" },
      });

      expect(recorded.bodies).toContainEqual({ url: "https://example.com/reserve" });
      const event = await harness.callJson<EventBooking>("get_event", { eventId: id });
      expect(event.bookingInfo).toEqual({
        url: "https://example.com/reserve",
        urlLabel: DEFAULT_URL_LABEL,
      });
    } finally {
      recorded.restore();
    }
  });

  it("keeps an explicit urlLabel", async () => {
    const { id } = await harness.callJson<CreatedEvent>(
      "create_event",
      newEventInput({
        bookingInfo: { url: "https://example.com/tickets", urlLabel: { nl: "Tickets" } },
      }),
    );
    const event = await harness.callJson<EventBooking>("get_event", { eventId: id });
    expect(event.bookingInfo).toEqual({
      url: "https://example.com/tickets",
      urlLabel: { nl: "Tickets" },
    });
  });

  it("does not add a label to phone-only or email-only booking info", async () => {
    const phone = await harness.callJson<CreatedEvent>(
      "create_event",
      newEventInput({ bookingInfo: { phone: "+32 9 123 45 67" } }),
    );
    const email = await harness.callJson<CreatedEvent>(
      "create_event",
      newEventInput({ bookingInfo: { email: "tickets@example.com" } }),
    );

    expect(
      (await harness.callJson<EventBooking>("get_event", { eventId: phone.id })).bookingInfo,
    ).toEqual({ phone: "+32 9 123 45 67" });
    expect(
      (await harness.callJson<EventBooking>("get_event", { eventId: email.id })).bookingInfo,
    ).toEqual({ email: "tickets@example.com" });
  });

  it("resets a custom label to the default when booking info is replaced with a url only", async () => {
    const { id } = await harness.callJson<CreatedEvent>(
      "create_event",
      newEventInput({
        bookingInfo: { url: "https://example.com/tickets", urlLabel: { nl: "Koop hier" } },
      }),
    );

    await harness.callJson("update_event", {
      eventId: id,
      bookingInfo: { url: "https://example.com/other" },
    });

    const event = await harness.callJson<EventBooking>("get_event", { eventId: id });
    expect(event.bookingInfo).toEqual({
      url: "https://example.com/other",
      urlLabel: DEFAULT_URL_LABEL,
    });
  });

  it("drops the label when labeled booking info is replaced with phone-only", async () => {
    const { id } = await harness.callJson<CreatedEvent>(
      "create_event",
      newEventInput({
        bookingInfo: { url: "https://example.com/tickets", urlLabel: { nl: "Tickets" } },
      }),
    );

    await harness.callJson("update_event", {
      eventId: id,
      bookingInfo: { phone: "+32 9 123 45 67" },
    });

    const event = await harness.callJson<EventBooking>("get_event", { eventId: id });
    expect(event.bookingInfo).toEqual({ phone: "+32 9 123 45 67" });
  });

  it("still accepts a urlLabel without a url", async () => {
    const { id } = await harness.callJson<CreatedEvent>(
      "create_event",
      newEventInput({ bookingInfo: { urlLabel: { nl: "Tickets" } } }),
    );
    const event = await harness.callJson<EventBooking>("get_event", { eventId: id });
    expect(event.bookingInfo).toEqual({ urlLabel: { nl: "Tickets" } });
  });

  it("rejects urlLabel null, a blank language, an empty label, and bookingInfo null", async () => {
    const attempts = [
      { bookingInfo: { url: "https://example.com/tickets", urlLabel: null } },
      { bookingInfo: { url: "https://example.com/tickets", urlLabel: { nl: "   " } } },
      { bookingInfo: { url: "https://example.com/tickets", urlLabel: {} } },
      { bookingInfo: null },
    ];

    const results = await Promise.all(
      attempts.map((extra) => harness.call("create_event", newEventInput(extra))),
    );
    expect(results.map((result) => result.isError)).toEqual([true, true, true, true]);
    expect(results.every((result) => textOf(result).length > 0)).toBe(true);
    expect(harness.mock.store.allEvents()).toHaveLength(0);
  });
});

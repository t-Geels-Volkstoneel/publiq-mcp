import { describe, expect, it } from "vitest";
import { EventStore } from "../src/mock/event-store.js";
import { MockProblem } from "../src/mock/problems.js";
import realEvent from "./fixtures/io-test-event.json" with { type: "json" };

/**
 * `fixtures/io-test-event.json` is a real document from publiq's test environment
 * (https://io-test.uitdatabank.be/events/16d2d729-c199-4ccf-a70f-c11c32575992), created with the
 * example body of the "Creating a new event" guide. Its creator id is redacted.
 */
const DOCS_EXAMPLE = {
  mainLanguage: "nl",
  name: { nl: "Voorbeeld @ Het Depot" },
  location: { "@id": "https://io-test.uitdatabank.be/places/787d7420-c06f-4935-b3c5-5cd5a1276796" },
  terms: [{ id: "0.50.4.0.0" }],
  calendarType: "single",
  subEvent: [{ startDate: "2023-01-18T17:30:00+01:00", endDate: "2023-01-18T23:00:00+01:00" }],
};

/** Properties of the real document the mock deliberately leaves out. */
const NOT_MOCKED = new Set(["sameAs", "production"]);

/** The derived properties compared between mock and real document. */
const pick = (event: Record<string, unknown>) => ({
  calendarType: event.calendarType,
  startDate: event.startDate,
  endDate: event.endDate,
  availableTo: event.availableTo,
  status: event.status,
  bookingAvailability: event.bookingAvailability,
  subEvent: event.subEvent,
  terms: event.terms,
  workflowStatus: event.workflowStatus,
  typicalAgeRange: event.typicalAgeRange,
});

describe("mock fidelity against a real io-test event", () => {
  const store = new EventStore("https://io-test.uitdatabank.be");
  const mocked = store.create(DOCS_EXAMPLE, "client@clients");

  it("returns the same top-level properties", () => {
    const realKeys = Object.keys(realEvent).filter((key) => !NOT_MOCKED.has(key));
    expect(Object.keys(mocked).toSorted()).toEqual(realKeys.toSorted());
  });

  it("derives the same calendar, status and availability values", () => {
    expect(pick(mocked)).toEqual(pick(realEvent));
  });
});

describe("mock fidelity for price info", () => {
  const store = new EventStore("https://io-test.uitdatabank.be");
  const event = store.create(
    { ...DOCS_EXAMPLE, priceInfo: [{ category: "base", price: 10, priceCurrency: "EUR" }] },
    "client@clients",
  );

  it("names a nameless base price on create, like POST /events", () => {
    expect(event.priceInfo).toEqual([
      {
        category: "base",
        price: 10,
        priceCurrency: "EUR",
        name: { nl: "Basistarief", fr: "Tarif de base", en: "Base tariff", de: "Basisrate" },
      },
    ]);
  });

  it("answers a nameless base price on PUT price-info with a 500, like io-test", () => {
    let thrown: unknown;
    try {
      store.setProperty(event, "priceInfo", [{ category: "base", price: 5, priceCurrency: "EUR" }]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(MockProblem);
    expect((thrown as MockProblem).problem.status).toBe(500);
  });
});

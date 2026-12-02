import { describe, expect, it } from "vitest";
import { searchEvents } from "../src/mock/search.js";
import type { EventDocument } from "../src/uitdatabank/types.js";

const NOW = new Date("2026-06-01T12:00:00Z");

function event(overrides: Partial<EventDocument>): EventDocument {
  return {
    "@id": `https://mock/events/${String(overrides.name?.nl)}`,
    mainLanguage: "nl",
    name: { nl: "event" },
    workflowStatus: "READY_FOR_VALIDATION",
    calendarType: "single",
    startDate: "2026-07-01T20:00:00+02:00",
    endDate: "2026-07-01T23:00:00+02:00",
    availableTo: "2026-07-01T23:00:00+02:00",
    availableFrom: "2026-01-01T00:00:00+01:00",
    ...overrides,
  };
}

const names = (params: string, events: EventDocument[]) =>
  searchEvents(events, new URLSearchParams(`embed=true&${params}`), NOW).member.map(
    (member) => (member as EventDocument).name.nl,
  );

describe("mock Search API default filters", () => {
  const events = [
    event({ name: { nl: "published" } }),
    event({ name: { nl: "draft" }, workflowStatus: "DRAFT" }),
    event({ name: { nl: "past" }, availableTo: "2026-05-01T23:00:00+02:00" }),
    event({ name: { nl: "embargoed" }, availableFrom: "2026-12-01T00:00:00+01:00" }),
  ];

  it("returns only published, currently available events by default", () => {
    expect(names("", events)).toEqual(["published"]);
  });

  it("returns drafts and past events when the filters are lifted", () => {
    expect(
      names("workflowStatus=DRAFT,READY_FOR_VALIDATION&availableFrom=*&availableTo=*", events),
    ).toEqual(["published", "draft", "past", "embargoed"]);
  });

  it("compares dates chronologically across timezone offsets", () => {
    // NOW is 12:00Z. 13:30+02:00 is 11:30Z (over); 13:30+01:00 would be 12:30Z (still on).
    const stillOn = event({ name: { nl: "on" }, availableTo: "2026-06-01T13:30:00+01:00" });
    expect(names("", [stillOn])).toEqual(["on"]);
    const ended = event({ name: { nl: "ended" }, availableTo: "2026-06-01T13:30:00+02:00" });
    expect(names("", [ended])).toEqual([]);
  });

  it("returns references only, unless embed is requested", () => {
    const page = searchEvents(events, new URLSearchParams(""), NOW);
    expect(page.member).toEqual([{ "@id": "https://mock/events/published", "@type": "Event" }]);
  });
});

/**
 * Where publiq's documentation and the real API disagree, or the docs show two spellings,
 * both client and mock accept both. One test per known variant.
 */
import { afterEach, describe, expect, it } from "vitest";
import { summarizeEvent } from "../src/mcp/tools/summaries.js";
import {
  MOCK_CLIENT_ID,
  MOCK_CLIENT_SECRET,
  startMockServer,
  type MockServer,
} from "../src/mock/server.js";
import type { PubliqHttpClient } from "../src/http/publiq-http-client.js";
import { EntryApi } from "../src/uitdatabank/entry-api.js";
import type { EventDocument } from "../src/uitdatabank/types.js";
import { newEventInput, PLACE_ID, singleDate } from "./harness.js";

let mock: MockServer | undefined;
afterEach(async () => {
  await mock?.close();
  mock = undefined;
});

async function tokenFrom(path: string): Promise<Response> {
  if (!mock) throw new Error("mock not started");
  return fetch(new URL(path, mock.urls.auth), {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: MOCK_CLIENT_ID,
      client_secret: MOCK_CLIENT_SECRET,
    }),
  });
}

function seedPublishedEvent(server: MockServer, labels: string[]) {
  const event = server.store.create(
    {
      mainLanguage: "nl",
      name: { nl: "Gelabeld" },
      terms: [{ id: "0.50.4.0.0" }],
      location: { "@id": `${server.urls.entry}/places/${PLACE_ID}` },
      workflowStatus: "READY_FOR_VALIDATION",
      labels,
      ...singleDate("2099-01-01"),
    },
    `${MOCK_CLIENT_ID}@clients`,
  );
  return event["@id"];
}

async function searchTotal(server: MockServer, query: string): Promise<number> {
  const response = await fetch(`${server.urls.search}/events/?${query}`, {
    headers: { "x-client-id": MOCK_CLIENT_ID },
  });
  return ((await response.json()) as { totalItems: number }).totalItems;
}

describe("mock accepts every documented variant", () => {
  it("issues tokens on both the current and the legacy token path", async () => {
    mock = await startMockServer();
    expect((await tokenFrom("/realms/uitid/protocol/openid-connect/token")).status).toBe(200);
    expect((await tokenFrom("/oauth/token")).status).toBe(200);
  });

  it("accepts x-client-id instead of a token on Search API only", async () => {
    mock = await startMockServer();
    expect(await searchTotal(mock, "")).toBe(0);

    const write = await fetch(`${mock.urls.entry}/events`, {
      method: "POST",
      headers: { "x-client-id": MOCK_CLIENT_ID },
    });
    expect(write.status).toBe(401);
  });

  it.each([
    ["labels[]=zomer", 1],
    ['labels="zomer"', 1],
    ["labels=zomer", 1],
    ["labels[]=zomer&labels[]=jazz", 1],
    ["labels[]=winter", 0],
  ])("filters labels written as %s", async (query, expected) => {
    mock = await startMockServer();
    seedPublishedEvent(mock, ["zomer", "jazz"]);
    expect(await searchTotal(mock, encodeURI(query))).toBe(expected);
  });

  it.each([
    "workflowStatus=DRAFT,READY_FOR_VALIDATION",
    "workflowStatus=DRAFT&workflowStatus=READY_FOR_VALIDATION",
  ])("accepts multiple workflow statuses written as %s", async (query) => {
    mock = await startMockServer();
    seedPublishedEvent(mock, []);
    expect(await searchTotal(mock, query)).toBe(1);
  });

  it("answers POST /events with both id and the deprecated eventId, as documented", async () => {
    mock = await startMockServer();
    const token = ((await (await tokenFrom("/oauth/token")).json()) as { access_token: string })
      .access_token;
    const input = newEventInput();
    const response = await fetch(`${mock.urls.entry}/events`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        mainLanguage: "nl",
        name: { nl: input.name },
        terms: [{ id: input.eventTypeId }],
        location: { "@id": `${mock.urls.entry}/places/${PLACE_ID}` },
        ...input.calendar,
      }),
    });
    const body = (await response.json()) as { id: string; eventId: string };
    expect(response.status).toBe(201);
    expect(body.eventId).toBe(body.id);
  });

  it("creates organizers in the deprecated format of the create guide (website, string name)", async () => {
    mock = await startMockServer();
    const organizer = mock.organizers.create(
      { mainLanguage: "nl", website: "https://nieuw.example.com", name: "Nieuwe vzw" },
      `${MOCK_CLIENT_ID}@clients`,
    );
    expect(organizer).toMatchObject({
      url: "https://nieuw.example.com",
      name: { nl: "Nieuwe vzw" },
    });
  });
});

/** An EntryApi whose HTTP client returns a canned response. */
function entryApiAnswering(response: unknown): EntryApi {
  const http = { request: () => Promise.resolve(response) } as unknown as PubliqHttpClient;
  return new EntryApi(http, "https://io-test.uitdatabank.be");
}

describe("client accepts every documented variant", () => {
  const event = { mainLanguage: "nl" } as never;

  it("reads the new event id from id, or from the deprecated eventId", async () => {
    await expect(entryApiAnswering({ id: "a", url: "u" }).createEvent(event)).resolves.toEqual({
      id: "a",
      url: "u",
    });
    await expect(entryApiAnswering({ eventId: "b", url: "u" }).createEvent(event)).resolves.toEqual(
      { id: "b", url: "u" },
    );
  });

  it("reads the image id from imageId (OpenAPI spec) or id (images guide)", async () => {
    const source = { url: "https://example.com/a.png" };
    const metadata = { description: "d", copyrightHolder: "cc", language: "nl" } as const;
    const url = "https://io-test.uitdatabank.be/images/a";
    for (const response of [
      { "@id": url, imageId: "a" },
      { "@id": url, id: "a" },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- two independent cases, kept readable.
      await expect(entryApiAnswering(response).uploadImage(source, metadata)).resolves.toEqual({
        id: "a",
        url,
      });
    }
  });

  it("reads the new organizer id from id, or from the deprecated organizerId", async () => {
    const organizer = { mainLanguage: "nl" } as never;
    await expect(
      entryApiAnswering({ organizerId: "o", url: "u" }).createOrganizer(organizer),
    ).resolves.toEqual({ id: "o", url: "u" });
  });

  it("summarizes events whose location is embedded or only a reference", () => {
    const base = {
      "@id": "https://io-test.uitdatabank.be/events/e1",
      mainLanguage: "nl",
      name: { nl: "Test" },
      workflowStatus: "DRAFT",
      calendarType: "permanent",
    } satisfies EventDocument;
    const placeUrl = `https://io-test.uitdatabank.be/places/${PLACE_ID}`;

    expect(
      summarizeEvent({ ...base, location: { "@id": placeUrl, name: { nl: "AB" } } }).location,
    ).toBe("AB");
    expect(summarizeEvent({ ...base, location: { "@id": placeUrl } }).location).toBe(PLACE_ID);
  });
});

describe("EntryApi path safety", () => {
  it("refuses '.' and '..' as path segments even when the tool schema is bypassed", async () => {
    const http = { request: () => Promise.resolve(undefined) } as unknown as PubliqHttpClient;
    const entryApi = new EntryApi(http, "https://io-test.uitdatabank.be");

    await expect(entryApi.removeLabel(PLACE_ID, "..")).rejects.toThrow("not a valid");
    expect(() => entryApi.placeReference(".")).toThrow("not a valid");
  });
});

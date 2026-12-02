/**
 * Limits and defences added after the second audit: bounded input, safe links, untrusted
 * upstream error bodies, cancellation, and a mock that only answers well-formed local requests.
 */
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { PubliqApiError } from "../src/http/errors.js";
import { PubliqHttpClient } from "../src/http/publiq-http-client.js";
import { startMockServer, type MockServer } from "../src/mock/server.js";
import type { EntryApi } from "../src/uitdatabank/entry-api.js";
import { applyEventUpdate } from "../src/uitdatabank/event-update.js";
import { SearchApi } from "../src/uitdatabank/search-api.js";
import { newEventInput, startHarness, textOf, type Harness } from "./harness.js";

let harness: Harness | undefined;
let mock: MockServer | undefined;
afterEach(async () => {
  await harness?.close();
  await mock?.close();
  harness = undefined;
  mock = undefined;
});

/** A throwaway HTTP server that answers every request with the given status and body. */
async function startFakeApi(status: number, body: string) {
  const server = createHttpServer((_request, response) => {
    response.writeHead(status, { "content-type": "application/json" }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** GETs a path on the running mock. */
function get(path: string, headers: Record<string, string> = {}) {
  if (!mock) throw new Error("mock not started");
  return fetch(new URL(path, mock.urls.entry), { headers });
}

describe("tool input limits", () => {
  it("refuses links that are not http(s)", async () => {
    harness = await startHarness();
    const result = await harness.call(
      "create_event",
      newEventInput({ contactPoint: { url: ["javascript:alert(1)"] } }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("http or https");
  });

  it("caps the number of labels, so one call cannot fan out into thousands of requests", async () => {
    harness = await startHarness();
    const labels = Array.from({ length: 21 }, (_, index) => `label-${index}`);
    const result = await harness.call("update_event", {
      eventId: "00000000-0000-4000-8000-000000000000",
      addLabels: labels,
    });
    expect(result.isError).toBe(true);
  });

  it("refuses invisible characters and conflicting label changes", async () => {
    harness = await startHarness();
    const { id } = await harness.callJson<{ id: string }>("create_event", newEventInput());

    const invisible = await harness.call("update_event", {
      eventId: id,
      addLabels: ["​​"],
    });
    expect(invisible.isError).toBe(true);

    const conflict = await harness.call("update_event", {
      eventId: id,
      addLabels: ["zomer"],
      removeLabels: ["zomer"],
    });
    expect(textOf(conflict)).toContain("both addLabels and removeLabels");
  });

  it("treats NFC and NFD spellings of a label as the same label", async () => {
    harness = await startHarness();
    const { id } = await harness.callJson<{ id: string }>("create_event", newEventInput());

    await harness.callJson("update_event", {
      eventId: id,
      addLabels: ["café", "café"],
    });
    const event = await harness.callJson<{ labels: string[] }>("get_event", { eventId: id });
    expect(event.labels).toEqual(["café"]);
  });
});

describe("untrusted upstream error bodies", () => {
  it("survives a problem body with malformed schemaErrors", async () => {
    const api = await startFakeApi(400, JSON.stringify({ title: "Bad", schemaErrors: [null] }));
    try {
      const error = await new PubliqHttpClient(api.url)
        .request("GET", "/terms")
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(PubliqApiError);
      expect(String(error)).toContain("publiq API error 400: Bad");
    } finally {
      await api.close();
    }
  });

  it("truncates huge problem texts before they reach the model", async () => {
    const api = await startFakeApi(400, JSON.stringify({ title: "x".repeat(100_000) }));
    try {
      const error = await new PubliqHttpClient(api.url)
        .request("GET", "/terms")
        .catch((caught: unknown) => caught);
      expect(String(error).length).toBeLessThan(1_000);
    } finally {
      await api.close();
    }
  });

  it("leaves malformed members out of a search page instead of failing it", async () => {
    const page = { itemsPerPage: 2, totalItems: 2, member: [{ "@id": "https://x/events/1" }, 42] };
    const api = await startFakeApi(200, JSON.stringify(page));
    try {
      const result = await new SearchApi(new PubliqHttpClient(api.url)).searchEvents({});
      expect(result.member).toHaveLength(1);
    } finally {
      await api.close();
    }
  });
});

describe("cancellation", () => {
  it("stops an update between steps once the client cancels", async () => {
    const calls: string[] = [];
    const controller = new AbortController();
    const entryApi = {
      updateName: () => {
        calls.push("name");
        controller.abort();
        return Promise.resolve();
      },
      addLabel: () => {
        calls.push("label");
        return Promise.resolve();
      },
    } as unknown as EntryApi;

    const result = await applyEventUpdate(
      entryApi,
      "id",
      { name: { nl: "Nieuw" }, addLabels: ["zomer"] },
      controller.signal,
    );
    expect(calls).toEqual(["name"]);
    expect(result.applied).toEqual(["name.nl"]);
    expect(result.skipped).toEqual([]);
    expect(result.failed?.step).toBe("addLabel:zomer");
  });
});

describe("mock server hardening", () => {
  it("answers malformed percent-encoding with 404, not 500", async () => {
    mock = await startMockServer();
    expect((await get("/events/%zz")).status).toBe(404);
  });

  it("rejects nonsense paging parameters", async () => {
    mock = await startMockServer();
    const response = await get("/places/?limit=abc", { "x-client-id": "mock-client-id" });
    expect(response.status).toBe(400);
  });

  it("refuses request bodies above 1 MB", async () => {
    mock = await startMockServer();
    const response = await fetch(new URL("/events", mock.urls.entry), {
      method: "POST",
      body: "x".repeat(1_100_000),
    });
    expect(response.status).toBe(413);
  });

  it("only answers requests addressed to itself (DNS rebinding)", async () => {
    mock = await startMockServer();
    const { port } = new URL(mock.urls.entry);
    const status = await new Promise<number | undefined>((resolve, reject) => {
      // fetch() does not let a caller set Host, so use node:http directly.
      httpRequest({ host: "127.0.0.1", port, path: "/terms", headers: { host: "evil.example" } })
        .on("response", (response) => {
          response.resume();
          resolve(response.statusCode);
        })
        .on("error", reject)
        .end();
    });
    expect(status).toBe(421);
  });
});

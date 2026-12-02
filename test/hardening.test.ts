/**
 * Limits and defences added after the second audit: bounded input, safe links, untrusted
 * upstream error bodies, cancellation, and a mock that only answers well-formed local requests.
 */
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { PubliqApiError } from "../src/http/errors.js";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { PubliqHttpClient } from "../src/http/publiq-http-client.js";
import { createClients } from "../src/mcp/clients.js";
import { createServer } from "../src/mcp/server.js";
import {
  MOCK_CLIENT_ID,
  MOCK_CLIENT_SECRET,
  startMockServer,
  type MockServer,
} from "../src/mock/server.js";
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
      { signal: controller.signal },
    );
    expect(calls).toEqual(["name"]);
    expect(result.applied).toEqual(["name.nl"]);
    expect(result.skipped).toEqual([]);
    expect(result.failed?.step).toBe("addLabel:zomer");
  });
});

describe("cancellation of requests in flight", () => {
  it("aborts the publiq request when the MCP client cancels a tool call", async () => {
    // A fake Entry API that accepts the request but never answers. Tokens come from the mock.
    let requestClosed!: () => void;
    const closed = new Promise<void>((resolve) => (requestClosed = resolve));
    const entry = createHttpServer((request) => request.socket.on("close", requestClosed));
    await new Promise<void>((resolve) => entry.listen(0, "127.0.0.1", resolve));
    mock = await startMockServer();
    const clients = createClients(
      { ...mock.urls, entry: `http://127.0.0.1:${(entry.address() as AddressInfo).port}` },
      MOCK_CLIENT_ID,
      MOCK_CLIENT_SECRET,
    );
    const server = createServer(clients, { readOnly: true });
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const controller = new AbortController();
      entry.once("request", () => controller.abort());
      const call = client.callTool(
        { name: "get_event", arguments: { eventId: "00000000-0000-4000-8000-000000000000" } },
        { signal: controller.signal },
      );
      await expect(call).rejects.toThrow(/abort/i);
      // Without the signal the request would hang for the full 30-second timeout.
      await closed;
    } finally {
      await client.close();
      await server.close();
      entry.closeAllConnections();
      await new Promise<void>((resolve) => entry.close(() => resolve()));
    }
  });

  it("aborts the HTTP request when the client cancels the tool call", async () => {
    // An API that accepts the connection but never answers.
    const server = createHttpServer(() => undefined);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const controller = new AbortController();
      const http = new PubliqHttpClient(url).withSignal(controller.signal);
      const pending = http.request("POST", "/events", { body: {} });
      setTimeout(() => controller.abort(), 20);
      await expect(pending).rejects.toThrow("cancelled. The change may still have been applied");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("update progress", () => {
  it("never turns a failing progress callback into a failed update", async () => {
    const entryApi = {
      updateName: () => Promise.resolve(),
      addLabel: () => Promise.resolve(),
    } as unknown as EntryApi;
    const result = await applyEventUpdate(
      entryApi,
      "id",
      { name: { nl: "Nieuw" }, addLabels: ["zomer"] },
      { onStepApplied: () => Promise.reject(new Error("connection closed")) },
    );
    expect(result).toEqual({ applied: ["name.nl", "addLabel:zomer"], skipped: [] });
  });

  it("reports each applied step when the client asks for progress", async () => {
    harness = await startHarness();
    const { id } = await harness.callJson<{ id: string }>("create_event", newEventInput());
    const progress: { progress: number; total?: number; message?: string }[] = [];
    const result = await harness.client.callTool(
      {
        name: "update_event",
        arguments: { eventId: id, name: { fr: "Jazz" }, addLabels: ["zomer"] },
      },
      { onprogress: (update) => progress.push(update) },
    );
    expect(result.isError).toBeFalsy();
    expect(progress).toEqual([
      { progress: 1, total: 2, message: "Applied name.fr" },
      { progress: 2, total: 2, message: "Applied addLabel:zomer" },
    ]);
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

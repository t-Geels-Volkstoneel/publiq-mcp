import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/client";
import { createClients } from "../src/mcp/clients.js";
import { createServer } from "../src/mcp/server.js";
import { loadSkillCatalog } from "../src/mcp/skills.js";
import {
  MOCK_CLIENT_ID,
  MOCK_CLIENT_SECRET,
  startMockServer,
  type MockServer,
} from "../src/mock/server.js";

export const PLACE_ID = "787d7420-c06f-4935-b3c5-5cd5a1276796";
export const JAZZ = "1.8.2.0.0";
const CONCERT = "0.50.4.0.0";

/** A single-date calendar on the given day, in Belgian summer time. */
export function singleDate(day: string) {
  return {
    calendarType: "single",
    subEvent: [{ startDate: `${day}T20:00:00+02:00`, endDate: `${day}T23:00:00+02:00` }],
  };
}

/** A minimal valid `create_event` input. */
export function newEventInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Jazz op het plein",
    eventTypeId: CONCERT,
    themeId: JAZZ,
    locationId: PLACE_ID,
    calendar: singleDate("2099-06-21"),
    ...overrides,
  };
}

export interface Harness {
  client: Client;
  mock: MockServer;
  /** Calls a tool and returns its result. */
  call(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
  /** Calls a tool, asserts success, and parses its JSON text output. */
  callJson<T = Record<string, unknown>>(name: string, args?: Record<string, unknown>): Promise<T>;
  close(): Promise<void>;
}

/**
 * Starts the mock APIs and the MCP server, connected to an MCP client over an in-memory
 * transport, so tests exercise the full path from tool call to HTTP and back.
 */
export async function startHarness(options: { readOnly?: boolean } = {}): Promise<Harness> {
  const mock = await startMockServer();
  const server = createServer(createClients(mock.urls, MOCK_CLIENT_ID, MOCK_CLIENT_SECRET), {
    readOnly: options.readOnly ?? false,
    skills: await loadSkillCatalog(),
  });
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const call = async (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args });

  return {
    client,
    mock,
    call,
    async callJson<T>(name: string, args: Record<string, unknown> = {}) {
      const result = await call(name, args);
      const text = textOf(result);
      if (result.isError) throw new Error(`Tool ${name} failed: ${text}`);
      return JSON.parse(text) as T;
    },
    async close() {
      await client.close();
      await server.close();
      await mock.close();
    },
  };
}

/** Concatenated text content of a tool result. */
export function textOf(result: CallToolResult): string {
  return result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

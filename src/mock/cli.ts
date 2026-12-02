#!/usr/bin/env node
import { MOCK_CLIENT_ID, MOCK_CLIENT_SECRET, startMockServer } from "./server.js";

/** Standalone mock of the publiq APIs, for manual testing with curl or the MCP Inspector. */
const DEFAULT_PORT = 4100;

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const mock = await startMockServer({ port });
const baseUrl = mock.urls.entry;

console.error(`publiq mock APIs listening on ${baseUrl}

Point the MCP server at it with:
  UITDATABANK_ENV=test
  UITDATABANK_CLIENT_ID=${MOCK_CLIENT_ID}
  UITDATABANK_CLIENT_SECRET=${MOCK_CLIENT_SECRET}
  UITDATABANK_AUTH_URL=${baseUrl}
  UITDATABANK_ENTRY_URL=${baseUrl}
  UITDATABANK_SEARCH_URL=${baseUrl}
  UITDATABANK_TAXONOMY_URL=${baseUrl}`);

const shutdown = () => void mock.close().then(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

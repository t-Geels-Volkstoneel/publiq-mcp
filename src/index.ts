#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { ConfigError, loadConfig } from "./config.js";
import { createClients } from "./mcp/clients.js";
import { createServer } from "./mcp/server.js";
import { loadSkillCatalog } from "./mcp/skills.js";
import { MOCK_CLIENT_ID, MOCK_CLIENT_SECRET, startMockServer } from "./mock/server.js";

/**
 * Entry point: reads the configuration, wires the API clients (against an in-process mock in
 * `mock` mode) and serves MCP over stdio. stdout carries the MCP protocol, so all logging goes
 * to stderr.
 */
async function main(): Promise<void> {
  const config = loadConfig(process.env);

  let clients;
  let closeMock: (() => Promise<void>) | undefined;
  if (config.environment === "mock") {
    const mock = await startMockServer();
    closeMock = () => mock.close();
    clients = createClients(mock.urls, MOCK_CLIENT_ID, MOCK_CLIENT_SECRET);
    console.error(
      "publiq-uitdatabank MCP: running against the in-memory mock. Data is lost on exit.",
    );
  } else {
    clients = createClients(config.urls, config.clientId, config.clientSecret);
    console.error(`publiq-uitdatabank MCP: running against the ${config.environment} environment.`);
  }

  const skills = config.serveGuide ? await loadSkillCatalog() : undefined;
  // serveStdio serves both 2025-era clients (initialize) and 2026-07-28 clients
  // (server/discover), building one server per connection from this factory. A server connected
  // straight to a StdioServerTransport would serve 2025-era clients only. See
  // https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28
  const handle = serveStdio(() => createServer(clients, { readOnly: config.readOnly, skills }));

  // An MCP client shuts a stdio server down by closing its stdin, then by sending SIGTERM.
  // The mock's HTTP server would otherwise keep the process alive after the client is gone.
  // See https://modelcontextprotocol.io/specification/latest/basic/transports/stdio (Shutdown).
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await handle.close();
      await closeMock?.();
    } finally {
      process.exit(0);
    }
  };
  process.stdin.on("end", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error: unknown) => {
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
});

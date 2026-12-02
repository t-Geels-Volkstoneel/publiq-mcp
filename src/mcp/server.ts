import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { UitdatabankClients } from "./clients.js";
import { registerGuide, SERVER_INSTRUCTIONS } from "./guide.js";
import { registerSkills, SKILLS_EXTENSION } from "./skills.js";
import { registerOrganizerAndImageTools } from "./tools/organizer-image-tools.js";
import { registerReadTools } from "./tools/read-tools.js";
import { registerWriteTools } from "./tools/write-tools.js";

const SERVER_NAME = "publiq-uitdatabank";
/** Read from package.json so the version reported to clients never drifts from the release. */
const SERVER_VERSION = (
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

interface ServerOptions {
  /** When true, only tools that read data are registered. */
  readOnly: boolean;
}

/**
 * Creates the MCP server with all tools, the guide resource and prompt, and the skill.
 * Transport-agnostic: the caller connects it to stdio, or to an in-memory transport in tests.
 */
export function createServer(clients: UitdatabankClients, options: ServerOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions: SERVER_INSTRUCTIONS,
      // An empty object declares the Skills extension without the optional directoryRead.
      capabilities: { extensions: { [SKILLS_EXTENSION]: {} } },
    },
  );
  registerGuide(server);
  registerSkills(server);
  registerReadTools(server, clients);
  if (!options.readOnly) {
    registerWriteTools(server, clients);
    registerOrganizerAndImageTools(server, clients);
  }
  return server;
}

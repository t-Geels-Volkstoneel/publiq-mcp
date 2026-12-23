import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import type { SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import type { UitdatabankClients } from "./clients.js";
import { registerGuide, serverInstructions } from "./guide.js";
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
  /**
   * Skills served through the MCP Skills extension; load once with `loadSkillCatalog()`.
   * Leave out to offer no guide at all (no skill, guide resource or prompt), for clients that
   * get the skill elsewhere, such as the Claude Code plugin.
   */
  skills?: SkillCatalog;
}

/**
 * Creates the MCP server with all tools and, when `options.skills` is given, the skill and the
 * guide resource and prompt.
 * Transport-agnostic: the caller connects it to stdio, or to an in-memory transport in tests.
 */
export function createServer(clients: UitdatabankClients, options: ServerOptions): McpServer {
  // Skills go in `extensions` so the SDK registers skill:// during construction.
  // https://ts.sdk.modelcontextprotocol.io/v2/servers/skills
  // The guide is a fixed URI (`uitdatabank://guide`), not a template, so it does not overlap
  // those skill templates and does not need the wrap-the-extension registration order.
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions: serverInstructions(options.skills !== undefined),
      ...(options.skills && { extensions: [options.skills] }),
    },
  );
  if (options.skills) {
    registerGuide(server);
  }
  registerReadTools(server, clients);
  if (!options.readOnly) {
    registerWriteTools(server, clients);
    registerOrganizerAndImageTools(server, clients);
  }
  return server;
}

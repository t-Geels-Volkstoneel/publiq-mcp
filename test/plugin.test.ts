import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { GUIDE_URI } from "../src/mcp/guide.js";
import { SKILL_URI } from "../src/mcp/skills.js";

interface PluginManifest {
  version: string;
  mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
}

const ROOT = new URL("../", import.meta.url);
const manifest = JSON.parse(
  readFileSync(new URL(".claude-plugin/plugin.json", ROOT), "utf8"),
) as PluginManifest;
const server = (() => {
  const declared = manifest.mcpServers.uitdatabank;
  if (!declared) throw new Error("plugin.json declares no uitdatabank MCP server");
  return declared;
})();

let client: Client | undefined;
afterEach(async () => {
  await client?.close();
  client = undefined;
});

/** Starts the plugin's server the way Claude Code does, with the plugin's default options. */
async function connect(env: Record<string, string>, protocolVersion?: string): Promise<Client> {
  const pluginRoot = fileURLToPath(new URL(".", ROOT)).replace(/[\\/]$/, "");
  const args = server.args.map((arg) => arg.replace("${CLAUDE_PLUGIN_ROOT}", pluginRoot));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args,
    env: { PATH: process.env.PATH ?? "", ...env },
    stderr: "ignore",
  });
  client = new Client(
    { name: "plugin-test", version: "1.0.0" },
    protocolVersion ? { versionNegotiation: { mode: { pin: protocolVersion } } } : {},
  );
  await client.connect(transport);
  return client;
}

describe("Claude Code plugin", () => {
  it("has the package version, so users get an update with every release", () => {
    const pkg = JSON.parse(readFileSync(new URL("package.json", ROOT), "utf8")) as {
      version: string;
    };
    expect(manifest.version).toBe(pkg.version);
  });

  it("passes every user option to the server", () => {
    expect(server.env).toEqual({
      UITDATABANK_ENV: "${user_config.environment}",
      UITDATABANK_CLIENT_ID: "${user_config.client_id}",
      UITDATABANK_CLIENT_SECRET: "${user_config.client_secret}",
      UITDATABANK_READ_ONLY: "${user_config.read_only}",
      UITDATABANK_SERVE_GUIDE: "false",
    });
  });

  it("starts the server against the mock with the default options", async () => {
    const mcp = await connect({
      UITDATABANK_ENV: "mock",
      UITDATABANK_CLIENT_ID: "",
      UITDATABANK_CLIENT_SECRET: "",
      UITDATABANK_READ_ONLY: "false",
      UITDATABANK_SERVE_GUIDE: "false",
    });
    const { tools } = await mcp.listTools();
    expect(tools.map((tool) => tool.name)).toContain("create_event");

    const types = await mcp.callTool({ name: "list_event_types", arguments: {} });
    expect(types.isError).toBeFalsy();
  });

  it("leaves the guide to the plugin's own skill, so Claude does not see it twice", async () => {
    const mcp = await connect(
      { UITDATABANK_ENV: "mock", UITDATABANK_SERVE_GUIDE: "false" },
      "2026-07-28",
    );
    expect(mcp.getInstructions()).toContain("skill publiq-uitdatabank:publiq-uitdatabank-events");
    expect(mcp.getInstructions()).not.toContain(SKILL_URI);
    const { resources } = await mcp.listResources();
    expect(resources).toEqual([]);
    const { prompts } = await mcp.listPrompts();
    expect(prompts).toEqual([]);
    await expect(mcp.request({ method: "skills/list", params: {} }, z.object({}))).rejects.toThrow(
      "Method not found",
    );
  });

  it("serves the guide when run as a plain MCP server", async () => {
    const mcp = await connect({ UITDATABANK_ENV: "mock" });
    const guide = await mcp.readResource({ uri: GUIDE_URI });
    expect(guide.contents[0]).toMatchObject({ mimeType: "text/markdown" });
  });

  it("offers only the read tools when read-only is on", async () => {
    const mcp = await connect({ UITDATABANK_ENV: "mock", UITDATABANK_READ_ONLY: "true" });
    const { tools } = await mcp.listTools();
    expect(tools.map((tool) => tool.name)).not.toContain("create_event");
  });

  it("serves 2026-07-28 clients, including the skill with its cache hint", async () => {
    const mcp = await connect({ UITDATABANK_ENV: "mock" }, "2026-07-28");
    expect(mcp.getNegotiatedProtocolVersion()).toBe("2026-07-28");

    const listed = await mcp.request(
      { method: "skills/list", params: {} },
      z.object({
        skills: z.array(z.object({ uri: z.string() })),
        ttlMs: z.number(),
      }),
    );
    expect(listed.skills.map((skill) => skill.uri)).toEqual([SKILL_URI]);
    expect(listed.ttlMs).toBe(3_600_000);
  });
});

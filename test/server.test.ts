import { createHash } from "node:crypto";
import { ProtocolErrorCode } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { GUIDE_URI } from "../src/mcp/guide.js";
import { SKILL_URI } from "../src/mcp/skills.js";
import { startHarness, type Harness } from "./harness.js";

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const READ_TOOLS = [
  "get_event",
  "list_event_types",
  "search_events",
  "search_organizers",
  "search_places",
];
const WRITE_TOOLS = [
  "create_event",
  "create_organizer",
  "delete_event",
  "publish_event",
  "update_event",
  "upload_image",
];

describe("MCP server surface", () => {
  it("offers read and write tools, with the delete marked destructive", async () => {
    harness = await startHarness();
    const { tools } = await harness.client.listTools();

    expect(tools.map((tool) => tool.name).toSorted()).toEqual(
      [...READ_TOOLS, ...WRITE_TOOLS].toSorted(),
    );
    const deleteTool = tools.find((tool) => tool.name === "delete_event");
    expect(deleteTool?.annotations?.destructiveHint).toBe(true);
    // Claude Code asks a person before every delete, whatever the permission mode.
    expect(deleteTool?._meta?.["anthropic/requiresUserInteraction"]).toBe(true);
    for (const tool of tools.filter((candidate) => READ_TOOLS.includes(candidate.name))) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }
  });

  it("offers only read tools in read-only mode", async () => {
    harness = await startHarness({ readOnly: true });
    const { tools } = await harness.client.listTools();
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(READ_TOOLS);
  });

  it("explains itself through instructions, a guide resource and a guide prompt", async () => {
    harness = await startHarness();

    expect(harness.client.getInstructions()).toContain(GUIDE_URI);

    const resource = await harness.client.readResource({ uri: GUIDE_URI });
    const guide = resource.contents[0];
    expect(guide && "text" in guide ? guide.text : "").toMatch(/^# Managing UiTdatabank events/);

    const prompt = await harness.client.getPrompt({ name: "uitdatabank_guide" });
    const message = prompt.messages[0]?.content;
    expect(message?.type === "text" ? message.text : "").toContain("search_places");
  });

  it("documents every tool in the guide", async () => {
    harness = await startHarness();
    const resource = await harness.client.readResource({ uri: GUIDE_URI });
    const guide = resource.contents[0];
    const text = guide && "text" in guide ? guide.text : "";
    for (const tool of [...READ_TOOLS, ...WRITE_TOOLS]) expect(text).toContain(`\`${tool}\``);
  });

  it("serves the guide as a skill through the MCP Skills extension", async () => {
    harness = await startHarness();
    const { client } = harness;
    expect(
      client.getServerCapabilities()?.extensions?.["io.modelcontextprotocol/skills"],
    ).toBeDefined();
    expect(client.getInstructions()).toContain(SKILL_URI);

    const skillEntry = z.object({
      uri: z.string(),
      frontmatter: z.object({ name: z.string(), description: z.string() }),
      resources: z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number() })),
    });
    const listed = await client.request(
      { method: "skills/list", params: {} },
      z.object({
        skills: z.array(skillEntry),
      }),
    );
    expect(listed.skills.map((skill) => skill.uri)).toEqual([SKILL_URI]);
    expect(listed.skills[0]?.frontmatter.name).toBe("publiq-uitdatabank-events");

    const { skill } = await client.request(
      { method: "skills/get", params: { uri: SKILL_URI } },
      z.object({ skill: skillEntry }),
    );
    expect(skill).toEqual(listed.skills[0]);

    // The digest and size must match the bytes resources/read returns, or hosts reject the skill.
    const read = await client.readResource({ uri: SKILL_URI });
    const content = read.contents[0];
    const bytes = Buffer.from(content && "text" in content ? content.text : "", "utf8");
    expect(bytes.toString()).toMatch(/^---\nname: publiq-uitdatabank-events\n/);
    expect(skill.resources).toEqual([
      {
        uri: SKILL_URI,
        digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
        size: bytes.length,
      },
    ]);

    await expect(
      client.request(
        { method: "skills/get", params: { uri: "skill://other/SKILL.md" } },
        z.object({}),
      ),
    ).rejects.toMatchObject({ code: ProtocolErrorCode.InvalidParams });
  });
});

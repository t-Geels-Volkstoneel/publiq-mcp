import { afterEach, describe, expect, it } from "vitest";
import { GUIDE_URI } from "../src/mcp/guide.js";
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
});

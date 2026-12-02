import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

/**
 * Serves the usage guide as an Agent Skill over MCP, following the Skills extension:
 * https://skills.extensions.modelcontextprotocol.io/specification/beta/skills
 *
 * The skill's only file, SKILL.md, is a `skill://` resource read with `resources/read`.
 * The extension adds `skills/list` and `skills/get`, which return its front matter and the
 * SHA-256 digest and size of every file, so hosts can verify what they load.
 */
export const SKILLS_EXTENSION = "io.modelcontextprotocol/skills";

const SKILL_NAME = "publiq-uitdatabank-events";
/** The final path segment must equal the skill's `name` (Skills extension, Resource Mapping). */
export const SKILL_URI = `skill://${SKILL_NAME}/SKILL.md`;

/** Resolves the same way from `src/mcp` (tsx, tests) and `dist/mcp` (published package). */
const SKILL_FILE = new URL(`../../skills/${SKILL_NAME}/SKILL.md`, import.meta.url);

/** The files never change while the server runs, so hosts may cache entries for an hour. */
const CACHE_HINT = { ttlMs: 3_600_000, cacheScope: "public" } as const;

/** SKILL.md exactly as stored: the digest and size must cover the bytes `resources/read` returns. */
export const SKILL_MARKDOWN = readFileSync(SKILL_FILE, "utf8");

/**
 * Parses the SKILL.md front matter. It holds only single-line `key: value` pairs, so no YAML
 * library is needed; anything else throws at start-up instead of serving wrong metadata.
 */
function parseFrontmatter(markdown: string): { name: string; description: string } {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  if (block === undefined) throw new Error(`${SKILL_URI} has no front matter`);
  const fields: Record<string, string> = {};
  for (const line of block.split(/\r?\n/)) {
    const match = /^([a-z-]+): (.+)$/.exec(line);
    if (!match?.[1] || !match[2]) {
      throw new Error(`Unsupported front matter line in ${SKILL_URI}: ${line}`);
    }
    fields[match[1]] = match[2];
  }
  return z
    .object({ name: z.literal(SKILL_NAME), description: z.string() })
    .strict()
    .parse(fields);
}

const frontmatter = parseFrontmatter(SKILL_MARKDOWN);
const bytes = Buffer.from(SKILL_MARKDOWN, "utf8");

/** The `Skill` entry returned by both `skills/list` and `skills/get`. */
const SKILL_ENTRY = {
  uri: SKILL_URI,
  frontmatter,
  resources: [
    {
      uri: SKILL_URI,
      digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
      size: bytes.length,
    },
  ],
};

const ListSkillsRequestSchema = z.object({
  method: z.literal("skills/list"),
  params: z.object({ cursor: z.string().optional() }).loose().optional(),
});

const GetSkillRequestSchema = z.object({
  method: z.literal("skills/get"),
  params: z.object({ uri: z.string() }).loose(),
});

export function registerSkills(server: McpServer): void {
  server.registerResource(
    SKILL_NAME,
    SKILL_URI,
    {
      title: "UiTdatabank events skill",
      description: frontmatter.description,
      mimeType: "text/markdown",
    },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: SKILL_MARKDOWN }] }),
  );

  server.server.setRequestHandler(ListSkillsRequestSchema, () => ({
    resultType: "complete",
    skills: [SKILL_ENTRY],
    ...CACHE_HINT,
  }));

  server.server.setRequestHandler(GetSkillRequestSchema, (request) => {
    // The extension requires Invalid params, as resources/read uses, for unknown skills.
    if (request.params.uri !== SKILL_URI) {
      throw new McpError(ErrorCode.InvalidParams, `Unknown skill: ${request.params.uri}`);
    }
    return { resultType: "complete", skill: SKILL_ENTRY, ...CACHE_HINT };
  });
}

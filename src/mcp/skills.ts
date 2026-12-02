import { fileURLToPath } from "node:url";
import type { SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";

/**
 * Serves the skills in `skills/` over MCP through the Skills extension
 * (`io.modelcontextprotocol/skills`), using the SDK's built-in catalog:
 * https://skills.extensions.modelcontextprotocol.io/specification/beta/skills
 *
 * Each file becomes a `skill://<name>/<path>` resource, and the SDK answers `skills/list` and
 * `skills/get` with each skill's front matter and the SHA-256 digest and size of its files.
 */
export const SKILL_URI = "skill://publiq-uitdatabank-events/SKILL.md";

/** Resolves the same way from `src/mcp` (tsx, tests) and `dist/mcp` (published package). */
const SKILLS_DIR = fileURLToPath(new URL("../../skills", import.meta.url));

/**
 * Loads the catalog once at start-up; attach it to every server with `catalog.attach(server)`.
 * `strict` turns any problem with a skill (bad front matter, a symlink) into a start-up error
 * instead of a skipped skill. The files only change with a new release, so clients may cache
 * listings and files for an hour.
 */
export function loadSkillCatalog(): Promise<SkillCatalog> {
  return loadSkills(SKILLS_DIR, {
    strict: true,
    cacheHint: { ttlMs: 3_600_000, cacheScope: "public" },
  });
}

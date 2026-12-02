// Copies the package version into the Claude Code plugin manifest. Runs after `changeset version`
// (npm run version-packages), so the release PR bumps both. Claude Code only offers users an
// update when the plugin's `version` changes:
// https://code.claude.com/docs/en/plugins-reference#version
import { readFileSync, writeFileSync } from "node:fs";

const MANIFEST = new URL("../.claude-plugin/plugin.json", import.meta.url);
const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as {
  version: string;
};

const manifest = readFileSync(MANIFEST, "utf8");
const pattern = /("version":\s*)"[^"]*"/;
if (!pattern.test(manifest)) throw new Error(".claude-plugin/plugin.json has no version field");
// Replace only the value, so the file keeps its prettier formatting.
writeFileSync(MANIFEST, manifest.replace(pattern, `$1${JSON.stringify(version)}`));

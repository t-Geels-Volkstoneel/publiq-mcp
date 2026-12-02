// Bundles the MCP server into one file for the Claude Code plugin (.claude-plugin/plugin.json).
// A plugin is installed as a plain Git checkout, without `npm ci` or a build, so the server and
// its dependencies must be committed as a ready-to-run file. CI rebuilds it and fails when the
// committed bundle is out of date.
//
// The bundle sits two folders below the repository root, like `dist/mcp/*.js`, so the
// `new URL("../../...", import.meta.url)` reads of package.json and the guide's SKILL.md still
// resolve.
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "plugin/server/index.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22.12",
  legalComments: "eof",
  logLevel: "warning",
  // Some dependencies are CommonJS and call `require`, which an ES module lacks.
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
});

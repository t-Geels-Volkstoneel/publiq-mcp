#!/usr/bin/env node
// Starts the MCP server for the Claude Code plugin (.claude-plugin/plugin.json) straight from
// the TypeScript in src/. Nothing is built or committed as generated code: when Claude Code
// installs or updates the plugin it installs the dependencies pinned in package-lock.json,
// without running any install scripts, and tsx compiles src/ in memory at start-up.
// See https://code.claude.com/docs/en/plugins/loading#node-js-package-dependencies.
let register;
try {
  ({ register } = await import("tsx/esm/api"));
} catch (error) {
  // The plugin still loads when that install failed or was skipped (it needs npm on PATH and
  // the npm registry within 60 seconds), but the dependencies are missing. Say how to fix it
  // instead of printing a bare module-not-found stack trace.
  if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
  console.error(
    "publiq-uitdatabank MCP: the plugin's dependencies are not installed, so the server cannot " +
      "start. Check that npm is on your PATH and that registry.npmjs.org is reachable, then run " +
      "`claude plugin update publiq-uitdatabank@publiq-mcp` (or uninstall and install the " +
      "plugin again) to retry the install.",
  );
  process.exit(1);
}

register();
await import("../src/index.ts");

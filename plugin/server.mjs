#!/usr/bin/env node
// Starts the MCP server for the Claude Code plugin (.claude-plugin/plugin.json) straight from
// the TypeScript in src/. Nothing is built or committed as generated code: when Claude Code
// installs or updates the plugin it installs the dependencies pinned in package-lock.json,
// without running any install scripts, and tsx compiles src/ in memory at start-up.
// See https://code.claude.com/docs/en/plugins/loading#node-js-package-dependencies.
import { register } from "tsx/esm/api";

register();
await import("../src/index.ts");

---
"publiq-uitdatabank-mcp": minor
---

Serve the `publiq-uitdatabank-events` skill over MCP through the Skills extension (`io.modelcontextprotocol/skills`): the server declares the extension, exposes `skill://publiq-uitdatabank-events/SKILL.md` and answers `skills/list`, `skills/get` and `resources/directory/read`. The `uitdatabank://guide` resource and the `uitdatabank_guide` prompt are unchanged.

Upgrade to the v2 MCP TypeScript SDK (`@modelcontextprotocol/server` 2.4). The server now also accepts clients on the 2026-07-28 revision of MCP, next to 2025-era clients.

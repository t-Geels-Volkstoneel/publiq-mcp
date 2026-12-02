# Agent guide

Local stdio MCP server for publiq's UiTdatabank Entry API, with an in-process mock of the
publiq APIs. See `README.md` for usage.

- Source layout: `src/http` (OAuth and HTTP client), `src/uitdatabank` (API wrappers and zod
  schemas), `src/mcp` (server, tools, guide), `src/mock` (fake publiq APIs).
- Standards: `.github/instructions/development.instructions.md`.
- Research official docs before changing platform-dependent code:
  `.github/instructions/web-research.instructions.md`.
- Verify with `npm run check` and, for Entry API changes, `npm run test:contract`.

---
"publiq-uitdatabank-mcp": minor
---

Improvements from an audit against the current MCP specification and the Claude Code plugin docs:

- Cancelling a tool call now also aborts the publiq request in flight, instead of letting it finish in the background. A cancelled write says it may still have been applied.
- `update_event` reports progress after each step when the client asks for it, so long updates show they are still alive.
- `delete_event` asks for approval on every call in Claude Code, also in auto and bypass-permissions modes (`anthropic/requiresUserInteraction`).
- New `UITDATABANK_SERVE_GUIDE` option (default `true`). The Claude Code plugin sets it to `false`: the plugin already ships the `publiq-uitdatabank-events` skill, so Claude no longer sees the same guide a second time as an MCP skill, resource and prompt.
- Plugin: declares the publiq hosts it connects to (`network.hosts`), sets its directory icon, explains how to fix a failed dependency install instead of printing a stack trace, and passes `claude plugin validate --strict` (now run in CI).

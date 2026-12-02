---
"publiq-uitdatabank-mcp": patch
---

Pin dependencies to versions that are at least a few days old, so the plugin's dependency
install also works on machines whose security tooling blocks just-published npm packages.
Without them the MCP server could not find `tsx` and failed to start.

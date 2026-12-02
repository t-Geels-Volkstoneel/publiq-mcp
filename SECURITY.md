# Security policy

## Reporting a vulnerability

Please do not open a public issue. Report it privately through
[GitHub's private vulnerability reporting](https://github.com/t-Geels-Volkstoneel/publiq-mcp/security/advisories/new)
with the steps to reproduce and the affected version.

## Supported versions

Only the latest release receives fixes. It runs on Node.js 22 and 24.

## Scope

In scope: the MCP server in `src/` and how it handles publiq credentials, tool input and API
responses. The built-in mock (`src/mock`) is a development aid that listens only on
`127.0.0.1`; issues there matter only when they affect the server or the tests.

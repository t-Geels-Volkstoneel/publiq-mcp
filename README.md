# publiq UiTdatabank MCP server

A local [MCP](https://modelcontextprotocol.io) server (stdio) for managing events in publiq's
[UiTdatabank](https://docs.publiq.be/docs/uitdatabank/entry-api/introduction) through the Entry
API. It can search, create, update, publish, cancel and delete events.

By default it runs against a **built-in mock** of the publiq APIs, so it works without a
publiq account. Point it at the test or production environment once you have client
credentials.

## Tools

| Tool               | What it does                                                       |
| ------------------ | ------------------------------------------------------------------ |
| `search_events`    | Search events (Search API), including drafts via `workflowStatus`. |
| `get_event`        | Read one event (Entry API).                                        |
| `search_places`    | Find the venue to use as an event's location.                      |
| `list_event_types` | List event type and theme terms (Taxonomy API).                    |
| `create_event`     | Create an event, as a draft unless `publish` is true.              |
| `update_event`     | Change properties, cancel, postpone or mark sold out.              |
| `publish_event`    | Publish a draft.                                                   |
| `delete_event`     | Delete an event. Irreversible.                                     |

The server also exposes a usage guide, as the resource `uitdatabank://guide` and the prompt
`uitdatabank_guide`. It is the same text as the
[`publiq-uitdatabank-events` skill](skills/publiq-uitdatabank-events/SKILL.md).

## Installation

Requires Node.js 20 or newer.

```bash
npm ci
```

```bash
npm run build
```

### Claude Code

```bash
claude mcp add --transport stdio publiq-uitdatabank -- node /absolute/path/to/publiq-mcp/dist/index.js
```

To use a real environment, add `--env` options before `--transport`, for example
`--env UITDATABANK_ENV=test --env UITDATABANK_CLIENT_ID=... --env UITDATABANK_CLIENT_SECRET=...`.

### Claude Desktop and other clients

Add the server to the client's MCP configuration (for Claude Desktop:
`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "publiq-uitdatabank": {
      "command": "node",
      "args": ["/absolute/path/to/publiq-mcp/dist/index.js"],
      "env": {
        "UITDATABANK_ENV": "test",
        "UITDATABANK_CLIENT_ID": "your-client-id",
        "UITDATABANK_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

Leave out `env` to use the mock.

### Install the guide as a skill

```bash
npx forward-nexus add <this-repository> --skill publiq-uitdatabank-events
```

## Configuration

| Variable                                                                                              | Default         | Meaning                                                  |
| ----------------------------------------------------------------------------------------------------- | --------------- | -------------------------------------------------------- |
| `UITDATABANK_ENV`                                                                                     | `mock`          | `mock`, `test` or `production`.                          |
| `UITDATABANK_CLIENT_ID`                                                                               |                 | Client id from publiq. Required for `test`/`production`. |
| `UITDATABANK_CLIENT_SECRET`                                                                           |                 | Client secret. Required for `test`/`production`.         |
| `UITDATABANK_READ_ONLY`                                                                               | `false`         | `true` registers only the four read tools.               |
| `UITDATABANK_AUTH_URL`, `UITDATABANK_ENTRY_URL`, `UITDATABANK_SEARCH_URL`, `UITDATABANK_TAXONOMY_URL` | per environment | Override a service URL.                                  |

Credentials are obtained with the OAuth2 client-credentials flow and cached until shortly before
they expire. They are never written to logs or tool output.

## The mock

In `mock` mode the server starts the mock in-process. To run it separately, for example to
point another tool at it:

```bash
npm run mock
```

It listens on port 4100 (override with `PORT`) and prints the environment variables to use.
The mock follows the documented Entry, Search and Taxonomy API behaviour. It validates request
bodies, returns RFC 7807 problem responses, and produces event documents shaped like those of
the real io-test environment. Where the documentation and the live API differ, it accepts both
forms. `test/compatibility.test.ts` lists those cases.

## Development

| Command                 | What it does                                                        |
| ----------------------- | ------------------------------------------------------------------- |
| `npm run dev`           | Run the server from source.                                         |
| `npm test`              | Unit and end-to-end tests against the mock.                         |
| `npm run test:contract` | Validate the request bodies against publiq's official JSON schemas. |
| `npm run lint`          | oxlint, including type-aware rules.                                 |
| `npm run lint:health`   | Coverage plus fallow (dead code, duplication, complexity).          |
| `npm run check`         | Typecheck, lint, format check, tests and fallow.                    |
| `npm run changeset`     | Record a change for the changelog (see `.changeset/README.md`).     |
| `npm run inspector`     | Open the built server in the MCP Inspector.                         |

A pre-commit hook runs prettier and oxlint on staged files, followed by a fallow audit of the
changes. See [`.github/instructions/development.instructions.md`](.github/instructions/development.instructions.md)
for the coding standards.

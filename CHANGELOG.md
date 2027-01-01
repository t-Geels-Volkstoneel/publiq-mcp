# publiq-uitdatabank-mcp

## 1.1.1

### Patch Changes

- aaeef72: Copy image file bytes into a Uint8Array before building the upload Blob, so TypeScript 7 accepts the Buffer.
- d97e54f: Accept a booking `url` without `urlLabel`. publiq now fills in a default label when the label is omitted.
- 8046bbf: Serve the skill catalog through the MCP server constructor, which is how SDK 2.6 expects extensions to be wired.

## 1.1.0

### Minor Changes

- c50b21d: Improvements from an audit against the current MCP specification and the Claude Code plugin docs:

  - Cancelling a tool call now also aborts the publiq request in flight, instead of letting it finish in the background. A cancelled write says it may still have been applied.
  - `update_event` reports progress after each step when the client asks for it, so long updates show they are still alive.
  - `delete_event` asks for approval on every call in Claude Code, also in auto and bypass-permissions modes (`anthropic/requiresUserInteraction`).
  - New `UITDATABANK_SERVE_GUIDE` option (default `true`). The Claude Code plugin sets it to `false`: the plugin already ships the `publiq-uitdatabank-events` skill, so Claude no longer sees the same guide a second time as an MCP skill, resource and prompt.
  - Plugin: declares the publiq hosts it connects to (`network.hosts`), sets its directory icon, explains how to fix a failed dependency install instead of printing a stack trace, and passes `claude plugin validate --strict` (now run in CI).

- 5987ca0: Serve the `publiq-uitdatabank-events` skill over MCP through the Skills extension (`io.modelcontextprotocol/skills`): the server declares the extension, exposes `skill://publiq-uitdatabank-events/SKILL.md` and answers `skills/list`, `skills/get` and `resources/directory/read`. The `uitdatabank://guide` resource and the `uitdatabank_guide` prompt are unchanged.

  Upgrade to the v2 MCP TypeScript SDK (`@modelcontextprotocol/server` 2.4). The server now also accepts clients on the 2026-07-28 revision of MCP, next to 2025-era clients.

### Patch Changes

- 01bb11a: `update_event` refuses deleted events: publiq accepts changes to them, so the tool reported
  success for an event no calendar shows. Unknown event ids now fail before any change is sent.
  `upload_image` explains what to do when publiq cannot download an image URL.
- 1105dc3: Make the `publiq-uitdatabank-events` skill self-contained: inline the advice for `403` errors instead of linking to GitHub, give untrusted input its own section, show `organizerId` in the example, and add `compatibility` and `metadata` to the front matter.

## 1.0.2

### Patch Changes

- 13339be: Fix `update_event` with `priceInfo` failing with a publiq 500 ("Translated data should be an associative array with at least one value") when the base price has no name. The client now sends UiTdatabank's default base price name, as `create_event` already got from the API, and the mock rejects a nameless base price on update the same way publiq's test environment does.

## 1.0.1

### Patch Changes

- e4a0e69: Pin dependencies to versions that are at least a few days old, so the plugin's dependency
  install also works on machines whose security tooling blocks just-published npm packages.
  Without them the MCP server could not find `tsx` and failed to start.

## 1.0.0

### Major Changes

- ef02234: First stable release, 1.0.0. The tools, their inputs and the configuration variables are now considered stable: breaking changes to them will need a new major version.

### Minor Changes

- a4e8851: Hardening after a code audit:

  - Refuse `.` and `..` as labels, term ids or other URL path segments. A label `..` used to turn `update_event` into a request to delete the event.
  - Stop the server when the MCP client closes stdin, so the built-in mock no longer leaves an orphaned process behind.
  - Time out publiq requests after 30 seconds, name the host when it cannot be reached, and warn that a timed-out write may still have been applied.
  - Refuse to start when client credentials are set without `UITDATABANK_ENV`, instead of silently using the mock. Empty variables count as unset. URL overrides must use https (except localhost) and must not contain a path.
  - Validate the token and taxonomy responses, non-JSON bodies and cross-field rules (end date before start date, a reason on an available status, min age above max age) before any write is sent.
  - `create_event` rejects `availableFrom` without `publish` instead of ignoring it. `update_event` is marked destructive and explains that `contactPoint`, `priceInfo` and `bookingInfo` are replaced as a whole.
  - Requires Node.js 22.12 or newer (Node 22 and 24 are supported and tested). Node 20 reached end-of-life on 30 April 2026.
  - Bound model-supplied input: at most 20 labels, prices, opening hours or contact entries per call, 500 dates, 90-character names, 500-character search queries. Labels are NFC-normalised, de-duplicated, and may not contain invisible characters or appear in both `addLabels` and `removeLabels`.
  - Accept only http(s) links in `bookingInfo.url` and `contactPoint.url`.
  - Validate and truncate publiq error bodies before they reach the model, and leave malformed documents out of search results instead of failing the search.
  - `update_event` stops between steps when the client cancels the call.
  - Tool results are compact JSON.
  - Mock: 1 MB body limit, answers only requests addressed to itself, returns 400/404 instead of 500 for malformed paths and paging parameters, and forgets expired tokens.
  - New guide, `docs/getting-credentials.md`: requesting publiq test credentials, configuring the server, the review before production access, and switching to production.

- e8e6ad5: Claude Code plugin: the repository is now a plugin marketplace with the `publiq-uitdatabank` plugin. It runs the server from `src/` through tsx, with the dependencies Claude Code installs from `package-lock.json`, so nothing pre-built is shipped. It asks for the environment, client id, client secret (stored in the keychain) and read-only mode when enabled, and brings the usage guide as a skill. `npm run version-packages` keeps the plugin version equal to the package version. `tsx` moved from devDependencies to dependencies.
- a188863: Images and organizers:

  - New `upload_image` tool: uploads a PNG, JPEG or GIF of at most 21 MB to UiTdatabank, either from a public URL (publiq downloads it) or from a local file (sent as `multipart/form-data`). Local files are checked by content, not by name, so only real images leave the computer.
  - `create_event` links uploaded images with `imageIds`; `update_event` adds them with `addImages`, picks the main image with `mainImageId` and unlinks them with `removeImages`.
  - New `search_organizers` tool: finds existing organizers by website (ignoring `www.` and a trailing slash) or by name, as publiq requires before creating one.
  - New `create_organizer` tool, with name, website, description, address, contact details and images. It first checks for an organizer with the same website and returns that one's id instead of creating a duplicate.
  - Mock: image upload (JSON and multipart), linking images to events, organizer search and creation, publiq's `duplicate-url` problem, and two sample organizers.

- 8fc8989: First release: a local stdio MCP server for managing UiTdatabank events through publiq's Entry API, with search, create, update, publish and delete tools, a built-in mock of the publiq APIs, and a usage guide served as an MCP resource and prompt.

### Patch Changes

- d15cbb0: New guide, `docs/editing-in-uitdatabank.md`: how to make events created with this server editable on uitdatabank.be (link them to an organisation you manage), and why the server cannot edit events you created yourself in the web interface, with the options that remain.

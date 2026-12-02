---
"publiq-uitdatabank-mcp": minor
---

Hardening after a code audit:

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

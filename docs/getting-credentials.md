# Getting publiq credentials

This guide takes you from "I installed the MCP server" to "my assistant creates real events in
UiTdatabank". You need two sets of credentials from publiq: first for the **test**
environment, later for **production**. Both are free.

The steps follow publiq's own
[Entry API getting-started guide](https://docs.publiq.be/docs/uitdatabank/entry-api/getting-started).
Check that page as well if something below no longer matches what you see: publiq can change
its process at any time.

## Before you start

- The server is installed and built, and connected to your assistant (see the
  [README quick start](../README.md#quick-start-no-publiq-account-needed)). Try it against the
  built-in mock first, so you know the connection works before you add credentials.
- You know which organisation you are entering events for. publiq reviews the data you create
  before you get production access, so the events should be real and useful.

## What you get, and what it is called

publiq gives you a **client id** and a **client secret**. Together they are your "API key".
The server exchanges them for short-lived access tokens on its own, so you only configure the
two values.

| Name in publiq's portal | Environment variable for this server |
| ----------------------- | ------------------------------------ |
| Client id               | `UITDATABANK_CLIENT_ID`              |
| Client secret           | `UITDATABANK_CLIENT_SECRET`          |

The test and production environments each have their **own** client id and secret. Test
credentials do not work on production, and the other way round
([publiq: environments](https://docs.publiq.be/docs/authentication/environments)).

> **Do you have an old "API key"?** Integrations registered with publiq before or early in 2023
> received an API key instead of a client id and secret. This server does not support API keys,
> and publiq's documentation says they are unsupported after 30 September 2026. Request a client id and secret for
> your integration on publiq platform instead
> ([publiq: Entry API authentication](https://docs.publiq.be/docs/uitdatabank/entry-api/authentication)).

## Step 1: get test credentials

1. Go to [publiq platform](https://platform.publiq.be), publiq's self-service portal.
2. Register a new integration. When asked which API you want to use, choose
   **UiTdatabank Entry API**
   ([publiq: requesting credentials](https://docs.publiq.be/docs/authentication/requesting-credentials)).
3. After registering, the portal shows your test client id and client secret right away.

You do not need separate credentials for searching or for the event types:

- The **Search API**, which `search_events`, `search_places` and `search_organizers` use,
  accepts the same access token as the Entry API
  ([publiq: Search API authentication](https://docs.publiq.be/docs/uitdatabank/search-api/authentication)).
- The **Taxonomy API**, which `list_event_types` uses, needs no authentication.

## Step 2: configure the server for the test environment

Add three environment variables to your MCP client configuration. For Claude Desktop, in
`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "publiq-uitdatabank": {
      "command": "node",
      "args": ["/absolute/path/to/publiq-mcp/dist/index.js"],
      "env": {
        "UITDATABANK_ENV": "test",
        "UITDATABANK_CLIENT_ID": "your-test-client-id",
        "UITDATABANK_CLIENT_SECRET": "your-test-client-secret"
      }
    }
  }
}
```

For Claude Code:

```bash
claude mcp add --env UITDATABANK_ENV=test --env UITDATABANK_CLIENT_ID=your-test-client-id --env UITDATABANK_CLIENT_SECRET=your-test-client-secret --transport stdio publiq-uitdatabank -- node /absolute/path/to/publiq-mcp/dist/index.js
```

Restart your assistant (or its MCP connection) after changing the configuration.

**Do not forget `UITDATABANK_ENV`.** Without it the server refuses to start, instead of
quietly using the mock with your real credentials.

Keep the client secret private: don't paste it in a chat, commit it to Git, or share
screenshots of the configuration file. If it leaks anyway, contact publiq to replace it.

## Step 3: check that it works

Ask your assistant, for example:

1. _"Search the UiTdatabank places in postal code 9000."_ This proves the token and the Search
   API work.
2. _"Create a draft test event ..."_ with a real-looking name, date and place. This proves you
   can write. Drafts are not visible to the public.

If something fails, the error message usually says why:

| Message                                                    | What to do                                                                               |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `Could not obtain an access token ... invalid_client`      | The client id or secret is wrong, or belongs to the other environment. Copy them again.  |
| `UITDATABANK_CLIENT_ID is set, but UITDATABANK_ENV is not` | Add `UITDATABANK_ENV=test`.                                                              |
| `publiq API error 403: Forbidden`                          | Your client may not edit that event, for example because another integration created it. |
| `Could not reach <host>`                                   | No internet connection, or a firewall or proxy blocks publiq's servers.                  |

The test environment contains different data from production, so places and events you know
from UiTinVlaanderen may be missing there.

## Step 4: build up test events for publiq's review

publiq only gives production access after it has reviewed what your integration creates on the
test environment. You need **at least 5 events** on test. publiq checks two things
([publiq: getting started, step 2](https://docs.publiq.be/docs/uitdatabank/entry-api/getting-started)):

1. Is the data good enough for public calendars such as UiTinVlaanderen?
2. Is the integration robust: can it also update and delete what it created?

Use publiq's checklist when you create the test events. This is how the server's tools map to it:

| publiq checklist item | How to meet it with this server                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                | Plain text only. No HTML, and no "AFGELAST" or "UITVERKOCHT" in the title (use `status` and `bookingAvailability` for that).                  |
| `terms`               | Exactly one event type, and preferably one theme. `list_event_types` lists both.                                                              |
| `location`            | Reuse an existing place. `search_places` finds it; `create_event` only accepts an existing place id.                                          |
| `calendar`            | `single` for one day, `multiple` for several separate days, `periodic` for something recurring, such as a weekly course.                      |
| `description`         | Plain text with line breaks. Strongly recommended: calendars often skip events without one.                                                   |
| `typicalAgeRange`     | Recommended, especially for children or seniors. A range up to 12 or lower marks the event as one for children.                               |
| `bookingInfo`         | Add a ticket link or reservation contact when there is one.                                                                                   |
| `organizer`           | Reuse an existing organizer: `search_organizers` finds it by website or name. Only if none exists, `create_organizer` creates one.            |
| `mediaObject` (image) | Recommended. `upload_image` uploads a photo (from a URL or a file), `create_event` links it with `imageIds`. Only use images you may publish. |

To show that updates and deletes work, ask your assistant to change one of the test events
(for example a new date, or mark it as sold out), cancel another one with `update_event`, and
delete a duplicate with `delete_event`.

Write down the id of every test event: `create_event` returns it, and publiq asks for these
ids in the next step. A search on the test environment also returns other integrations' events,
so keeping the ids as you go is easier than finding them back later.

## Step 5: request production access

1. In [publiq platform](https://platform.publiq.be), request the **activation** of your
   integration.
2. [Contact publiq](https://docs.publiq.be/#contact-us) with the subject **"content check"** and
   include the ids of your test events.
3. publiq validates the integration and may ask for changes. When everything is in order, your
   production client id and secret appear in publiq platform.

## Step 6: switch to production

Change the three variables to the production values:

```json
"env": {
  "UITDATABANK_ENV": "production",
  "UITDATABANK_CLIENT_ID": "your-production-client-id",
  "UITDATABANK_CLIENT_SECRET": "your-production-client-secret"
}
```

Some advice for the first days on production:

- Start with `"UITDATABANK_READ_ONLY": "true"` to check that searching works before you allow
  any changes.
- Published events on production are public and appear on UiTinVlaanderen and many other
  calendars. Create drafts first, and publish only after you checked them.
- Events created with this server belong to your **integration**, not to a person. People who
  log in on [uitdatabank.be](https://www.uitdatabank.be) do not see them in their dashboard and
  cannot edit them, unless you make them an owner. publiq explains how in
  [this helpdesk article (Dutch)](https://helpdesk.publiq.be/hc/nl/articles/26125476448018-Hoe-kan-ik-mijn-organisatie-beheren)
  ([publiq: Entry API authentication](https://docs.publiq.be/docs/uitdatabank/entry-api/authentication)).

## Sources

All publiq facts in this guide come from publiq's documentation, read on 2 December 2026:

- [Entry API: getting started](https://docs.publiq.be/docs/uitdatabank/entry-api/getting-started)
- [Entry API: authentication](https://docs.publiq.be/docs/uitdatabank/entry-api/authentication)
- [Requesting client credentials](https://docs.publiq.be/docs/authentication/requesting-credentials)
- [Authorization server URLs and environments](https://docs.publiq.be/docs/authentication/environments)
- [Search API: authentication](https://docs.publiq.be/docs/uitdatabank/search-api/authentication)
- [Taxonomy API: authentication](https://docs.publiq.be/docs/uitdatabank/taxonomy-api/authentication)
- [Entry API: images](https://docs.publiq.be/docs/uitdatabank/entry-api/shared/images)
- [Entry API: finding and reusing organizers](https://docs.publiq.be/docs/uitdatabank/entry-api/organizers/finding-and-reusing-organizers)

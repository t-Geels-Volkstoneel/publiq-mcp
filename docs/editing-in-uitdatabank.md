# Editing MCP events on uitdatabank.be

This guide is for people who already enter events for their organisation on
[uitdatabank.be](https://www.uitdatabank.be) with their own account, and now also use this MCP
server. It answers two questions:

1. Can I see and edit the events my assistant creates in the UiTdatabank web interface?
   **Yes, if you link them to your organisation and you are a manager of that organisation.**
2. Can my assistant edit the events I created myself on uitdatabank.be? **Not by default.**
   You can ask publiq for an exception; see [the other direction](#the-other-direction-editing-your-own-events-with-the-mcp).

## Why MCP events do not show up in your account by themselves

Every event in UiTdatabank has a `creator`, and the creator may edit it. This server logs in
with your integration's client id and secret, not with your personal account. So the creator
of everything it makes is your **integration**, not you. publiq's documentation says so
directly: when an integration creates events, people who log in on uitdatabank.be "will not
see those events in their dashboard or edit them", because "there is no other link between the
event and the UiTiD users"
([publiq: creating an event](https://docs.publiq.be/docs/uitdatabank/entry-api/events/create)).

There is one other link UiTdatabank does recognise: the **organisation**. publiq lets you edit
an event when "you have been added as an owner of the organisation that owns the event"
([publiq: updating an event, permissions](https://docs.publiq.be/docs/uitdatabank/entry-api/events/update)).
In the web interface an owner is called a **beheerder**. According to publiq's helpdesk, a
beheerder "can edit the organisation page and all linked events"
([helpdesk: Hoe kan ik mijn organisatie beheren?](https://helpdesk.publiq.be/hc/nl/articles/26125476448018-Hoe-kan-ik-mijn-organisatie-beheren)).

So the solution is: link every event the assistant creates to your organisation, and make sure
you (and your colleagues) are beheerder of that organisation.

## Step 1: become beheerder of your organisation

Check on uitdatabank.be, on your home page under the tab **"Mijn organisaties"**. If your
organisation is listed there, you are already a beheerder. Go to step 2.

If it is not listed, request management rights (steps from publiq's helpdesk):

1. In UiTdatabank, click **"Zoeken"** on the left and choose to search **"Organisaties"**.
2. Type the name of your organisation and click its title.
3. On the organisation's page, click **"Beheer aanvragen"** in the menu on the right.
4. A current beheerder gets a notification. Once they approve, you receive an email.

A beheerder can add colleagues as well: on the organisation's page, click
**"Beheerders aanpassen"** and add their email address. The colleague must have logged in on
uitdatabank.be at least once, so they have a UiTiD account; otherwise you get an error.

If nobody approves your request, for example because no one manages the organisation anymore,
[contact publiq](https://docs.publiq.be/#contact-us).

## Step 2: find your organisation's id

Ask your assistant, for example: _"Search the UiTdatabank organizer with website
https://www.my-organisation.be."_ It uses `search_organizers` and returns the organisation's
`id`. Searching by website is more reliable than by name; publiq ignores differences such as
`www.` and a trailing slash.

Tip: tell the assistant to always use this organizer, or put it in your project instructions,
for example: _"All events are organised by organizer id `<id>`."_

## Step 3: link the events to your organisation

- **New events:** the assistant passes your organisation as `organizerId` to `create_event`.
- **Events the assistant created earlier without an organizer:** ask it to link them, for
  example _"Set the organizer of event `<event id>` to `<organizer id>`."_ It uses
  `update_event` with `organizerId`. This works because the integration is the creator of
  those events.

Events without an organizer can only be changed through this MCP server, by nobody in the web
interface.

## Step 4: find the events in UiTdatabank

publiq's helpdesk describes two ways for a beheerder:

- **Via the organisation page:** on the right of your organisation's page you find the lists of
  linked events and places.
- **Via search:** click **"Zoeken"**, choose **"Evenementen en locaties"**, click the bookmark
  icon on the right, and choose **'Aanbod "name of your organisation"'**. This shows every event
  linked to your organisation.

From there you can open and edit the event as usual. Changes made in the web interface are
visible to the assistant too: it reads the current state with `get_event` before every update.

The events do not necessarily appear in your personal list of events you created yourself, since
you are not their creator. The organisation page and the saved search are the places to look.

Note: the test environment and production have separate data. Events created with test
credentials are not on www.uitdatabank.be.

## What if my organisation is not in UiTdatabank yet?

Then you have two options:

- **Recommended: create it yourself on uitdatabank.be** with your own account, and check that
  it appears under "Mijn organisaties". Then follow steps 2 to 4.
- **Let the assistant create it** with `create_organizer`. Be aware that its creator is then your
  integration as well, so nobody is beheerder yet. You can still try "Beheer aanvragen" on its
  page, but publiq's helpdesk describes approval by an existing beheerder, and there is none. In
  that case [contact publiq](https://docs.publiq.be/#contact-us) and ask them to make you
  beheerder.

Either way, search first: publiq does not allow duplicate organisations, and the server refuses
to create an organizer whose website already exists.

## The other direction: editing your own events with the MCP

Events you created yourself on uitdatabank.be have **you** as creator. The integration is not
the creator, and it cannot be a beheerder either: beheerders are people with a UiTiD account,
added by email address. So:

| What you ask the assistant                    | Result                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Read or search those events                   | Works. Events are public; `get_event` and `search_events` (with `organizerId`) find them. |
| Change, cancel, publish or delete one of them | Fails with `publiq API error 403: Forbidden`.                                             |

What you can do:

1. **Keep editing those events on uitdatabank.be**, and use the assistant for new events.
2. **Ask publiq for extra permissions for your integration.** publiq can allow a client to edit
   "events linked to a specific organizer"
   ([publiq: updating an event, permissions](https://docs.publiq.be/docs/uitdatabank/entry-api/events/update)).
   [Contact publiq](https://docs.publiq.be/#contact-us), give your integration's client id and
   your organisation's organizer id, and explain why. publiq decides whether you qualify. If
   they agree, the assistant can edit all events of your organisation, including yours.
3. **Recreate an event with the assistant.** Only for drafts or events that are not yet
   public, and delete the old one afterwards, so there are no duplicates.

## Options that do not work with this server

- **Logging in as yourself.** publiq also has _user_ access tokens, which act on behalf of a
  person; events created that way belong to that person. This server only supports client
  credentials, so it always acts as the integration.
- **Contributors.** The Entry API can add email addresses as contributors of an event, but
  publiq marks this system as deprecated and advises against building on it
  ([publiq: contributors](https://docs.publiq.be/docs/uitdatabank/entry-api/shared/contributors)).
  This server does not support it.
- **Requesting ownership through the API.** The Entry API reference contains ownership
  endpoints, but publiq marks them as internal. Use "Beheer aanvragen" in the web interface.

## Sources

Read on 2 December 2026:

- [Entry API: creating an event](https://docs.publiq.be/docs/uitdatabank/entry-api/events/create)
- [Entry API: updating an event (permissions)](https://docs.publiq.be/docs/uitdatabank/entry-api/events/update)
- [Entry API: authentication](https://docs.publiq.be/docs/uitdatabank/entry-api/authentication)
- [Entry API: contributors](https://docs.publiq.be/docs/uitdatabank/entry-api/shared/contributors)
- [Entry API: finding and reusing organizers](https://docs.publiq.be/docs/uitdatabank/entry-api/organizers/finding-and-reusing-organizers)
- [publiq helpdesk: Hoe kan ik mijn organisatie beheren?](https://helpdesk.publiq.be/hc/nl/articles/26125476448018-Hoe-kan-ik-mijn-organisatie-beheren)

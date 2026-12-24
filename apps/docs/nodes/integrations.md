# Email, databases and work apps

Thirteen nodes for services that need nothing more than a key: send an email or a WhatsApp message, run SQL, and work with GitLab, PostHog, Calendly, Cal.com, ClickUp, Pipedrive and Clerk. Install them from the [Marketplace](./marketplace.md), then set each node's variables once in **Variables**.

| Node              | What it does                                                  | Variables                                            |
| ----------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| Postmark          | Send an email, written here or from a template                | `POSTMARK_SERVER_TOKEN`                              |
| Mailgun           | Send an email, written here or from a template                | `MAILGUN_API_KEY`                                    |
| Brevo             | Send an email, written here or from a template                | `BREVO_API_KEY`                                      |
| WhatsApp Business | Send text or an approved template from your business number   | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`  |
| Neon              | Run a SQL statement on Postgres                               | `NEON_DATABASE_URL`                                  |
| Turso             | Run a SQL statement on libSQL (SQLite)                        | `TURSO_AUTH_TOKEN`, `TURSO_DATABASE_URL`             |
| GitLab            | Open an issue, comment, list merge requests, start a pipeline | `GITLAB_TOKEN`, and `GITLAB_URL` for your own GitLab |
| PostHog           | Record an event; set what is known about a person             | `POSTHOG_API_KEY`                                    |
| Calendly          | List event types and bookings; cancel a booking               | `CALENDLY_API_TOKEN`                                 |
| Cal.com           | List event types and bookings; cancel a booking               | `CALCOM_API_KEY`                                     |
| ClickUp           | Create, change or read a task                                 | `CLICKUP_API_TOKEN`                                  |
| Pipedrive         | Add or change a person or a deal                              | `PIPEDRIVE_API_TOKEN`                                |
| Clerk             | Read, create, change or ban a user                            | `CLERK_SECRET_KEY`                                   |

An address a key is sent to is a variable, never a setting, so it cannot come from a run's data: `TURSO_DATABASE_URL` must end in `.turso.io`, `NEON_DATABASE_URL` in `.neon.tech`, and `GITLAB_URL` must be an `https://` address.

## Email

Postmark, Mailgun and Brevo show the same settings on the canvas. Replacing one with another means filling them in again: each service names its fields its own way.

- **From**, **To**, **Subject**, an **HTML body** or a **Text body**, and **Cc**, **Bcc** and **Reply to** under Options.
- **To**, **Cc** and **Bcc** take one address, several with commas between them, or a list (<code v-pre>{{load_team.emails}}</code>). A send reaches 50 addresses at most. A name goes before the address in angle brackets: `"Lovelace, Ada" <ada@example.com>`.
- **Send With Template** sends a template kept at the service, with **Template values** as an object.

| Node     | The template is named by | Returns                          |
| -------- | ------------------------ | -------------------------------- |
| Postmark | its id or its alias      | `messageId`, `to`, `submittedAt` |
| Mailgun  | its name                 | `id`, `message`                  |
| Brevo    | its id, a number         | `messageId`                      |

Mailgun also needs the **Domain** you send from and its **Region** (US or EU).

## WhatsApp Business

**Send Text** works only inside the 24 hours after the person last wrote to your number; outside it, WhatsApp takes only **Send Template**, with a template Meta has approved. **Body values** fills the template's placeholders in order. A template with a header or buttons takes **Components**, the full list as Meta writes it.

The answer (`messageId`, `waId`) means WhatsApp accepted the message, not that it was delivered.

## Neon and Turso

Both run one SQL statement and return the same outputs:

| Output         | What it is                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rows`         | The rows returned, each an object keyed by column name.                                                                                            |
| `count`        | How many rows came back.                                                                                                                           |
| `rowsAffected` | How many rows an insert, update or delete changed. Neon also counts the rows a select returned; on Turso a select reports nothing meaningful here. |
| `columns`      | The columns' names, in order.                                                                                                                      |
| `lastInsertId` | Turso only: the row id of the last insert, as text.                                                                                                |

**Put values in Parameters, never in the SQL.** Write a placeholder where a value goes:

```sql
select id, email from users where id = $1 and plan = $2
```

Neon uses `$1`, `$2`; Turso uses `?` (a list) or `:name` (an object). An expression written inside the SQL is pasted in as it comes, so whoever sent the value can rewrite the statement.

**Give Parameters a whole value from a step** when any of it comes from a run. A step builds the list:

```ts
export default async function to_params({ event }) {
  return { params: [String(event.payload.userId), 'pro'] }
}
```

Then **Parameters** is <code v-pre>{{to_params.params}}</code>. Do not write an expression inside the list's own text, as in <code v-pre>["{{event.payload.userId}}", "pro"]</code>: the value is pasted into that text before it is read, so a caller who sends `5", "enterprise` adds a value of their own, and with Turso's `:name` form replaces one you fixed. A list typed with no expression in it is fine.

On Neon a list inside Parameters is sent as a Postgres array, for `where id = any($1)`, and an object as JSON; to store a list in a `json` column, pass it as JSON text.

What comes back:

- **Neon** returns whole numbers, decimals stored as `real` or `double precision`, `true`/`false`, and `json`/`jsonb` as their own types. Everything else (`numeric`, dates, arrays) is the text Postgres writes.
- **Turso** returns numbers, text and `null`; a blob comes back as base64 text.
- A whole number too large for JavaScript to hold exactly comes back as text, on both.
- A step's output is limited to about 1 MiB. A larger result fails the step: use `LIMIT`, or name the columns you need.

## GitLab

**Project** is the project's id or its path (`my-group/my-project`). Every action returns the same outputs, empty when it has none: `id`, `iid`, `title`, `state`, `url`, `ref`, `sha`, `mergeRequests`, `count`, `nextPage`, `data`.

- **Create Issue** returns the issue's `id`, `iid` (its number in the project) and `url`.
- **Comment On Issue** takes the issue's `iid`.
- **List Merge Requests** returns up to 100 a page as `[{ id, iid, title, state, url, sourceBranch, targetBranch, author, draft, labels, createdAt, updatedAt }]`. `nextPage` is the next page to ask for, or `null` on the last.
- **Start Pipeline** takes a branch or tag and **Variables** as an object; `state` is the pipeline's status.

For your own GitLab, set `GITLAB_URL` to its address. Empty uses gitlab.com.

## PostHog

**Capture Event** records what a person did, with **Properties** as an object. **Identify** sets **Person properties** on a person. **Person** is the id your product knows them by. Pick the **Region** your project lives in.

PostHog does not refuse a wrong project token: the step succeeds and the event goes nowhere. If events do not show up, check the token and the region first.

## Calendly and Cal.com

Both list the kinds of meeting you offer (**List Event Types**), list what is booked (**List Bookings**), and cancel a booking (**Cancel Booking**).

- A booking's id for **Cancel Booking** is `uuid` on Calendly and `uid` on Cal.com, both from List Bookings.
- A list returns up to 100 at a time. The next page takes `nextPageToken` (Calendly) or `nextCursor` (Cal.com) from the step before.
- Calendly looks up whose account the token is for before each list, so a list is two requests.
- The **Reason** of a cancellation is shown to the person who booked.

## ClickUp, Pipedrive and Clerk

- **ClickUp**: **Create Task** needs the list's id (the number in the list's address) and a name. **Update Task** changes only what is filled in; **Assignees** are added and **Remove assignees** taken off. **Priority** is 1 (most urgent) to 4. **Due date** is a date (`2026-01-31`) or a date and time (`2026-01-31T15:00:00Z`).
- **Pipedrive**: **Create Person** needs a name, **Create Deal** a title. An update takes the record's id and changes only what is filled in. An **Email** or **Phone** on an update is sent as the person's whole list, so others they had may be removed. Links to a person, organization, pipeline, stage and owner are their ids.
- **Clerk**: returns `id`, `email`, `emailAddresses`, `firstName`, `lastName`, `username`, `externalId`, `banned`, `locked`, `publicMetadata` and `createdAt`. A user's private metadata and sign-in details are left at Clerk: a step's output is kept with the run.

## What to trust

- **A retry sends again.** These nodes retry a failed step twice by default. A send that reached the service but whose answer was lost is sent a second time: a second email, a second pipeline, a second row. Set the node's **Retries** to 0 where a repeat would hurt, or make the statement safe to repeat (`insert … on conflict do nothing`).
- **A setting that takes JSON gets a whole value from a step** whenever part of it comes from a run: SQL **Parameters**, **Template values**, GitLab **Variables**, PostHog **Properties**, WhatsApp **Body values** and **Components**. An expression inside the JSON's own text is pasted in before the text is read, so a caller can add entries. See [Neon and Turso](#neon-and-turso).
- **An address from a run is the caller's choice.** A **To** taken from a request body lets whoever sends the request mail anyone from your account. Check it in a step first, or take it from your own data. The nodes hold a send to 50 addresses, which caps a mistake and no more.
- **Text from a run in an HTML body is the caller's markup.** They can put a link of their own in mail sent from your domain. Escape it in a step, or use a template at the service.
- **Type the ids that pick whose data is touched** (a Clerk user to ban, a deal to change, a booking to cancel), or check them in a step: an id taken from a caller is the caller's choice.
- **Type what a pipeline runs on.** A caller who chooses GitLab's **Branch or tag** can run a protected branch's pipeline, with its deploy jobs; one who chooses **Variables** can change how any job behaves.
- **Clerk's Public metadata and External id decide who a user is to your app.** Apps often read a role from public metadata, and an external id ties the user to a record of yours. Set both from your own data, never from the request that asks for the account.
- **Passwords stay at Clerk.** The node sets none: a password passed through a workflow would be kept with the run that carried it. Let the user set theirs through Clerk's own sign-up or reset, and create the user with **No password needed** if your app asks for one.
- **A key shorter than 8 characters is refused.** A key is taken out of everything a step stores; one that short could not be told from ordinary text.

## What these nodes do not do

- They do not receive events from these services (an email opened, a booking made). Use a [Trigger](../building-workflows/triggering.md) with a webhook for that.
- Neon and Turso run one statement a step, with no transaction across steps.
- Turso is the hosted service only; a libSQL server of your own is not reached.
- Clerk does not change a user's metadata after creation, and never sets a password.
- Gmail, Outlook, Google Drive and Zoom are not here: they need a sign-in that renews itself.

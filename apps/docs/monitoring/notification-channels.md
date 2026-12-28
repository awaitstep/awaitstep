---
title: Notification channels
---

# Notification channels

Send your organization's alerts to Slack, Discord, Telegram, email or a webhook. Owners and admins set them up in **Settings → Notifications**. These alerts come on top of the [Inbox and emails](./alerts.md) people already get.

## Add a channel

1. Open your organization's **Settings → Notifications** and click **Add channel**.
2. Choose the kind and fill in its details.
3. Click **Send test** to check it.
4. Click **Add channel**.

On your first channel, **Send failures here** is ticked: failed workflow runs and failed function calls go there. Untick it to choose later.

| Kind     | What it needs                                                                                                                             |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Slack    | The address of an [incoming webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/)                          |
| Discord  | A channel's webhook address, from **Edit channel → Integrations**                                                                         |
| Telegram | A bot token from [BotFather](https://core.telegram.org/bots#6-botfather) and a chat ID. Add the bot to the chat first                     |
| Email    | Addresses. They don't need an AwaitStep account. The server needs an [email service](../installation/environment-variables.md#email)      |
| Webhook  | An `https` address that takes a POST, and headers if it needs them. **ntfy** and **Gotify** fill in the headers those two services expect |

Webhook addresses, bot tokens and header values are saved encrypted. You can replace them, not view them. If you change a webhook's address, type its header values again.

An organization can have 50 channels. A channel keeps getting alerts after the person who added it leaves.

## Choose what gets sent

Under **What gets sent**, each alert has its own channels:

- A workflow run fails
- A function call fails
- An access key is about to expire (7 days and 1 day before)
- A Cloudflare token is about to expire (7 days and 1 day before)
- A Cloudflare connection stops working

The **Audit log** tab sends what your organization's audit log records:

| Alert                                                     | Also covers                                                                             |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| A project, workspace or workflow is deleted or taken down | Moved projects, deleted versions, blocked attempts, people who delete their own account |
| An access key, connection or variable changes             | Agent apps, notification channels and alerts, test databases                            |
| Someone’s access or an organization setting changes       | Invites, members, access requests, shared and moved workflows                           |
| A workflow or function is deployed                        | Cancelled deploys, deploy settings, reverts, installed, updated and removed nodes       |
| Someone signs in or changes how they sign in              | Signed-out sessions, data downloads, failed Cloudflare token checks                     |
| A deletion lock is turned on or off                       |                                                                                         |

One action sends one message per alert, however many things it changes. Messages leave out email and IP addresses. The audit log has both. A failed deploy isn't in the audit log, so it sends nothing.

An alert goes to every channel in **Send to**. If none of them takes the message, it goes to the channels in **If that fails**, then **If both fail**.

People in a channel see alerts from every workspace.

If your instance has [default channels](#default-channels), an alert you haven't set up goes there and shows **Instance default**. Click **Set your own** to pick your own channels or **Send nothing**. Click **Use default** to go back to it.

## Repeats and limits

- A workflow or function that keeps failing sends one alert for each calendar hour (UTC).
- A message that fails for a temporary reason is tried once more.
- An alert that can't be delivered within 30 minutes is dropped.
- A channel gets at most 60 messages an hour about failures, keys and connections. Each of the six **Audit log** alerts has its own limit of 60. The rest are held back and don't go to a backup. **Last messages** shows them.
- An organization sends at most 500 alert emails an hour, counting one for each address. The rest are held back too, but those alerts go to the backup if there is one.
- In rare cases a message arrives twice. A webhook can tell by its `id`.

A channel you switch off keeps its place in your alerts and gets nothing until you switch it on. Deleting a channel takes it out of every alert; the dialog shows where each one still goes. An alert left without a channel goes back to the instance default, if there is one.

## Webhook messages

AwaitStep sends a `POST` with a JSON body. Answer with any `2xx` status within 10 seconds. Redirects are not followed.

```json
{
  "version": 1,
  "id": "msg_V1StGXR8_Z5jdHi6B-myT",
  "event": "run.failed",
  "sentAt": "2026-12-26T09:30:00.000Z",
  "title": "Order sync failed at step “Charge card”",
  "message": "Where: Shop · Live\nError: 402 Payment Required",
  "url": "https://awaitstep.example.com/acme/shop/live/workflows/…",
  "organization": "Acme",
  "project": "Shop",
  "workspace": "Live",
  "workflow": "Order sync",
  "step": "Charge card",
  "error": "402 Payment Required",
  "runId": "…"
}
```

`event` is `run.failed`, `call.failed`, `api_key.expiring`, `connection.token_expiring`, `connection.token_invalid`, one of the audit log events below, or `test`. A field that doesn't apply is left out. `call.failed` has `function` instead of `workflow`. The key event has `apiKey`, the connection events have `account`, and the two expiry events have `expiresAt`. New fields may be added; `version` changes when an existing one does.

An audit log event is `audit.danger`, `audit.key`, `audit.access`, `audit.deploy`, `audit.auth` or `audit.lock`. It has four more fields: `actor`, `actorType` (`user` or `key`), `changes` with up to 11 entries, and `changeCount` with how many there were.

```json
{
  "event": "audit.key",
  "title": "Ama added the variable STRIPE_KEY",
  "actor": "Ama",
  "actorType": "user",
  "changes": [
    {
      "event": "variable.create",
      "action": "added the variable",
      "target": "STRIPE_KEY",
      "detail": "Secret"
    }
  ],
  "changeCount": 1
}
```

### Check the signature

Each webhook has a signing secret, shown once when you add the channel. **New secret** replaces it at once.

| Header                  | Value                                          |
| ----------------------- | ---------------------------------------------- |
| `x-awaitstep-signature` | HMAC-SHA256, in hex                            |
| `x-awaitstep-timestamp` | When it was sent, in milliseconds              |
| `x-awaitstep-key`       | The channel's ID                               |
| `x-awaitstep-id`        | The message's ID, the same as `id` in the body |

The signed text is `v1:<timestamp>:<channel ID>:notification:<body>`. Use the body exactly as it arrived, before parsing it.

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'

export function isFromAwaitStep(headers: Headers, body: string, secret: string): boolean {
  const time = headers.get('x-awaitstep-timestamp') ?? ''
  const channel = headers.get('x-awaitstep-key') ?? ''
  const signature = headers.get('x-awaitstep-signature') ?? ''
  // Refuse anything older than five minutes, so an old message can't be sent again.
  if (!(Math.abs(Date.now() - Number(time)) < 5 * 60_000)) return false
  const expected = createHmac('sha256', secret)
    .update(`v1:${time}:${channel}:notification:${body}`)
    .digest('hex')
  const given = Buffer.from(signature)
  const right = Buffer.from(expected)
  return given.length === right.length && timingSafeEqual(given, right)
}
```

A test you send before the channel is added has no signature, because it has no secret yet.

## Self-hosting

### Default channels

Instance owners can add channels for every organization in **Instance settings → Notifications**. An alert goes there when its organization hasn't set it up.

- These messages name the organization.
- Organization admins see that a default is used, not which channel it is.
- An organization that picks its own channels, or **Send nothing**, stops using the default for that alert.
- **An instance owner or an instance setting changes** is sent only here. Its webhook event is `instance.changed`, with the same fields as an audit log event.
- The hourly message limits above count separately for each organization. For alerts from organizations, all default channels together send at most 500 emails an hour, and at most 250 for one organization. Alerts about the instance itself have their own limit of 500.

### Settings

- Channels need [`TOKEN_ENCRYPTION_KEY`](../installation/environment-variables.md#required).
- A webhook can't reach your private network unless you allow the host with [`NOTIFICATION_PRIVATE_HOSTS`](../installation/environment-variables.md#notifications). Plain `http` works only for those hosts.
- On Cloudflare Workers, private hosts can't be used.
- With **Record audit events** off, audit log alerts send nothing. **An instance owner or an instance setting changes** is still sent.

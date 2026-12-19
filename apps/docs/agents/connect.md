---
title: Connect an agent app
---

# Connect an agent app

Claude Code, Cursor and other agent apps can connect to AwaitStep over [MCP](https://modelcontextprotocol.io). You sign in once in the browser and choose what the app may reach. No API key is copied anywhere.

## Add the server

The MCP endpoint is your AwaitStep address followed by `/api/mcp`.

```sh
# Claude Code
claude mcp add --transport http awaitstep https://awaitstep.example.com/api/mcp
```

In Cursor and other apps, add an HTTP (streamable) MCP server with the same URL.

The first time the app connects, it opens your browser:

1. Sign in to AwaitStep, if you aren't already.
2. On the page titled **… wants access to AwaitStep**, pick the organization, then where the app may work: one workspace, a project, or the whole organization.
3. Pick what it may do: **Read only**, **Deploy & run**, **Full access** or **Custom**.
4. Click **Allow**. The browser hands control back to the app.

Approving the same app again in an organization replaces what it had from you there.

## What the app can do

The app acts as you, never above your role where it works:

| Your role there    | What you can let the app do             |
| ------------------ | --------------------------------------- |
| Admin              | Everything at that level                |
| Editor (or member) | Workflow work, never settings or people |
| Viewer             | Read workflows, runs and the Library    |

Every request is checked against your role at the time. If your role goes down, so does what the app can do. If you leave the organization, or the access is revoked, the app stops working, and it can't refresh its way back in.

The app also sees your name and email address.

The first tools are read-only:

| Tool             | What it does                                                 |
| ---------------- | ------------------------------------------------------------ |
| `whoami`         | Where the connection works, its permissions and when it ends |
| `list_workflows` | The workflows and functions it can read                      |
| `get_workflow`   | One workflow, by its id                                      |

## How long access lasts

Access lasts 30 days, then the app asks you to approve it again. Signing in again with an app whose access ended, or was revoked, opens the browser the same way.

Admins see each app's access in **API keys** where it works and can revoke it there. If you're an editor or a viewer, ask an admin to revoke it sooner, or approve the app again to replace it.

## Self-hosting

Agent apps need the instance at one fixed HTTPS address, set as `BETTER_AUTH_URL` (see [Environment Variables](../installation/environment-variables.md)). `http://localhost` also works for a local install.

When the address doesn't qualify, the server logs `Agent apps can't sign in:` with the reason at startup, and everything else keeps working.

To turn agent apps off, untick **Agent apps** under [Instance Settings](../installation/instance-settings.md#features). Apps already connected stop working until it is ticked again.

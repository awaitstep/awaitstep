---
title: Instance settings
---

# Instance settings

Instance settings are the rules for everyone on a self-hosted instance: who can sign up, who can create organizations, which features are on, what the deployed Workers record, and who owns the instance. Only instance owners see them, under the account menu → **Instance settings**.

## Who owns the instance

- Addresses in `INSTANCE_OWNER_EMAIL` (comma-separated) become owners when they sign in with that address verified. Set it before the first sign-in on any install a stranger could reach.
- While it's set and no account owns the instance, the dashboard says the instance has no owner (without the address), and the API logs a warning when someone signs in (once per run). Check the address, then sign in with it again.
- Without it, the first account to sign in becomes the owner. That holds until the first-run setup below is done; after that, a lost owner can only be restored through `INSTANCE_OWNER_EMAIL`.
- Owners can add more owners on the **Owners** tab.

## First sign-in: Set up this instance

The owner's first sign-in ends with **Set up this instance**, before the dashboard. It asks the three access questions from the General tab: **New sign-ups**, **Allowed email domains** and **Who can create organizations**. Click **Continue** to save your answers, or **Use the defaults** to keep sign-ups open to anyone. It shows once; change the answers later on the General tab.

![Instance settings, New sign-ups set to Invited people only](/images/installation/instance-settings-sign-up.png)

## General

| Setting                      | Options                                        | Notes                                                                                                                                                                                 |
| ---------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New sign-ups                 | **Anyone** (default), **Invited people only**  | Invited people can always create an account.                                                                                                                                          |
| Allowed email domains        | A list of domains, up to 50                    | Empty allows any address. Owners can always sign in. Where a list or invite-only applies, an unverified address gets no account.                                                      |
| Who can create organizations | **Anyone** (default), **Instance owners only** | Everyone else joins an organization by invite.                                                                                                                                        |
| Require a second step        | On or off                                      | Everyone adds a [passkey or authenticator app](../concepts/teams.md#passkeys-and-authenticator-apps). It confirms sensitive changes, not sign-in. Add your own before you turn it on. |
| Sign-in methods              | Read-only: GitHub, Google, Email link          | Set by environment variables. See [Environment variables](./environment-variables#sign-in).                                                                                           |

## Features

| Setting               | What it does                                                                                                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API playground        | The API playground page and its links.                                                                                                                                              |
| Agent apps            | Claude Code, Cursor and other agent apps signing in over MCP. Off cuts off connected ones. See [Connect an agent app](../agents/connect.md).                                        |
| Cloudflare API tokens | Lets people connect Cloudflare with a pasted API token. Turned off, they use **Setup with Cloudflare.com**. It stays on when the instance has no Cloudflare OAuth app.              |
| Docs link             | The Docs link in the side menu and the account menu.                                                                                                                                |
| Landing page          | The landing page at the app's root. Off, visitors go straight to sign-in.                                                                                                           |
| Record audit events   | Sign-ins and changes in every organization. Off keeps past entries.                                                                                                                 |
| Registry URL          | Where the Marketplace gets nodes. Empty, or **Use configured**, goes back to `REGISTRY_URL` or the public registry. Only `https` addresses on public hosts.                         |
| Node limit            | The most nodes a workflow or function may have, from 50 to 300. Empty uses `WORKFLOW_NODE_LIMIT`, or 100. A workflow already over a lower limit still saves while it adds no nodes. |

## Platform settings

What the Workers AwaitStep deploys record, unless a workflow's own deploy settings say otherwise. Cloudflare charges for the logs and traces it keeps, so the default keeps neither.

| Setting           | Default | What it does                                                            |
| ----------------- | ------- | ----------------------------------------------------------------------- |
| Logs              | On      | Console output and uncaught errors.                                     |
| Keep logs         | Off     | Keep them in the Cloudflare dashboard, where Cloudflare bills for them. |
| Invocation events | On      | One event per request.                                                  |
| Traces            | On      | What each invocation did, span by span.                                 |
| Keep traces       | Off     | Keep them in the Cloudflare dashboard, where Cloudflare bills for them. |

A change applies on each workflow's next deploy; Workers already live are left alone. A workflow that sets its own logging on its Deploy page keeps it, whatever this page says. Saving the values in the table above goes back to the built-in default, which a later release may change.

This is a default, not a rule: anyone who can deploy a workflow can choose its own logging. A change here also reaches workflows deployed to a member's own Cloudflare account, where Cloudflare bills that account for what is kept.

These are the Workers deployed for your workflows. AwaitStep's own Workers, this dashboard and its API, have their own logging, set with GitHub Variables when you deploy them. See [Cloudflare Workers](./cloudflare-workers#logs-and-what-they-cost).

## Owners

The **Owners** tab lists the instance owners. **Add an owner** by email:

- An existing account becomes an owner at once.
- Anyone else gets an invite, valid for 7 days, and becomes an owner when they first sign in. The invite is emailed when the instance can send email; otherwise you're told it wasn't sent, so pass the address on yourself.

Owners can remove themselves. The last owner can't be removed and can't delete their account. Addresses in `INSTANCE_OWNER_EMAIL` count as owners while they're set.

## Good to know

- Changes reach every AwaitStep process within 30 seconds.
- When **Require a second step** is on, changing instance settings asks for it too.
- Instance settings are for signed-in owners only: [access keys](../api/keys.md#what-a-key-cannot-reach) can't reach them.
- Instance changes are recorded in every organization's [audit log](../concepts/teams.md#the-audit-log). Each organization's audit log keeps entries for 90 days, and masks visitor addresses (see [Visitor addresses](./visitor-addresses)).

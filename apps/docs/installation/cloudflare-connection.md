---
title: Cloudflare Connection
---

# Cloudflare Connection

AwaitStep deploys workflows to your Cloudflare account. You connect the account once, with a scoped API token, or with **Setup with Cloudflare.com** when your instance has it.

## Permissions

The token needs these permissions. The **Add account** form lists the same ones, with **Write** where the dashboard shows **Edit**:

| Scope   | Resource           | Permission |
| ------- | ------------------ | ---------- |
| Account | Account Settings   | Read       |
| Account | Workers Scripts    | Admin      |
| Account | Workers KV Storage | Read       |
| Account | Workers KV Storage | Edit       |
| Zone    | Workers Routes     | Edit       |

Cloudflare's dashboard calls write access **Edit**; its API calls it **Write**. Workers Scripts needs **Admin**: AwaitStep creates the Worker on the first deploy, and **Editor** can only deploy a Worker that already exists.

## Create a Custom API token

1. Open the [Cloudflare API Tokens page](https://dash.cloudflare.com/profile/api-tokens).
2. Click **Create Token**.
3. Click **Get started** next to **Create Custom Token** (do not use a template).
4. Give the token a descriptive name, e.g. `AwaitStep Deploy`.
5. Under **Permissions**, add the five permissions from the table above.
6. Under **Account Resources**, select the one account you want AwaitStep to deploy to, not **All accounts**. Under **Zone Resources**, choose the specific zones your Workers use, not all zones.
7. Click **Continue to summary**, then **Create Token**.
8. Copy the token. It is shown only once.

:::danger
Do not use your Global API Key. It grants unrestricted access to your entire Cloudflare account. Always use a scoped Custom token.
:::

## Connect in AwaitStep

1. Open **Connections** in the organization sidebar and click **Add account**.
2. Choose **Cloudflare.com**.
3. Enter a **Name**, your **Account ID** (a 32-character ID from the Cloudflare dashboard) and the **API token**. The token is encrypted when saved.
4. Choose which projects may deploy with it: all of them, or the ones you pick.
5. Click **Check token and connect**.

![The Add account dialog for Cloudflare: the token permissions, then Name, Account ID and API token](/images/add-connection.png)

### Setup with Cloudflare.com

When your instance has `CLOUDFLARE_OAUTH_CLIENT_ID` and `CLOUDFLARE_OAUTH_CLIENT_SECRET` set, the form also has a **Setup with Cloudflare.com** button. It signs you in to Cloudflare and connects the account without a token. See [Environment Variables](./environment-variables#cloudflare-sign-in) for the settings.

An instance owner can turn pasted tokens off under Instance settings → **Features** → **Cloudflare API tokens**. The form then shows only **Setup with Cloudflare.com**. See [Instance Settings](./instance-settings#features).

## Token rotation

When you need to rotate the token (e.g. for security hygiene or after a suspected leak):

1. Create a new token in the Cloudflare dashboard with the same permissions.
2. In AwaitStep, open **Connections**, choose **Replace token** on the account, and paste the new token.
3. Delete the old token from the Cloudflare dashboard.

Existing deployed workflows are not affected by token rotation. They run as Cloudflare Workers and do not depend on the AwaitStep token at runtime.

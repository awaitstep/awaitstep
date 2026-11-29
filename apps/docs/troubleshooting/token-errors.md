---
title: Token Errors
---

# Token Errors

## `Cloudflare doesn’t accept this token, or it has expired`

A deploy reports the same problem as `API token is invalid or expired`.

**Cause:** Cloudflare refused the token when AwaitStep checked it. It is mistyped, was revoked, was never valid, or it expired.

**Fix:**

1. Go to [dash.cloudflare.com/profile/api-tokens](https://dash.cloudflare.com/profile/api-tokens).
2. Confirm the token exists, is active and has no past expiry date.
3. If unsure, create a new token (see below) and replace the token in **Connections** with **Replace token**.

---

## `Couldn’t reach Cloudflare to check the token`

**Cause:** AwaitStep could not get an answer from the Cloudflare API: a network error, a timeout, or Cloudflare returned an error.

**Fix:** Check that the container can reach `api.cloudflare.com` over HTTPS, then try again in a minute. See [Prerequisites](../getting-started/prerequisites#network-access).

---

## A deploy fails with a Cloudflare permission error

**Cause:** The connection check confirms the token is active and reaches the account. It does not test each permission. A token that is missing one connects, then fails when a deploy or a KV action needs it. The deploy log shows the error wrangler reports.

**Fix:** Create a new token with all required permissions (listed below), or edit the existing token in Cloudflare to add the missing ones. The token stays the same, so no change is needed in AwaitStep.

---

## Required Cloudflare API Token Permissions

When creating an API token for AwaitStep, you must grant all of the following permissions:

| Scope   | Permission         | Level | Description                                     |
| ------- | ------------------ | ----- | ----------------------------------------------- |
| Account | Account Settings   | Read  | Verify the account ID and account membership    |
| Account | Workers Scripts    | Admin | Create, deploy and update Worker scripts        |
| Account | Workers KV Storage | Read  | List KV namespaces and keys                     |
| Account | Workers KV Storage | Edit  | Write KV keys                                   |
| Zone    | Workers Routes     | Edit  | Attach a Worker's custom routes when it deploys |

Workers Scripts needs **Admin**. **Editor** can only deploy a Worker that already exists, so the first deploy fails with it. The level names are the dashboard's: it shows write access as **Edit**.

### How to create the token

1. Go to [dash.cloudflare.com/profile/api-tokens](https://dash.cloudflare.com/profile/api-tokens).
2. Click **Create Token**.
3. Select **Create Custom Token**.
4. Add each of the permissions above.
5. Under **Account Resources**, select the one account you want to deploy to, not **All accounts**. Under **Zone Resources**, choose the specific zones your Workers use, not all zones.
6. Click **Continue to summary**, then **Create Token**.
7. Copy the token — it is shown only once.

:::warning
Token values are shown only once at creation. If you lose it, you must create a new one. Store it in a password manager before saving it in AwaitStep.
:::

---

## `This token can’t reach that account`

**Cause:** The token is valid, but it cannot see the Account ID you entered. The ID is wrong, or the token's **Account Resources** don't include that account.

**Fix:**

1. Copy the 32-character Account ID from the Cloudflare dashboard again.
2. Check the token's **Account Resources** in Cloudflare.
3. Open **Connections** in the organization sidebar and add the account again with **Add account**.

---

## AwaitStep API key errors

AwaitStep API keys (`ask_...`) are separate from Cloudflare API tokens. If you receive authentication errors when calling the AwaitStep REST API:

| Error                                       | Cause                                  | Fix                                                        |
| ------------------------------------------- | -------------------------------------- | ---------------------------------------------------------- |
| `401 Unauthorized`                          | Missing or invalid API key             | Check the `Authorization: Bearer ask_...` header           |
| `403 Forbidden`                             | API key lacks required scope           | Use a key with `write` or `deploy` scope as appropriate    |
| `401 Unauthorized` on session-only endpoint | Using API key for a session-only route | These endpoints require browser session auth, not API keys |

To manage API keys, open **API** in the organization sidebar (requires browser login; API keys cannot be managed via API key authentication).

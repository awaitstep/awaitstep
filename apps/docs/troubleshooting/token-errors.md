---
title: Token errors
---

# Token errors

## `Cloudflare doesn’t accept this token, or it has expired`

A deploy reports the same problem as `This API token is wrong or has expired.`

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

## Required Cloudflare API token permissions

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
7. Copy the token. It is shown only once.

:::warning
Token values are shown only once at creation. If you lose it, you must create a new one. Store it in a password manager before saving it in AwaitStep.
:::

---

## `This token can’t reach that account`

**Cause:** The token is valid, but it cannot see the Account ID you entered. The ID is wrong, or the token's **Account Resources** don't include that account.

**Fix:**

1. Copy the Account ID from the Cloudflare dashboard again.
2. Check the token's **Account Resources** in Cloudflare.
3. Open **Connections** in the organization sidebar and add the account again with **Add account**.

---

## AwaitStep access key errors

AwaitStep access keys (`ask_...`) are separate from Cloudflare API tokens. If you receive errors when calling the AwaitStep REST API, the status and the `error` text tell you which problem it is:

| Response                                                   | Cause                                                                                                                    | Fix                                                                                                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `401` `Invalid access key`                                 | The key is wrong or was revoked. Leaving or being removed from the organization revokes a person's keys                  | Check the `Authorization: Bearer ask_...` header, or create a new key                                                            |
| `401` `Access key expired`                                 | The key's expiry date has passed                                                                                         | [Regenerate it](../api/keys.md#regenerate-a-key) with a new expiry                                                               |
| `401` with a message about the key's creator or parent key | The person who made the key lost access to its project or workspace, or the key that made it was revoked or expired      | Regenerate it as a current member, or create a new key                                                                           |
| `403` `Access key lacks permission: workflows:deploy`      | The key's permissions do not include that `resource:action`. The message names the one it needs                          | [Edit the key](../api/keys.md#edit-a-key) to add it. If the key isn't yours, regenerate it first. See [REST API](../api/rest.md) |
| `403` `This endpoint is not available to access keys`      | The route belongs to the dashboard, and keys cannot reach it                                                             | Use the documented endpoint for the job instead                                                                                  |
| `403` `This endpoint requires session authentication`      | The route takes a signed-in session, not a key. Starting a run from the dashboard (`POST /workflows/:id/trigger`) is one | Call it from the browser, or use `POST /run/:workflowId` with a key                                                              |
| `401` on `POST /run/:workflowId` with a browser session    | That route takes an access key only                                                                                      | Send an `Authorization: Bearer ask_...` header                                                                                   |

A key can also be refused for its level, for example an organization key on a workflow: `An organization-level access key can’t access project resources`, or a project key on organization resources: `A project-scoped access key can’t manage organization resources`.

To manage access keys, open **Access keys** in the organization sidebar (this needs a browser login; a key cannot manage keys). See [Access keys](../api/keys.md).

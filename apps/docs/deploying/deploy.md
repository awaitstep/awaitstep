---
title: Deploy
---

# Deploy

The Deploy page sends a saved version of a workflow or function to one of your connected accounts. This page covers what you set there, what is checked first, and how to cancel or take a deploy down. For what happens inside a deploy, see [Deploy Pipeline](../concepts/deploy-pipeline.md).

## Open the Deploy page

Click **Deploy** in the header of the workflow's page. Before the page opens, AwaitStep checks the latest saved version. If it has errors, a message says how many ("Fix 2 issues before deploying") and names the first few. Fix them in the editor and try again. If nothing is saved yet, the message asks you to open the editor and save first.

Other places lead to the same page, set to a version or an account:

- **Deploy** on a version in the Versions card on the Overview.
- **Roll back** or **Redeploy** on a row in the Deployments tab.
- **Redeploy** on a Library update notice on the Overview.

See [Versions](./versions.md) for those.

You need the right to deploy in the workspace. Without it the **Deploy** button is not shown, and the page itself says you cannot deploy here.

The page title shows the version going out, for example `v3`. It reads `v3 · draft` when that is the latest save and is not live on any account, and `v2 · not the latest` when you came from an older version.

## Choose an account

The account card at the top left shows where this deploy goes: the account's name, its provider and the end of its account ID. A badge reads **Default** for the project's default account, or **This project** for an account that belongs to the project.

Click **Change** to pick another account. The menu lists the accounts this project can deploy to, with the state of each one's token. When the project's Connections page is on, the menu also has **Manage project connections**.

If the project has no account yet, the page says "No account connected yet" and **Deploy** stays off. Add an account first. See [Cloudflare Connection](../installation/cloudflare-connection.md).

Each account has its own settings and its own live version. Switching account loads that account's settings.

## Deploy to several accounts

One deploy goes to one account. To put a workflow on a second account, deploy again and pick the other account with **Change**. The two accounts then run their own versions, and you can take one down without touching the other.

The Overview shows **Live on 2 accounts** with each account's version. The Deployments tab has a card for each live account.

## Settings

The **Settings** card holds the deploy settings for the chosen account. Its caption says "All at their defaults" or how many groups changed. **Reset to defaults** appears once something has changed.

Each group is one row with a short summary and a badge, **Default** or **Changed**. Open a row to edit it. One group is open at a time.

| Group              | What is in it                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| Routing            | **Route patterns** and **Custom domains**. See [Custom Routes](../building-workflows/custom-routes.md). |
| Preview & access   | **workers.dev subdomain** and **Preview URLs**.                                                         |
| Compatibility      | **Compatibility date** and **Flags**.                                                                   |
| Performance        | **Smart Placement** and **CPU limit (ms)**.                                                             |
| Instance retention | **Successful runs** and **Failed runs**.                                                                |
| Observability      | **Logs and traces**, with what is kept, what is recorded per request, sampling, and **Logpush**.        |

Schedules are not a deploy setting. They live on the workflow's Trigger node, and every deploy writes them to the account. See [Schedules](./schedules.md).

A few settings are worth knowing:

- **Compatibility date** pins the Cloudflare runtime behaviour. Leave it empty to use the deploy date.
- **Flags** turn on runtime features, for example `nodejs_compat`.
- **workers.dev subdomain** and **Preview URLs** are off by default for a workflow, which has no public URL until you add a route, a custom domain or turn `workers.dev` on. A function keeps both on. The Run URL on the Overview works either way.
- **Instance retention** is how long Cloudflare keeps a run's state after it ends. AwaitStep defaults to 7 days for successful and failed runs, because stored state is billed past 1 GB. Cloudflare caps it at your plan's maximum: 3 days on Workers Free and 30 days on Workers Paid.
- **Logs and traces** are on by default, and not kept: Cloudflare charges for the logs and traces it keeps. **Keep logs** and **Keep traces** make them searchable in the Cloudflare dashboard, and **Invocation events** records one event per request. A workflow whose logging is the instance's default keeps following that default on every deploy, so setting it back (or **Reset to defaults**) hands it back. The default is set under **Instance settings → Platform settings**.

What you set here is kept for the account once a deploy succeeds, so the next deploy starts from it. A deploy through the API can change settings for that deploy alone: they are laid over the saved ones, which stay as they are unless the deploy asks to keep them (see [Deploy in the REST API](../api/rest.md#deployments)). A closed card under the settings, named after the generated config file, opens to show **What gets sent**: a read-only preview of that file for the settings as they are now, with a **Copy** button. A setting the workflow doesn't name is shown as the default it deploys with, logging included.

Bindings to Cloudflare resources such as KV and D1 are mapped per account, not here. See [Binding detection](../concepts/deploy-pipeline.md#binding-detection).

## What this deploy does

The card on the right shows:

- **Version**: `v4 replaces v3, deployed 2 days ago`, `Redeploys v4`, or "the first deploy to this account".
- **Runs at**: the address that runs it through the API.
- **Account**: the account's name.
- A list of the settings that differ from the live deployment, each with what it was. It reads "Same as what is live" when none differ, and "First deploy to this account" on a first deploy.

Click **Deploy v4** to start. For a function the button reads **Publish v4**. The note under it says the live version keeps serving until the new one is live. **Cancel** on this card goes back to the workflow without deploying.

If the version live on that account is locked, the button is off and the card says so. Unlock it from the **More actions** menu on the workflow's page. A locked version also cannot be deployed. See [Versions](./versions.md#lock-a-version).

## Checks before a deploy

A deploy is refused, with the reason, before anything is built. The checks are:

- **Graph and expressions.** The workflow must validate, and every expression must be valid and refer to a step that runs before it.
- **Required fields.** A custom or Marketplace node with a required field left empty stops the deploy. The message reads "Node name: Field is required".
- **Library.** The modules and custom nodes the workflow uses must be published, and what the workflow calls must be within reach. See [Library](../nodes/library.md#deploy-checks).
- **Environment variables.** Every variable the workflow reads must have a value. The message lists the missing names. See [Secrets & Environment Variables](../building-workflows/secrets.md).
- **Provider and nodes.** The account's provider must match the workflow's, and every node must be supported there.
- **Source.** Every file must compile, and no import may reach outside the project.

Each refusal and its fix is listed in [Deploy Failures](../troubleshooting/deploy-failures.md). Deploys are limited to 10 a minute per user.

## Progress

When you click **Deploy**, the card on the right turns into the progress card. It shows three phases:

1. **Compile.** Code is generated, bindings are checked, and dependencies are installed and bundled.
2. **Create the worker.** The build is uploaded to Cloudflare.
3. **Go live.** The new version starts serving and the deployment record is updated.

A phase that has not started reads "Not reached". The stages inside the phases are in [Deploy Pipeline](../concepts/deploy-pipeline.md#deploy-stages).

You can leave the page. The deploy keeps going, and the result shows in the Deployments tab.

When it finishes, the card reads "v4 is live" and shows the run URL with a copy button, a link to the worker in the Cloudflare dashboard, and **View deployments**. Any warnings from the deploy are listed there too.

If it fails, the card reads "Deploy failed" and "Stopped at" the phase. Before the upload, the card says "What went wrong", that nothing changed on Cloudflare and which version is still serving. After it, the heading is "What Cloudflare said". **Retry deploy** tries again and **Back to settings** returns to the form.

A first deploy that fails after the upload may have left its worker on the account. AwaitStep deletes it unless the workflow is live on that same account. If that fails, the error names the worker to delete in Cloudflare.

If the page loses its connection to the deploy, the card reads "Lost the connection". The deploy may still be running. Check the Deployments tab before you deploy again.

## Cancel a deploy

While the deploy is compiling, **Cancel deploy** stops it. Nothing has reached Cloudflare at that point, and the card says so. The card then reads "Deploy cancelled" with **Deploy again** and **Back to settings**.

Once the upload starts, the deploy cannot be cancelled. A deploy that is still running also shows **Cancel** on its row in the Deployments tab. The cancel call is in [Deploy Pipeline](../concepts/deploy-pipeline.md#cancelling-a-deploy).

## Take a deploy down

Taking a deploy down stops the worker on one account. The workflow, its versions and its history stay.

1. Open the workflow's page.
2. Open the **More actions** menu and choose **Take down**. The item only appears while the workflow is live.
3. If it is live on more than one account, choose which one.
4. Confirm.

The worker stops answering on that account, and its Cloudflare Workflow is deleted with it: runs still going, sleeping or waiting there end. Their history stays in AwaitStep. Other accounts are not touched. You can deploy it again at any time: the Deployments tab keeps the row as **Taken down** with a **Redeploy** button.

When an account is removed from a project, or restricted to other projects, workflows live on it keep running there, but you can no longer run them or pause, resume or terminate their runs from AwaitStep. **Take down** still works on that account.

If Cloudflare refuses the take down (a token that no longer works, an account that is closed), the dialog says so and offers **Remove here**, which project admins can use. Use it only when you cannot fix the account: the deploy is recorded as taken down, and the worker stays on Cloudflare for you to delete there. Until then the workflow, its workspace and its project cannot be deleted.

If the version live on that account is [locked](./versions.md#lock-a-version), **Take down** is off and the dialog offers **Unlock**. The same lock stops **Delete** while it is live on any account.

Taking down needs the same right as deploying. Over the API it is `POST /workflows/:workflowId/takedown` with a `connectionId`. See the [REST API](../api/rest.md).

---
title: Versions
---

# Versions

A workflow's version number counts its deploys. This page explains when a save makes a new version, how to read the Deployments tab, and how to roll back or redeploy.

## Save and deploy

Saving and deploying both move the version number, in this order:

- **Save** writes your changes into the latest version while that version has never gone out on any account. You can save many times and stay on `v3`.
- **Deploy** sends a version to an account. Once a version has been deployed, live now or taken down since, it is kept as it was.
- The next **Save** after that starts the next number, `v4`.

A deploy that failed or was cancelled does not count as going out. The version stays open for saves.

So `v3` always means what was deployed as `v3`. Two deploys of `v3` to two accounts are the same version.

## The Overview

The Overview of a workflow or function shows where it stands.

The top band has:

- **Live**: the version and the account, for example `Live · v3`. With more than one account it reads **Live on 2 accounts** and lists each account's version and when it went out. When nothing is live it reads **Not deployed** with the latest saved version.
- **Run time, 24h**: the typical run time and the slowest 5%, for runs that finished well.
- **Runs, 24h**: how many runs started in the last day, how many failed, and an hour-by-hour bar.
- **Run URL**: the address that starts a run through the API, with a copy button. It appears once something is live. See [Triggering](../building-workflows/triggering.md).

Below the band, a **Versions** card lists the versions, newest first. Each row has the version number, who saved it and when. A version that is live on any account has a **Deployed** badge, and a locked one has a **locked** badge. Click a number to open the editor at that version. A version that is not live has a **Deploy** button, which opens the Deploy page set to it. A **Recent runs** card sits beside it.

If a module or custom node the workflow uses has a newer published version than an account runs, the band says so and offers **Redeploy**. A deploy always bundles the latest published [Library](../nodes/library.md) version, so a redeploy picks it up.

## Lock a version

Open **More actions** on the workflow's page and choose **Lock**. It locks the newest live version, which then cannot be replaced on the account that runs it. A locked version also cannot be deployed. **Lock** is off while nothing is live. **Deploy** and **Roll back** show off with the reason, "This version is locked" or "The deployed version is locked". Choose **Unlock** to lift it.

While a locked version is live, the workflow cannot be taken down from that account or deleted. **Take down** and **Delete** say which version is locked on which account, with an **Unlock** button. That button also reaches a locked version on an account that is not the newest.

## The Deployments tab

The **Deployments** tab has two parts.

At the top, a card for each account where the workflow is live: the version, the account, who deployed it and when. An account the project no longer deploys to still shows here, marked "Not this project's any more". It keeps running, and you can take it down.

Below is **History**, newest first, one row for every deploy to any account. A row shows:

- the version, with a badge: **Live**, **Taken down**, **Failed**, **Deploying**, **Cancelling** or **Cancelled**
- the account
- who deployed it
- when

A version that has been deleted shows as a dash. Click a row to open its details: the account, the worker name, the version, when and by whom, the version ID and the deployment ID, each with a copy button. A failed row also shows why it failed.

A deploy that is still running refreshes on its own every few seconds, and shows **Cancel** until the upload starts.

## Roll back

To go back to an earlier version, find its row in **History** and click **Roll back**. The Deploy page opens set to that version and that account.

Click **Deploy** there. Because the version is older than the one live on the account, AwaitStep asks first: "Roll back to v2?". It explains that v2's code goes out with the variables as they are now, not as they were when v2 was deployed. Confirm to continue.

The same happens when you click **Deploy** on an older version in the Versions card.

A row has no **Roll back** when:

- it is the live one
- it failed, was cancelled or is still running
- its version was deleted
- its account is no longer one of the project's

A rollback is a new deploy, so it gets its own row in History. The rollback goes to the account of the row you chose, and other accounts keep what they run.

## Redeploy

A row marked **Taken down** has **Redeploy** instead of **Roll back**. It deploys that version to the same account again, since nothing is live there to replace.

**Redeploy** on a Library update notice deploys what the account already runs, with the latest published modules and nodes.

## Take down

Taking a workflow down from an account keeps its history. The account's rows stay in History marked **Taken down**. See [Take a deploy down](./deploy.md#take-a-deploy-down).

For the deploy itself, see [Deploy](./deploy.md). For what a deploy does inside, see [Deploy Pipeline](../concepts/deploy-pipeline.md).

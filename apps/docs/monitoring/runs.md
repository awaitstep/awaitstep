---
title: Runs
---

# Runs

Every run of a workflow is recorded with its status, the path it took and each step's output. This page covers where to find runs, how to read a run's page, and what you can do to a run. For the statuses and how runs move between them, see [Run lifecycle](../concepts/run-lifecycle.md).

## Find runs

### A workflow's Runs tab

Open a workflow and choose its **Runs** tab. The heading shows how many runs started in the last 24 hours and how many of them failed.

The tab has two lists:

- **All**: every run, newest first.
- **Failed**: runs that failed or were terminated.

Each row shows the **Result**, the **Run** ID, the **Version** it ran, how long it **Took** and when it **Started**. A run that is still going updates on its own. Click a row to open the run. **Load more** shows older runs.

A workflow that has never run shows "No runs yet". Each run appears there, however it was started.

The **Overview** shows the latest few runs too, with a link to the tab.

### The workspace's Runs page

The **Runs** page of a workspace lists the runs of all its workflows and functions. You can:

- search by workflow name or run ID
- filter by result: **All**, **Failed**, **Running** or **Succeeded**
- pick a period: **Last 24 hours**, **Last 7 days** or **Last 30 days**
- click **Export** to download the matching runs as a CSV file

Each row also shows the **Trigger**: Webhook, Schedule, HTTP or Manual.

## Start a run

Click **Run** on a deployed workflow, enter a payload and click **Run** in the dialog. The dashboard starts the run on the account you pick. Over HTTP, see [Triggers](../api/triggers.md). To try a workflow before you deploy it, see [Testing](../building-workflows/testing.md).

## The run page

Click a run to open its page.

### Head

The head shows the run's short ID, its status and the full instance ID with a copy button. The instance ID is what you send an event to.

The status is one of **Queued**, **Running**, **Waiting**, **Paused**, **Succeeded**, **Failed**, **Terminated** or **Stopped reporting**. See [Run statuses](../concepts/run-lifecycle.md#run-statuses).

### Facts

A band under the head shows:

- **Ran for**: the run's duration. While the run is going it reads **Running for** and counts up. For a run that stopped reporting it reads **Heard from for**. Under it, where the run is or where it stopped.
- **Started**: the time and the day.
- **Version**: the version the run used, with the account it ran on.
- **Triggered by**: **Dashboard**, **Access key**, **Schedule**, **Another workflow** or **Outside AwaitStep**. A run whose trigger was not recorded reads **Not recorded**.

When AwaitStep holds the run's payload, **See the payload** opens it. A run started with no payload says so.

Under the facts are two sections: **Steps** and **Run output**. Steps is open when the page opens. Click a section's heading to open or close it.

### Steps

**Steps** has two tabs, **Timeline** and **Canvas**. **Timeline** lists one row per step on a shared time axis. The heading counts the steps as Cloudflare bills them: for example "5 billable steps", then "2 inline" and "1 rollback" when there are any. Retries are not counted, so a step tried three times is one step. Steps still arriving add "so far".

Loop iterations are grouped into one row. Open it to see each one, from "Iteration 1".

A run with more than 10 steps adds a filter: **All steps** or **Failed**, with the number of failed steps. A failed run opens with **Failed** picked. While a long run is going, **Jump to current** goes to the step it is on.

While a run is going, its steps appear as it reports them. The page follows the run until it ends. An empty list reads "No steps yet" for a run that is still going, and "No steps were recorded" for one that ended.

### Step details

Click a step on the timeline to open it. One step is open at a time. A failed run opens on the step that failed. An opened step shows:

- the **Output**, as JSON. An output longer than 64 KB is cut, and a note says so. The output of an inline or block step is not recorded, and the page says so.
- the **Error** in place of the output, for a failed or timed-out step
- when it started and finished or, if it was tried more than once, each attempt with its time and any error: for example "Attempt 2 failed"

The line under a step's name says what kind of step it is, such as **Inline**, **Block** or **Loop**, and which iteration. It also names the state of a step that did not simply succeed or fail: **Waiting**, **Running**, **Paused**, **Timed out** or **Interrupted**. A step that ran more than once outside a loop reads "Ran 3 times".

A step that was running when its run ended shows **Interrupted**. A step that waits for an event and times out shows **Timed out**, and the run takes its `onTimeout` path.

Rollback steps, when a run has them, are listed as steps of their own. The count shows them apart, as "1 rollback", and does not bill them.

### Canvas

The **Canvas** tab draws the workflow's graph as this run took it, colored by each step's result. Steps the run did not reach stay plain. If the version the run used was deleted, the tab says there is no graph to show.

### Run output

**Run output** shows what the run returned, or says why there is nothing to show.

When a run ended and no step explains why, a **Why it stopped** card above the steps shows the error, with **Raw** and **Copy**.

## Control a run

A run that has not ended shows **Pause** and **Terminate** in its head. A paused run shows **Resume**.

- **Pause** holds the run where it is.
- **Resume** continues a paused run.
- **Terminate** asks first: "It stops where it is and can't be resumed."

They need the right to run the workflow. See [Run lifecycle](../concepts/run-lifecycle.md#pausing-resuming-and-terminating) for the API calls.

## Run again

A run that ended **Failed** or **Terminated** has a **Run again** button. It starts a new run with the same payload, on the account the first run used, and opens it. The new run has its own instance ID, so it does not collide with the first. A payload that was sent as plain text is sent again as plain text.

Runs that completed have no **Run again**. Start them with **Run**.

## Runs started outside AwaitStep

A workflow's own handler can start runs without AwaitStep, for example from a request to the worker's own URL. The deployed worker reports each run and its steps to AwaitStep as it goes, so these runs appear in the Runs tab like the others. They show **Outside AwaitStep** under **Triggered by**.

The worker can only report to a public address. Use `https`, or the reports travel unencrypted. See `RUN_REPORT_URL` in [Environment variables](../installation/environment-variables.md).

A run whose worker stops reporting shows **Stopped reporting**. See [Stuck runs](../troubleshooting/stuck-runs.md).

## Function calls

A call to a deployed function is recorded as a run too. Its page is different. It has no path or steps, and cannot be paused or terminated. It shows:

- **Request**: the body that was sent
- **Response**: the status code and the body, or the error when there was no answer
- how long the call took

**Call again** sends the same body again, whatever the answer was. It is shown for every call, not only failed ones.

## Instance retention

Cloudflare keeps a run's state for a time after it ends, set by **Instance retention** in the deploy settings. The default is 7 days. See [Deploy](../deploying/deploy.md#settings).

Cloudflare also limits how many steps and how much output a run records. See [Cloudflare limits](../concepts/cloudflare-limits.md).

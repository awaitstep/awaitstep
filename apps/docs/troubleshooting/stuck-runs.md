---
title: Stuck Runs
---

# Stuck Runs

The statuses used here are defined in [Run Lifecycle](../concepts/run-lifecycle.md#run-statuses).

## Run stays in `running` for a long time

**Cause:** A step is doing slow work (a network call, an external API), or it keeps retrying.

**Fix:**

1. Open the [run page](../monitoring/runs.md#the-run-page). It shows the step that is running and its tries.
2. If a step has been retrying for longer than you expect, check the external API it calls. See [Timeouts](./timeouts.md) for step timeouts and retry delays.
3. If the run is stuck for good, terminate it:

```bash
curl -X POST https://app.awaitstep.dev/api/workflows/<id>/runs/<runId>/terminate \
  -H "Authorization: Bearer ask_yourkey"
```

The key needs `workflows:run`. A run that has already ended answers `409` `The run has already ended`.

---

## Run stays in `waiting`

**Cause:** The run is at a **Sleep**, **Sleep Until** or **Wait for Event** node. A waiting run uses no CPU and resumes by itself when the timer ends or the event arrives. This is expected.

**Fix:** If the run is at a **Wait for Event** node and should not be waiting, check:

1. The event was sent to the right instance. Use the run's `instanceId`, not its `runId`. `GET /workflows/<id>/runs/<runId>` returns both.
2. The `type` you sent is exactly the **Event Type** set on the node.
3. The send call succeeded. An unknown instance answers `404`.

To send an event to a waiting run, call `POST /api/run/<workflowId>` with `action: "send-event"`. The key needs `workflows:run`:

```bash
curl -X POST https://app.awaitstep.dev/api/run/<workflowId> \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "send-event",
    "instanceId": "<instanceId>",
    "type": "your-event-type",
    "payload": { "approved": true }
  }'
```

`POST /workflows/<id>/trigger` does not do this. It starts a new run.

If no event arrives before the node's timeout, the run does not fail. It takes the node's **on-timeout** path. The run errors only if that path throws. See [Sleep, Sleep Until & Wait for Event](../building-workflows/sleeping.md).

---

## Run is `paused`

**Cause:** Someone pressed **Pause** on the run, or called the pause endpoint. Nothing else sets `paused`. A sleeping run or a run waiting for an event shows `waiting`, not `paused`.

**Fix:** Resume it with **Resume** on the [run page](../monitoring/runs.md#control-a-run), or:

```bash
curl -X POST https://app.awaitstep.dev/api/workflows/<id>/runs/<runId>/resume \
  -H "Authorization: Bearer ask_yourkey"
```

A terminated run cannot be resumed.

---

## Run shows `queued` and does not start

**Cause:** The run was created, but the engine has not started it.

**Fix:**

1. Refresh the run page.
2. If it stays `queued`, start a new run to see whether runs start at all.
3. If nothing was ever heard of the run for an hour, it becomes `lost`. See the next section.

---

## Run shows `lost` (Stopped reporting)

**Cause:** The run went quiet and AwaitStep could not find out what became of it. The dashboard shows **Stopped reporting**. A run becomes `lost` when its code can no longer find out how it is, when nothing has been heard of it for 7 days while it was still open, or when nothing was ever heard of it and it was started more than an hour ago.

In the last case the deployed workflow cannot reach AwaitStep, or it was deployed before deploys reported their runs.

**Fix:** Deploy the workflow again. A `lost` run is not final: it moves on if it reports again.

---

## A start call answers `409`

**Cause:** The `instanceId` in the body is already used by another run.

**Fix:** Leave `instanceId` out, or send an unused one. See [Triggering Runs via API](../api/triggers.md).

---

## A step shows no output

**Cause:** The run page loads a step's output separately from the run's status.

**Fix:** Open the step on the run page, or call `GET /workflows/<id>/runs/<runId>/steps/<stepId>`.

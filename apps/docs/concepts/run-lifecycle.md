# Run Lifecycle

A run is a single execution of a deployed **workflow**. Each run has its own run ID, instance ID, status, steps and output. All paths on this page are under `/api`. The full request and response shapes are in the [REST API](/api/rest) reference.

::: info Functions are recorded as runs too
A call to a deployed function (`kind: 'script'`) is recorded as a run, with an instance ID that starts with `call_`. It has no steps, and `pause`, `resume` and `terminate` do not apply to it. On AwaitStep Cloud, calls are counted rather than kept as runs. `POST /workflows/:id/trigger` on a function answers `400`: call it with `POST /run/:workflowId` instead. See [Workflow IR → Scripts vs Workflows](./workflow-ir#scripts-vs-workflows) for the discriminator.
:::

## Run statuses

| Status       | Description                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `queued`     | The run has been created but the engine has not started it yet.                                                                      |
| `running`    | Steps are executing.                                                                                                                 |
| `waiting`    | The run is at a sleep or is waiting for an event. It resumes by itself when the timer ends or the event arrives.                     |
| `paused`     | Someone paused the run with the **Pause** button (or the pause call). It stays paused until it is resumed.                           |
| `complete`   | The workflow ran to the end.                                                                                                         |
| `errored`    | A step threw and ran out of retries, or an unhandled error ended the run.                                                            |
| `terminated` | The run was stopped with **Terminate**.                                                                                              |
| `lost`       | The run went quiet and AwaitStep could not find out what became of it. The dashboard shows **Stopped reporting**. This is not final. |

A retry is a step status (`retrying`), not a run status.

The run's status comes from AwaitStep's own database. The deployed code carries a run tracker that reports each run's status and steps to AwaitStep as it goes. AwaitStep asks the platform only when you press Pause, Resume or Terminate. Reading a run never waits on Cloudflare.

A run becomes `lost` when its code can no longer find out how it is, when nothing has been heard of it for 7 days while it was still open, or when nothing was ever heard of it and it was started more than an hour ago. In that last case the deploy cannot reach AwaitStep, or was made before deploys reported their runs: deploy the workflow again. A `lost` run moves on if it reports again.

## Status transitions

```mermaid
stateDiagram-v2
    [*] --> queued : run started
    queued --> running : engine picks it up
    running --> waiting : sleep or wait for event
    waiting --> running : timer ends / event arrives
    running --> paused : Pause
    paused --> running : Resume
    running --> complete : last step finishes
    running --> errored : a step runs out of retries
    running --> terminated : Terminate
    waiting --> terminated : Terminate
    paused --> terminated : Terminate
    running --> lost : stops reporting
    lost --> running : reports again
```

## Starting a run

There are four ways to start a run.

**1. From the dashboard.** Click **Run** on the workflow. The dashboard calls `POST /workflows/:workflowId/trigger` with the account (`connectionId`) and the run's `params`. This endpoint takes a session only; an API key answers `403`. The params payload is capped at 100 KB.

**2. With an API key.** `POST /run/:workflowId` is how other systems start a run. It needs a project or workspace key with `workflows:run`. The body is the run's params. Add `?account=<connectionId>` to pick an account; without it, the account of the newest live deploy is used. See [Run endpoint](../api/run.md).

```http
POST /api/run/:workflowId
Authorization: Bearer ask_...
Content-Type: application/json

{ "userId": "usr_abc123" }
```

How the run starts depends on the workflow's deploy. When the deploy has a URL of its own (a custom domain, a route, or `workers.dev` turned on), the request goes to the workflow's `handlers/fetch.ts` there and the answer is the handler's own, with the run's ID in the `X-AwaitStep-Run-Id` header. Without a URL, which is the default for a workflow, AwaitStep starts the run through Cloudflare's API and answers `201`:

```json
{ "runId": "run_7", "instanceId": "01JXXX...", "status": "queued" }
```

A body `instanceId` names the instance. An ID that is already in use answers `409`.

**3. From a request to the workflow's own URL.** A request there runs `handlers/fetch.ts`. A run starts when that handler calls `startWorkflow`, which the Trigger node's `httpTrigger` does once the request passes the node's checks. See [Triggering](../building-workflows/triggering.md).

**4. From a schedule.** Each schedule on the Trigger node starts a run at its cron time, with the inputs you gave it. See [Schedules](../deploying/schedules.md).

Runs can also start from a test session in the editor. See [Testing](../building-workflows/testing.md).

## Reading a run

Read a run with `GET /workflows/:workflowId/runs/:runId`. It takes the **run ID**, not the instance ID, and it is a plain database read. The answer holds the run's status, version, account, `instanceId`, `output` and `error`:

```json
{
  "id": "run_1",
  "workflowId": "wf_1",
  "versionNumber": 5,
  "instanceId": "inst_1",
  "status": "running",
  "output": null,
  "error": null,
  "trigger": "dashboard",
  "createdAt": "2026-11-11T10:00:00.000Z",
  "updatedAt": "2026-11-11T10:00:02.000Z"
}
```

(The real answer has a few more fields. See the [REST API](/api/rest) reference.)

Steps are read separately, so a status check does not resend them: `GET …/runs/:runId/steps` lists them, and `GET …/runs/:runId/steps/:stepId` returns one step's output and tries. `GET …/runs/:runId/stream` is a live stream of status and step changes.

## Waiting runs

A run is `waiting` when it reaches a `sleep`, `sleep_until` or `wait_for_event` node. A waiting run uses no CPU. The platform keeps its state and resumes it:

- **sleep** resumes after the duration.
- **sleep_until** resumes at the date.
- **wait_for_event** resumes when an event arrives, or when the timeout ends.

### Sending an event

Send an event to a waiting run with the same endpoint that starts runs, using `action: "send-event"`:

```http
POST /api/run/:workflowId
Authorization: Bearer ask_...
Content-Type: application/json

{
  "action": "send-event",
  "instanceId": "01JXXX...",
  "type": "user-approval",
  "payload": { "approved": true, "approvedBy": "alice@example.com" }
}
```

`type` is the node's event type. Without a URL of its own, AwaitStep sends the event through Cloudflare's API and answers `200` `{ "ok": true }`; an unknown instance answers `404`. From your own code, use `sendEvent(env, instanceId, type, payload)` from `#awaitstep/workflow`. The node's value is the event, and `payload` is what you sent.

If no event arrives before the timeout, the run takes the **on-timeout** path.

## Pausing, resuming and terminating

The run page has **Pause**, **Resume** and **Terminate** buttons. They call:

```http
POST /api/workflows/:workflowId/runs/:runId/pause
POST /api/workflows/:workflowId/runs/:runId/resume
POST /api/workflows/:workflowId/runs/:runId/terminate
```

They need `workflows:run`. The status you ask for is saved at once, then the run's code is asked to report. A run that has already ended answers `409` `{ "error": "The run has already ended" }`. A terminated run cannot be resumed.

## Run output and errors

![A run page: its status, duration and version, the path it took, and the step that timed out with its error](/images/run-details.png)

The run page shows the status, duration, version and the path the run took, and each step's output, tries and error. [Runs](../monitoring/runs.md) walks through it. The run object has `output` and `error` fields.

## Limits that affect runs

Cloudflare sets the limits on steps, state size, concurrency and sleep time. AwaitStep adds a few of its own. See [Cloudflare Limits](./cloudflare-limits.md).

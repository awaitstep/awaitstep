---
title: Triggering Runs via API
---

# Triggering Runs via API

An API key starts a run of a deployed **workflow**, calls a deployed **function**, and sends events to a waiting run, all with one endpoint: `POST /run/:workflowId`. The workflow or function must be deployed first.

::: warning A function is called, not triggered
A function (`kind: "script"`) has no instance lifecycle. `POST /api/workflows/:workflowId/trigger` answers `400` for a function. Call it with `POST /run/:workflowId`. See [Calling a function](#calling-a-function).
:::

## Endpoint

| Where           | Address                                       |
| --------------- | --------------------------------------------- |
| AwaitStep Cloud | `https://run.awaitstep.dev/run/<workflow-id>` |
| Self-hosted     | `<your address>/api/run/<workflow-id>`        |

The rest of the REST API is under `/api` on the same address. Self-hosted, the run endpoint is a normal route of the API, so every example below works with the self-hosted address in place of the Cloud one.

**Permission:** `workflows:run`, on a project or workspace key. An organization key answers `403`. A session answers `401` `{ "error": "Use an API key" }`: the dashboard has its own trigger, `POST /api/workflows/:workflowId/trigger`, which takes a session only and answers `403` to a key. The workflow is named by its id alone, so the request needs no `?projectId=`. A workflow the key does not reach is `404`.

## Starting a workflow

The JSON body is the run's params. The workflow receives it as `event.payload`. The body is capped at 100 KB. An empty body runs with no params.

```bash
curl -X POST "https://run.awaitstep.dev/run/wf_abc123?account=conn_xyz789" \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{ "orderId": "ord_001", "userId": "usr_42", "amount": 4999 }'
```

| Param        | In    | Description                                                                                          |
| ------------ | ----- | ---------------------------------------------------------------------------------------------------- |
| `account`    | query | A connection ID to run on. Without it, the account of the newest live deploy of the workflow is used |
| `instanceId` | body  | Names the run's instance: up to 100 letters, digits, `-` or `_`. An ID already in use answers `409`  |

Without a URL of its own, which is the default for a workflow, AwaitStep starts the run through Cloudflare's API and answers `201`:

```json
{
  "runId": "run_7",
  "instanceId": "9d3f1a2b-4c5e-6d7f-8a9b-0c1d2e3f4a5b",
  "status": "queued"
}
```

A workflow has a URL of its own once it has a route, a custom domain or `workers.dev` turned on (see [Custom routes](/building-workflows/custom-routes)). Then the request goes through the workflow's `handlers/fetch.ts`, with the body bytes, the `Content-Type` and the query string (without `account`) as sent. The answer is the handler's own. The run's ID is in the `X-AwaitStep-Run-Id` header, and when a run started, `X-AwaitStep-Instance-Id` names its instance. A handler that starts nothing is recorded as a call, with the handler's status and body.

Poll with the `runId`, not the `instanceId`.

### Statuses

| Status | When                                                                                                                                            |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `201`  | The run started (no URL of its own)                                                                                                             |
| `400`  | The body is over 100 KB, is not JSON (with no URL of its own), or the `instanceId` is not valid. Also a `Content-Type` that is not a media type |
| `401`  | The call used a session                                                                                                                         |
| `403`  | The key lacks `workflows:run`, or is an organization key                                                                                        |
| `404`  | The workflow is not found, or is not live on any account, or not live on the account named                                                      |
| `409`  | The `instanceId` is already in use                                                                                                              |
| `429`  | The provider is busy, or the write limit of 30 requests a minute per user is used up                                                            |
| `502`  | The provider refused to start the run. Nothing is recorded                                                                                      |

Refused calls record nothing.

## JavaScript example

For a workflow with no URL of its own, the answer is JSON with a `runId`. For one with its own URL, the answer is the handler's, so read the run's ID from the header instead.

```javascript
const response = await fetch('https://run.awaitstep.dev/run/wf_abc123', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ask_yourkey',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ orderId: 'ord_001' }),
})

const runId = response.headers.get('X-AwaitStep-Run-Id') ?? (await response.json()).runId
console.log('Run started:', runId)
```

## Check a key first

`GET /run/:workflowId` asks whether the key may run the workflow, with the same checks as the `POST`, and starts nothing.

```bash
curl https://run.awaitstep.dev/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey"
```

```json
{
  "workflowId": "wf_abc123",
  "kind": "workflow",
  "organizationId": "org_1",
  "projectId": "prj_1",
  "key": { "id": "key_1", "expiresAt": null, "readsRuns": true },
  "live": { "connectionId": "conn_xyz789", "provider": "cloudflare" }
}
```

`kind` is `workflow` or `script`. `key.readsRuns` says whether the key also holds `runs:read`. `live` is the account the newest live deploy went out on (`?account=` names one), or `null` when it is not live there. A key that could not run it gets the `401`, `403` or `404` the `POST` gives.

## Polling run status

Poll the run endpoint with the `runId`. The key needs `runs:read`.

```
GET /api/workflows/:workflowId/runs/:runId
```

```bash
curl https://app.awaitstep.dev/api/workflows/wf_abc123/runs/run_7 \
  -H "Authorization: Bearer ask_yourkey"
```

Using the instance ID answers `404`. A run's status comes from AwaitStep's own database: the deployed code reports each run as it goes.

### Run states

| State        | Description                                                                      |
| ------------ | -------------------------------------------------------------------------------- |
| `queued`     | The run exists and the engine has not started it yet                             |
| `running`    | Steps are executing                                                              |
| `waiting`    | The run is at a sleep or is waiting for an event. It resumes by itself           |
| `paused`     | Someone paused the run. It stays paused until it is resumed                      |
| `complete`   | The workflow ran to the end                                                      |
| `errored`    | A step ran out of retries, or an unhandled error ended the run                   |
| `terminated` | The run was stopped with Terminate                                               |
| `lost`       | The run went quiet and AwaitStep could not find out what became of it. Not final |

See [Run lifecycle](/concepts/run-lifecycle) for how a run moves between them.

### Polling example

A run can sit in `waiting` for a long time, such as a sleep of days. A polling loop needs a limit that fits the workflow.

```javascript
async function waitForCompletion(workflowId, runId, apiKey, maxAttempts = 60) {
  for (let i = 0; i < maxAttempts; i++) {
    const res = await fetch(`https://app.awaitstep.dev/api/workflows/${workflowId}/runs/${runId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    })
    const run = await res.json()

    if (run.status === 'complete') return run
    if (run.status === 'errored') throw new Error(`Run failed: ${run.error}`)
    if (run.status === 'terminated') throw new Error('Run was terminated')
    if (run.status === 'lost') throw new Error('Run stopped reporting')

    // Wait 2 seconds before next poll
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  throw new Error('Timed out waiting for run to complete')
}
```

The steps of a run are at `GET /workflows/:workflowId/runs/:runId/steps`, and a live stream of its events at `…/stream`. See the [REST API](./rest#runs).

## Sending events to a waiting run

If the workflow has a **Wait for Event** node, the run waits for an event. Send it with the same endpoint, using `action: "send-event"`:

```bash
curl -X POST https://run.awaitstep.dev/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "send-event",
    "instanceId": "9d3f1a2b-4c5e-6d7f-8a9b-0c1d2e3f4a5b",
    "type": "approval-decision",
    "payload": {
      "approved": true,
      "comments": "Looks good"
    }
  }'
```

`type` is the node's Event Type: up to 100 letters, digits, `-` or `_`. The query form `?action=send-event&instanceId=…&type=…` works too, with the body as the payload.

| Status | When                                               |
| ------ | -------------------------------------------------- |
| `200`  | `{ "ok": true }`. No run is recorded for the event |
| `400`  | `instanceId` or `type` is missing or not valid     |
| `404`  | `{ "error": "Instance not found" }`                |

When the workflow has a URL of its own, the body goes to `handlers/fetch.ts` like any other, and the handler answers.

## Run control

These endpoints need the `/api` prefix and the workflow in the path. A run that has ended answers `409`. They answer `{ "ok": true }`.

| Action    | Endpoint                                                | Scope           |
| --------- | ------------------------------------------------------- | --------------- |
| Pause     | `POST /api/workflows/:workflowId/runs/:runId/pause`     | `workflows:run` |
| Resume    | `POST /api/workflows/:workflowId/runs/:runId/resume`    | `workflows:run` |
| Terminate | `POST /api/workflows/:workflowId/runs/:runId/terminate` | `workflows:run` |

[Run again](../monitoring/runs.md#run-again), from a past run's payload, is the dashboard's and takes a session only.

## Calling a function

A function is called two ways.

**Through AwaitStep, with a key.** `POST /run/:workflowId` sends the body on as it is, bytes with its `Content-Type`, to the function's deploy. The answer is the function's own:

- Its status, `Content-Type` and body. The first 100 KB of the body is returned. `X-AwaitStep-Body-Truncated: true` says it was cut.
- The run's ID in `X-AwaitStep-Run-Id`. The call is recorded as a run. On AwaitStep Cloud, calls are counted instead; see [Run lifecycle](/concepts/run-lifecycle).
- A redirect keeps its status, but its target is in `X-AwaitStep-Function-Location`, never `Location`.
- `Content-Security-Policy: default-src 'none'; sandbox`. Other response headers are not passed on.
- `504` `{ "error": "…", "runId": "…" }` when the function does not answer in 30 seconds.
- `400` when the deploy has no URL AwaitStep can call.

**Directly.** A function keeps `workers.dev` on by default, so you can also send a request to its own URL. These calls are not recorded.

```bash
curl -X POST https://<function-url> \
  -H "Content-Type: application/json" \
  -d '{ "orderId": "ord_001" }'
```

The default handler is the seeded `handlers/fetch.ts`. It answers `Response.json(graph)` to a POST, where `graph` holds the values of nodes marked **Return this value**, and `200` with no body to other methods. Edit `handlers/fetch.ts` in Code to change what a function answers. Unhandled errors become `500` with `{ message }`. Each request is a fresh invocation, so there are no retries.

See the [REST API](./rest#functions) for the function constraints, and [Compilation](/concepts/compilation#script-shape-kind-script) for the emitted Worker code.

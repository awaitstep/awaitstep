---
title: Triggering Runs via API
---

# Triggering Runs via API

An API key starts a run of a deployed **workflow**, calls a deployed **function**, and sends events to a waiting run, all with one endpoint: `POST /run/:workflowId`, described on [Run endpoint](./run). This page adds polling and run control. The workflow or function must be deployed first.

::: warning A function is called, not triggered
A function (`kind: "script"`) has no instance lifecycle. `POST /api/workflows/:workflowId/trigger` answers `400` for a function. Call it with `POST /run/:workflowId`. See [Calling a function](#calling-a-function).
:::

## Endpoint

Every API is served at `<your address>/api`, so the run endpoint is `<your address>/api/run/<workflow-id>`. The examples use `http://localhost:8080`.

The endpoint needs `workflows:run` on a project or workspace key. The request, every answer and the error statuses are on [Run endpoint](./run).

## Starting a workflow

The JSON body is the run's params, up to 100 KB. Add `?account=<connection id>` to pick the account and `instanceId` in the body to name the instance.

```bash
curl -X POST "http://localhost:8080/api/run/wf_abc123?account=conn_xyz789" \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{ "orderId": "ord_001", "userId": "usr_42", "amount": 4999 }'
```

The answer is `201` with `runId`, `instanceId` and `status`, unless the workflow has a URL of its own. Then the answer is the handler's, and the run's id is in the `X-AwaitStep-Run-Id` header. See [Start a workflow](./run#start-a-workflow) and [Errors](./run#errors).

Poll with the `runId`, not the `instanceId`.

## JavaScript example

For a workflow with no URL of its own, the answer is JSON with a `runId`. For one with its own URL, the answer is the handler's, so read the run's ID from the header instead.

```javascript
const response = await fetch('http://localhost:8080/api/run/wf_abc123', {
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

`GET /run/:workflowId` asks whether the key may run the workflow and starts nothing. See [Check a key first](./run#check-a-key-first).

## Polling run status

Poll the run endpoint with the `runId`. The key needs `runs:read`.

```
GET /api/workflows/:workflowId/runs/:runId
```

```bash
curl http://localhost:8080/api/workflows/wf_abc123/runs/run_7 \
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
    const res = await fetch(`http://localhost:8080/api/workflows/${workflowId}/runs/${runId}`, {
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
curl -X POST http://localhost:8080/api/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{ "action": "send-event", "instanceId": "order-42", "type": "approval-decision", "payload": { "approved": true } }'
```

The answer is `200` `{ "ok": true }`. The statuses, the query form and the case of a workflow with its own URL are on [Send an event](./run#send-an-event).

## Run control

These endpoints need the `/api` prefix and the workflow in the path. A run that has ended answers `409`. They answer `{ "ok": true }`.

| Action    | Endpoint                                                | Scope           |
| --------- | ------------------------------------------------------- | --------------- |
| Pause     | `POST /api/workflows/:workflowId/runs/:runId/pause`     | `workflows:run` |
| Resume    | `POST /api/workflows/:workflowId/runs/:runId/resume`    | `workflows:run` |
| Terminate | `POST /api/workflows/:workflowId/runs/:runId/terminate` | `workflows:run` |

[Run again](../monitoring/runs.md#run-again), from a past run's payload, is the dashboard's and takes a session only.

## Calling a function

`POST /run/:workflowId` sends the body on to the function's deploy. The answer is the function's own status, `Content-Type` and body, with the call's id in `X-AwaitStep-Run-Id`. The headers, the 30 second limit and the errors are on [Call a function](./run#call-a-function).

A function keeps `workers.dev` on by default, so you can also send a request to its own URL. The function reports these calls to AwaitStep, so they appear in its Runs tab too. This needs AwaitStep to have a [public `https` address](/installation/environment-variables).

```bash
curl -X POST https://<function-url> \
  -H "Content-Type: application/json" \
  -d '{ "orderId": "ord_001" }'
```

The default handler is `handlers/fetch.ts`. With a Trigger node, which a new function has, it calls the node: a request on the node's method with valid inputs runs the function and answers `Response.json(graph)`, where `graph` holds the values of nodes marked **Return this value**. Another method is `405`, and inputs that break the node's rules are `422`. With HTTP off on the node, the function answers `404` and cannot be called. A function with no Trigger node is seeded with a handler that answers `Response.json(graph)` to a POST and `200` with no body to other methods. Edit `handlers/fetch.ts` in Code to change what a function answers. See [Trigger node and handlers](/building-workflows/handlers). Unhandled errors become `500` with `{ message }`. Each request is a fresh invocation, so there are no retries.

See the [REST API](./rest#functions) for the function constraints, and [Compilation](/concepts/compilation#script-shape-kind-script) for the emitted Worker code.

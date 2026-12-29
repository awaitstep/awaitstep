---
title: Triggering workflows
---

# Triggering workflows

A deployed workflow can be started from the dashboard, with an access key, or by a request to its own URL. It can also start from a schedule, from a queue, or from a test run in the editor. The [Trigger node](./handlers.md) sets the inputs a run takes, the HTTP method and the schedules. For how a run moves after it starts, see [Run lifecycle](../concepts/run-lifecycle.md).

## Manual trigger

Click **Run** in the workflow's header (**Call** for a function). The button is disabled until the workflow is deployed. A dialog titled **Run the workflow** has an **Account** picker, a **Payload (JSON)** box and a **Run** button. The payload becomes `event.payload`, after it is checked against the Trigger node's inputs, if it has any. The dialog also shows a ready-made `curl` command you can use from another system.

Manual triggers are useful for testing and one-off executions.

## API trigger

Start a run from another system with an access key:

```
POST /api/run/:workflowId
```

**Required scope:** `workflows:run`, on a workspace or project key. The JSON body is the run's params and becomes `event.payload`. When the workflow has a Trigger node with inputs, the body is checked against them, and a body that breaks them is `422`. See [Run endpoint](../api/run.md#workflows-with-a-trigger-node). Add `?account=<connectionId>` to pick an account.

```bash
curl -X POST http://localhost:8080/api/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{ "orderId": "ord_001", "userId": "usr_42" }'
```

Without a URL of its own, AwaitStep starts the run through Cloudflare's API and answers `201`:

```json
{ "runId": "run_7", "instanceId": "01JXXX...", "status": "queued" }
```

When the workflow has a URL of its own, the request goes through the workflow's `handlers/fetch.ts`. The answer is the handler's own, with the run's ID in the `X-AwaitStep-Run-Id` header.

The dashboard's own trigger, `POST /api/workflows/:id/trigger`, takes a session only. An access key gets `403`.

### Polling run status

Poll with the `runId` from the response, not the `instanceId`. The key needs `runs:read`.

```bash
curl http://localhost:8080/api/workflows/wf_abc123/runs/run_7 \
  -H "Authorization: Bearer ask_yourkey"
```

Using the instance ID answers `404`. See [Triggers API](../api/triggers.md) for full details.

## HTTP trigger (Worker URL)

A deployed workflow's worker has a `fetch` handler that accepts HTTP requests and creates workflow instances. A workflow has no public URL by default. It is reached at a URL of its own once you add one: a [custom route or domain](./custom-routes.md), or `workers.dev` turned on in the deploy settings.

The Trigger node decides what that handler accepts: the method, the inputs and their rules, and whether HTTP is on at all. See [Trigger node and handlers](./handlers.md) for the statuses it answers with and how to add your own checks.

Runs started from AwaitStep (Trigger, Run again and `POST /api/run/:workflowId`) go through that handler when the deploy has such a URL, so your own checks run first. AwaitStep names the run's instance in an `X-AwaitStep-Instance-Id` header, and the first instance the request creates takes it, through `startWorkflow` or `env.WORKFLOW.create`. That is how the run shows up in Runs. Without a URL, AwaitStep starts runs through Cloudflare's API and the handler is skipped. The Trigger node's inputs are still checked first.

Every run also checks its own payload against the Trigger node's inputs and fills in their defaults, in a first step named **Check inputs**. That holds however it was started: a [Call Workflow](../nodes/built-in.md) node in another workflow, `env.WORKFLOW.create` in your own handler, or any of the above. A payload that breaks the inputs fails the run there with `The inputs are not valid (…)`. A run that resumes later, after a sleep or a redeploy, reuses that step's result.

### Default handler

With a Trigger node, saving writes `handlers/fetch.ts` so that it calls the node:

```typescript
import httpTrigger from '#awaitstep/trigger'
import type { FetchContext } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'

export default async function (context: FetchContext<Env>): Promise<Response> {
  return httpTrigger(context)
}
```

A workflow with no Trigger node is seeded with this instead:

```typescript
import { startWorkflow, workflowStatus } from '#awaitstep/workflow'
import type { FetchContext } from '#awaitstep/runtime'

// HTTP entry: POST starts a workflow instance, GET ?instanceId= reports its status.
export default async function ({ request, env }: FetchContext<Env>): Promise<Response> {
  try {
    const url = new URL(request.url)

    if (request.method === 'POST') {
      const params = await request.json().catch(() => undefined)
      return Response.json(await startWorkflow(env, params))
    }

    const instanceId = url.searchParams.get('instanceId')
    if (instanceId) {
      const status = await workflowStatus(env, instanceId)
      if (!status) {
        return Response.json({ message: 'Instance not found' }, { status: 404 })
      }
      return Response.json(status)
    }

    return new Response(null, { status: 200 })
  } catch (error) {
    return Response.json({ message: error.message }, { status: 500 })
  }
}
```

A body `instanceId` names the instance (`startWorkflow` takes `params.instanceId`, or `{ instanceId }` as its third argument).

You can change either one. Open `handlers/fetch.ts` in Code. It is a plain module whose default export receives `request`, `env` and `execution`. Save it and the next deploy wires it into the worker. A handler can also import `sendEvent` and `getInstance` from `#awaitstep/workflow`.

Queue consumers live in `handlers/queue/<queue>.ts` and the cron handler in `handlers/scheduled.ts`. Schedules are set on the Trigger node's **Schedule** tab. See [Schedules](../deploying/schedules.md).

### Incoming webhook example

```bash
# Trigger the workflow
curl -X POST https://<your-worker-url> \
  -H "Content-Type: application/json" \
  -d '{ "event": "order.created", "orderId": "ord_001" }'

# { "instanceId": "abc-123-def" }

# Check status
curl "https://<your-worker-url>?instanceId=abc-123-def"
```

:::warning
Anyone who can reach the worker's URL can start instances and read their status. The runs they start appear in the Runs tab, marked **Outside AwaitStep**. See [Runs started outside AwaitStep](../monitoring/runs.md#runs-started-outside-awaitstep).
:::

:::tip
To secure the HTTP trigger, add signature verification inside `handlers/fetch.ts`. Check an `X-Signature` header using `crypto.subtle` before you call `httpTrigger` or create the workflow instance.
:::

# Handler modules

The file is the entry; the Trigger node (the IR's `trigger`) says what
triggers it.

With a Trigger node, saving writes `handlers/fetch.ts` calling the node's
answer from the generated, read-only `awaitstep/trigger.ts`, and, while the
node has schedules, `handlers/scheduled.ts` calling `runTrigger`. Edit those
files: they are the entries. Add your own checks around the call and the
node's inputs and method still apply:

```ts
import httpTrigger from '#awaitstep/trigger'
import type { FetchContext } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'

export default async function (context: FetchContext<Env>): Promise<Response> {
  if (context.request.headers.get('x-token') !== context.env.TOKEN) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return httpTrigger(context)
}
```

`readInputs(request)` from the same module checks a request's inputs and
returns `{ ok: true, params, instanceId? }` or `{ ok: false, response }`, for
a handler that answers itself. An entry that calls none of these answers
instead of the node: the check (`POST /source/check`) warns that the node's
settings don't apply.

Handlers type their context as `FetchContext<Env>`, `QueueContext<Env>` or
`ScheduledContext<Env>` (`#awaitstep/runtime`). `Env` is the generated workflow
interface: its variables, `runtime.env` names and bindings are in it, but env
reads inside handler files are not scanned. A variable that only a handler reads
must still be one of the workflow's own variables to have a value in the Worker
(add it with `PATCH /workflows/:id` `envVars`; see the
[variables reference](https://docs.awaitstep.dev/skills/awaitstep/references/variables.md)).
A name added only to `runtime.env` gets an `Env` field but no value.

A save that changes this answers with `triggerNotices` (see the API reference): read them
and tell the person what changed, e.g. that a removed node sends HTTP back to the default
handler. Adding a node keeps a `handlers/fetch.ts` you changed unless the save sends
`replaceEntries: ["handlers/fetch.ts"]`.

A seeded file you haven't changed follows the node: it is swapped for the
default when the node goes, and `handlers/scheduled.ts` goes with the last
schedule. A file you changed is never touched; one that still imports
`#awaitstep/trigger` after the node goes is refused at deploy.

| File                             | Entry                     |
| -------------------------------- | ------------------------- |
| `handlers/fetch.ts`              | HTTP request              |
| `handlers/scheduled.ts`          | cron trigger              |
| `handlers/queue/<queue-name>.ts` | message on that queue     |
| `handlers/shared.ts`             | not an entry; shared code |

Every file in `handlers/` that is not one of those is still allowed as a helper
(imported by an entry). Only look-alike entries are refused.

## The scaffolds

A workflow's `handlers/fetch.ts` without a Trigger node (seeded on its first save):

```ts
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
      if (!status) return Response.json({ message: 'Instance not found' }, { status: 404 })
      return Response.json(status)
    }
    return new Response(null, { status: 200 })
  } catch (error) {
    return Response.json({ message: error.message }, { status: 500 })
  }
}
```

To resume a run waiting for an event, look it up with `getInstance` and call
its `sendEvent`, or call `sendEvent`, which does that lookup itself and throws
`InstanceNotFoundError` (from `#awaitstep/runtime`) when there is no such run.
`type` is the wait node's event type; the wait's value is the event, and
its `payload` is what you sent (read it as `<wait>.payload`).

```ts
import { getInstance, sendEvent } from '#awaitstep/workflow'

const instance = await getInstance(env, instanceId) // null when there is none
if (!instance) return Response.json({ message: 'Instance not found' }, { status: 404 })
await instance.sendEvent('approval', { approved: true })
// or, in one call:
await sendEvent(env, instanceId, 'approval', { approved: true })
```

Runs from AwaitStep (`POST /api/run/:id`, Trigger, Run again) reach this
handler when the workflow's deploy has a URL of its own: a route, a custom
domain, or `workers.dev` turned on. AwaitStep names the run's instance in
`X-AwaitStep-Instance-Id`, and the first instance the request creates without an
id of its own takes it — through `startWorkflow(env, params)` or
`env.WORKFLOW.create()` (`params.instanceId` first;
`startWorkflow(env, params, { instanceId })` names one outright) — so AwaitStep
records the run. A request that starts nothing is recorded as a call. Without
such a URL, runs from AwaitStep skip the handler.

The worker answers the built-in send-event body
(`{ action: "send-event", instanceId, type, payload }`) before the handler runs,
unless the handler, or a project module it imports, takes `sendEvent` or
`getInstance` from `#awaitstep/workflow`: then the handler gets every request.
The route answers anyone who can reach the worker's URL, and a chosen instance
id (`order-42`) is guessable: to keep a wait from being resumed by others,
handle send-event in the handler with a check of your own.

A Function's `handlers/fetch.ts`:

```ts
import { runGraph } from '#awaitstep/function'
import type { FetchContext } from '#awaitstep/runtime'

export default async function ({ request, env }: FetchContext<Env>): Promise<Response> {
  try {
    if (request.method !== 'POST') return new Response(null, { status: 200 })
    const params = await request.json().catch(() => undefined)
    const graph = await runGraph(env, { payload: params })
    return Response.json(graph)
  } catch (error) {
    return Response.json({ message: error.message }, { status: 500 })
  }
}
```

`handlers/scheduled.ts`:

```ts
import type { ScheduledContext } from '#awaitstep/runtime'

// Runs on every cron trigger of this workflow; `cron` tells them apart.
export default async function ({ cron, scheduledTime, env }: ScheduledContext<Env>): Promise<void> {
  // ...
}
```

To start a run per item of a list from one schedule, see
[One schedule, a run per item](https://docs.awaitstep.dev/skills/awaitstep-workflows/references/operate.md#one-schedule-a-run-per-item).

`handlers/queue/<queue-name>.ts`:

```ts
import type { QueueContext } from '#awaitstep/runtime'

// Consumer for the "orders" queue. Throw to have the batch retried.
export default async function ({ batch, env }: QueueContext<Env>): Promise<void> {
  for (const message of batch.messages) {
    // message.body
  }
}
```

To start the workflow from either one, import it like the fetch handler does.
Share code through `#app/handlers/shared` (or `#app/lib/…`):

```ts
import { startWorkflow } from '#awaitstep/workflow'
import type { QueueContext } from '#awaitstep/runtime'
import { toParams } from '#app/handlers/shared'

export default async function ({ batch, env }: QueueContext<Env>): Promise<void> {
  for (const message of batch.messages) await startWorkflow(env, toParams(message.body))
}
```

A Function's cron or queue handler calls `runGraph(env, { payload })` from
`#awaitstep/function` the same way.

## Contexts

Handlers use AwaitStep's own contexts, not Cloudflare's, so the same file
deploys to another provider unchanged:

| Context            | Fields                                                       |
| ------------------ | ------------------------------------------------------------ |
| `FetchContext`     | `{ request, env, execution }`                                |
| `QueueContext`     | `{ batch, env, execution }`, `batch.messages[].{ id, body }` |
| `ScheduledContext` | `{ cron, scheduledTime, env, execution }`                    |

`execution.waitUntil(promise)` keeps work alive after the handler returns. A
handler that throws makes the batch retried; a message's own ack/retry is not
portable and is not exposed.

## Rules

- **One file per entry.** A second `handlers/fetch.mjs` beside `handlers/fetch.ts`
  is refused: nothing would say which runs. A case variant of an existing file
  (`handlers/Fetch.ts` beside `handlers/fetch.ts`) is refused as "would
  overwrite … after compile".
- **Queue names** are lowercase letters, digits and inner hyphens, 1–63
  characters.
- **The handler imports the graph module**, not `#app/worker`:
  `#awaitstep/workflow` (`startWorkflow`, `workflowStatus`, `getInstance`,
  `sendEvent`, `AWAITSTEP_RETENTION`) or `#awaitstep/function` (`runGraph`, and
  `AWAITSTEP_RETENTION` when the graph calls a sub-workflow). A cycle through `#app/worker` does not resolve.
- **Legacy `handlers.ts` never coexists** with `handlers/`. While it exists, a
  first handler-module write is refused; convert first.

## Entry response shapes

The seeded default `handlers/fetch.ts` (no Trigger node) answers a thrown step
with `{ "message": … }` and status `500`. The Trigger node's `httpTrigger`
answers `{ "error": … }` with status `500`; invalid inputs are
`{ "error", "fields": [{ "path", "message" }] }` with `422`, a wrong method
`{ "error": … }` with `405`, and HTTP off `{ "error": … }` with `404`. It
answers at the root of the deployed URL only: any other path is `404`. A
`handlers/fetch.ts` that needs other paths answers them itself before calling
`httpTrigger`. A Function records no run for a request `httpTrigger` turned
away (`404`, `405`) as long as the handler returns that answer as it is; one
it rebuilds (to add headers, say) is recorded as a failed run. The
handler owns the response: write one if callers need a fixed shape.

## Legacy `handlers.ts`

An older project carries one annotated file (`@fetch`, `@queue`, `@scheduled`
functions). Read the plan without changing anything:

```bash
curl -sS "$AWAITSTEP_API_URL/workflows/$WF/project/convert-handlers$SCOPE" -H "$AUTH"
```

Convert it in one request:

```bash
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/project/convert-handlers$SCOPE" -H "$AUTH"
```

The conversion writes the modules (create-only), deletes `handlers.ts`, folds
the annotations' crons/queues into the deployment configs, and keeps the names a
body used (`req`, `context`, `controller`, `ctx`) as local aliases. If it fails
midway, fixing the reported problem and retrying is safe.

## Trigger configuration

A cron or queue consumer is deployment configuration, not a handler field:

- crons come from the deployment config (and, for an older project, from the
  workflow's cron trigger);
- queues come from `handlers/queue/<name>.ts` and the producer binding;
- a consumer file alone is enough; the deploy surfaces a missing queue.

Do not put a schedule in the handler and expect the deploy to read it.

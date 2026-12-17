# The script IR

A Function is a `ScriptIR`: the workflow graph with `kind: "script"`. The canvas,
node generators and step contract are shared; the wrapper and the allowed nodes
are not.

```ts
interface ScriptIR {
  kind: 'script' // required, unlike a workflow
  irVersion: 3
  metadata: { name: string; description?: string; version: number; createdAt: string; updatedAt: string }
  nodes: WorkflowNode[]
  edges: Edge[]
  entryNodeId: string
  trigger?: { inputs: TriggerInput[]; http?: { method: HttpMethod }; schedules?: ScheduleEntry[] }
  runtime?: { provider?: string; env?: …; resources?: … }
}
```

`trigger` is the Trigger node, as in `awaitstep-workflows` (references/ir.md):
with it, the HTTP entry checks the inputs and answers with the function's
result. Without it, the seeded `handlers/fetch.ts` imports `runGraph` from
`#awaitstep/function` and calls it with the request body as `event.payload`.

## Allowed nodes

| Node             | Function | Notes                                           |
| ---------------- | -------- | ----------------------------------------------- |
| `step`           | ✅       | One request; retries are per request            |
| `branch`         | ✅       |                                                 |
| `parallel`       | ✅       |                                                 |
| `http_request`   | ✅       |                                                 |
| `try_catch`      | ✅       |                                                 |
| `loop`           | ✅       |                                                 |
| `break`          | ✅       |                                                 |
| `sub_workflow`   | ✅       | Fire-and-forget: it returns the instance handle |
| `sub_script`     | ✅       |                                                 |
| `sleep`          | ❌       | No durable instance                             |
| `sleep_until`    | ❌       | No durable instance                             |
| `wait_for_event` | ❌       | No durable instance                             |

A `400` names the node and says it requires a durable runtime. Remove it or
recreate the artifact as a workflow. Registry and Library custom nodes are
allowed like the built-ins; only the three durable nodes are refused.

## The response

`runGraph` returns an object of exported nodes. A node is exported when:

1. its name starts with `EXPORT_` (legacy marker; stripped from the key), or
2. its `data.export` is `true`, or
3. it is a `sub_workflow` / `sub_script` and `data.export` is not `false` (they
   default to exported).

`data.exportAs` sets the key; otherwise it is the node's variable name (the
sanitized display name). Only `step`, `http_request`, `sub_workflow`,
`sub_script`, custom nodes and registry nodes can be exported; a `branch`,
`loop`, `parallel`, `try_catch`, `sleep` or wait has no value to export.

```json
{ "export": true, "exportAs": "order" }
```

The default handler returns `Response.json(graph)`: the body is
`{ "order": … }` for the example, where the value is what the node produced.
For an `http_request` that is the reply's parsed body for a JSON content type (text for any other type), not a
`{ status, body }` wrapper. A custom handler may
return any response it likes; `runGraph` stays the same.

## Generated modules

A Function compiles to:

- `awaitstep/function.ts` — `Env`, `runGraph`, and `AWAITSTEP_RETENTION` when the
  graph calls a sub-workflow;
- `nodes/<var>.ts` — step/custom-node modules (generated, read-only);
- `worker.ts` — imports the handler and the graph module;
- `handlers/fetch.ts` — the project-owned entry.

Import the graph only through `#awaitstep/function` (handlers) or let codegen
place imports. Do not import `#app/worker` from a handler; that creates a cycle.

## Constraints that come from the kind

- **Schedules work.** `trigger.schedules` deploys as Cloudflare cron triggers
  and a scheduled handler, as in a workflow. Each tick runs the graph once
  with the schedule's `params` as `event.payload`, inside one invocation
  (15 minutes at most). With no `http`, the Function's URL answers `404`.

- **No durable instance lifecycle.** A call is recorded as a run and listed
  under Runs, but there is no pause/resume/terminate and no
  `POST /workflows/:id/trigger` (that route is session-only anyway).
- **No self workflow binding.** A `sub_workflow` can call another deployed
  workflow; the Function has no binding to itself.
- **Sub-workflows are fire-and-forget.** A Function cannot sleep, so it never
  waits for the child: `waitForCompletion` and `timeout` are ignored and the
  canvas hides them. Read the returned `instanceId` from the response.
- **Calls run inline.** A `sub_script` here is a plain call, not a step: its
  `retryLimit` and `timeout` do nothing, and the canvas shows no Retries tab
  for it. Pick what it calls (`target: "awaitstep"`, `scriptId`) or name a
  Worker (`target: "cloudflare"`, `params.cf.scriptName`), as in a workflow.
  When the picked Function's trigger reads a JSON body and declares inputs,
  `inputs` (one literal or `{{ }}` expression per input) is sent as the body
  in place of `body`; see `sub_workflow` in the workflows skill's node data.
- **Retry scope is one request.** `retryLimit`/`timeout` still apply to a step,
  but the request is the whole lifetime. The in-request host caps a step at 10
  attempts in all, and each backoff pause or per-attempt timeout at 30 seconds
  (`INLINE_MAX_ATTEMPTS`, `INLINE_MAX_WAIT_MS` in `#awaitstep/runtime`). The
  default is 2 retries, 5 seconds apart, exponential; `retryLimit: 0` on the
  node turns retries off.
- **Cloudflare only.** Deploying a Function needs the Cloudflare adapter.

## Typing the step contract

The editor type-checks; `source/check`, deploy and a test session do not (see the
IDE skill's
[type checking](https://docs.awaitstep.dev/skills/awaitstep-ide/references/type-checking.md)).
`env: Env` is the generated ambient interface. With a Trigger node, import
`type { Inputs } from '#awaitstep/trigger'` and type `event` as
`{ payload: Inputs }`; without it `event.payload` is the raw body — declare a
type or narrow `unknown` before reading fields. `inputs` has no generated
per-step type: declare the fields the module reads. The workflow skill's
[step-code reference](https://docs.awaitstep.dev/skills/awaitstep-workflows/references/step-code.md)
has the pattern.

## Saving

`POST /workflows/:id/versions` with `{ "ir": <script IR>, "baseGraphHash": "…" }`
— the same route, precondition and `400`/`409` rules as a workflow. The first
save seeds `handlers/fetch.ts`; later file edits go through the files API.

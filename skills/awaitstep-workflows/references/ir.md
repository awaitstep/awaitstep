# The workflow IR

The IR is the version's source of truth. The canvas, Code, codegen and deploy
all read it. A workflow is a JSON document; project files sit beside it and are
folded into the version on save.

## The smallest complete document

```json
{
  "irVersion": 4,
  "metadata": {
    "name": "Order follow-up",
    "description": "Fetch an order and notify",
    "version": 1,
    "createdAt": "2026-11-20T00:00:00.000Z",
    "updatedAt": "2026-11-20T00:00:00.000Z"
  },
  "entryNodeId": "fetch_order",
  "nodes": [
    {
      "id": "fetch_order",
      "type": "step",
      "name": "Fetch order",
      "position": { "x": 0, "y": 0 },
      "version": "1.0.0",
      "provider": "cloudflare",
      "data": {
        "code": "export default async function fetch_order({ event }) {\n  const id = event.payload?.orderId\n  if (!id) throw new Error('orderId is required')\n  const response = await fetch(`https://api.example.com/orders/${id}`)\n  if (!response.ok) throw new Error(`Order API ${response.status}`)\n  return await response.json()\n}\n"
      }
    },
    {
      "id": "notify",
      "type": "http_request",
      "name": "Notify customer",
      "position": { "x": 0, "y": 180 },
      "version": "1.0.0",
      "provider": "cloudflare",
      "data": {
        "method": "GET",
        "url": "https://api.example.com/notify?id={{fetch_order.id}}"
      }
    }
  ],
  "edges": [{ "id": "e1", "source": "fetch_order", "target": "notify" }]
}
```

## Shape

```ts
interface WorkflowIR {
  kind?: 'workflow' // absent on legacy documents; 'script' for a Function
  irVersion: 4
  nameStyle?: 'lowercase' // how code writes node names; leave it as you read it
  metadata: {
    name: string
    description?: string
    version: number // integer, the version's own counter
    createdAt: string // ISO timestamp
    updatedAt: string // ISO timestamp
  }
  nodes: WorkflowNode[]
  edges: Edge[]
  entryNodeId: string
  trigger?: {
    inputs: TriggerInput[] // what a run is sent; [] takes any body
    http?: { method: 'POST' | 'GET' | 'PUT' | 'PATCH' | 'DELETE' } // absent: no HTTP entry
    schedules?: (
      string | { cron: string; timezone?: string; params?: unknown; paramsFrom?: 'handler' }
    )[]
  }
  runtime?: {
    provider?: string
    env?: { name: string; secret?: boolean; required?: boolean; description?: string }[]
    resources?: {
      name: string
      kind: string
      provider?: string
      resourceId?: string
      resourceName?: string
    }[]
  }
}
```

`nameStyle: "lowercase"` means `Fetch order` is `fetch_order` in code. The first save
sets it. An older document without it keeps the case, `Fetch_order`; a save that
leaves the field out changes nothing.

A Function adds `"kind": "script"`. Both kinds are described by the same node
graph; the wrapper and the allowed nodes differ (see `awaitstep-functions`).

- `metadata.description` is **one short line**, not a summary of the flow: what
  the artifact does, in the words a person would put under the title
  ("Nightly dunning for overdue invoices"). Six to eight words is plenty - the
  graph already says how.

## A node

```ts
interface WorkflowNode {
  id: string // unique, stable, snake_case is easiest to read
  type: string // builtin id, a registry node id, or "custom:<itemId>"
  name: string // plain words for people, e.g. "Get Slack messages"; the generated variable name comes from this
  position?: { x: number; y: number }
  version: string // node definition version, e.g. "1.0.0"
  provider?: string // "cloudflare"
  data: Record<string, unknown> // the node's config values
  config?: {
    retries?: {
      limit: number
      delay: number | string
      backoff?: 'constant' | 'linear' | 'exponential'
    }
    timeout?: number | string
  }
}
```

- `id` is what expressions name. Renaming a node's display name does not change
  its id; codegen's variable name does follow the display name.
- `position` is cosmetic for execution but the canvas draws it. Lay out a
  graph of more than three nodes in **groups, one per action** (load, decide,
  charge, notify), two or three nodes each, so the flow reads by what it does
  and fits on one screen. Arrange the groups as a **staircase** (each group a
  row going right, `x` + 300, the next one step down, `y` + 180) or a **wave**
  (each group a column going down, the next starting at the top again one
  column right). Never a long straight line, never back to the left. Start at
  `{ "x": 0, "y": 0 }`. A container fans its arms down one row below it,
  centred under it (two arms at its `x` ± 130, three at - 260, 0, + 260). Only
  a graph of three nodes or fewer goes straight down. Boxes are 220 wide and
  80 tall; keep them 240 apart across or 90 down. The `awaitstep-canvas`
  skill's Layout section has the full rule and wins where the two differ.
- `data` holds the node's own fields. The built-in shapes are in
  `node-data.md`; a registry or custom node's fields come from its
  `configSchema` (`GET /nodes`, `GET /workflows/:id/custom-nodes`).
- `config` is provider-level retry/timeout for the whole node. A `step` node's
  own `data.retryLimit` / `data.retryDelay` / `data.backoff` / `data.timeout`
  are the ones the canvas writes; use those for steps.

## Edges

```ts
interface Edge {
  id: string // unique within the document
  source: string // node id
  target: string // node id
  label?: string // the arm, or "then" for a block's way on
  sourceSide?: 'bottom' | 'right' // canvas layout only; omit it
  targetSide?: 'top' | 'left' // canvas layout only; omit it
}
```

`sourceSide` / `targetSide` record the canvas sides a person dragged the edge
between. They change nothing in the generated code. Leave them out and the
canvas works the sides out from node positions.

The graph is a DAG. Every node except the entry should have a way in, and every
edge must name existing nodes. Duplicate node ids are refused. A cycle is
refused.

Labels are not decoration:

- **`then`** — the way on after a block (loop, try/catch, parallel, wait).
  It is not an arm.
- **Branch arms** — the label must equal a `data.branches[].label` value. Only
  the first edge under that label runs.
- **`body`** — a loop's body.
- **`try`, `catch`, `finally`** — a try/catch's arms.
- **`onEvent`, `onTimeout`** — a wait's arms (also settable by the node's
  `onEventNode` / `onTimeoutNode` fields; a set field wins).
- **Parallel arms** — any label except `then`; they take any number. There is
  no `race` node: a stored one is refused.

An arm may lead into a chain of single-entry nodes. It may not lead straight
into a node that another path also reaches: put a step inside the arm first.

A node every way through a block meets at (every branch arm, with an else arm
or the branch's `then` leading there too; both of a wait's; try and catch;
any of a parallel's arms), and that only those ways lead to, runs right after
that block, in the arm or loop body the block sits in, as if its `then` led
there. Any other node an arm's chain stops at (a join, or a node after a
fan-out) runs after the outermost container. So inside a loop's body it is
refused, and elsewhere it must be reached by every way through that
container, and not by one arm of a parallel alone. Otherwise it is refused.

A node the arms of a branch with no else meet at, with no `then` leading
there, runs only when one of those arms ran: when no condition matches, it
and what follows it are skipped, as the canvas draws it. The save warns "Add a
last branch with no condition to cover every other case."

A workflow or function has at most 300 nodes and 1,000 connections, and its organization's node limit (100 unless the install or the plan sets another) is usually lower: a save over it is refused, naming the limit. Containers nest at most 50 deep; one inside 50 others is refused. The nodes after a rejoin run in a function each path calls, so each rejoin in a row counts as a level. An inline step declares at most 500 names at its top level, and a workflow's inline steps 5,000 in all. Code generation stops once one node's code passes 5 MB, or everything it writes (each node's module included) passes 25 MB (`This workflow generates too much code (over 5 MB for one node, or 25 MB in all). …`), on Check, a deploy or a source read.

## Entry node

`entryNodeId` must name a node in `nodes`. The canvas picks the node no edge
targets (when there are several, the one with the most descendants). For a
programmatic build, set the first node explicitly.

## Saving a version

`POST /workflows/:id/versions` takes:

```json
{
  "ir": { "irVersion": 4, "metadata": {}, "nodes": [], "edges": [], "entryNodeId": "" },
  "baseGraphHash": "…"
}
```

- `baseGraphHash` is the `graphHash` from `GET /full` or the last save. It
  covers the graph — nodes, edges, node code and settings, `runtime.env` and
  `runtime.resources` — not `metadata` or the project-file snapshot.
- Omit it for a workflow with no version. Never omit it for a later write.
- A save whose latest version was never deployed overwrites it in place; once
  deployed, a save creates the next version.
- The response is the version row plus `graphHash`.
- Send `irVersion: 4` with a graph you write. Post one you read back with the
  `irVersion` it had: in an older one, a `${…}` in a text field ran as code, and
  the save rewrites it to `{{…}}`.
- The response may carry `warnings`, each `{ nodeId, nodeName, message }`. The
  version is saved. There are two kinds:
  - A call node names a workflow or function it cannot reach. A deploy, a test
    session and a local run refuse it until it is fixed: report it, and do not
    go on to deploy.
  - A `${…}` typed in a text field “is sent as typed”. Fix it if you meant a
    value (`{{…}}`); leave it if the text is meant.
- `400` means the IR is invalid (`details` lists the paths). `409` means the
  graph moved; re-read and ask.

## Trigger block

`trigger` is the Trigger node: how runs start. It is not a graph node. New
workflows get `{ "inputs": [], "http": { "method": "POST" } }`; a document
without one keeps the project's own `handlers/fetch.ts` and no schedules.

```json
{
  "trigger": {
    "inputs": [
      { "name": "email", "type": "string", "format": "email" },
      { "name": "count", "type": "integer", "min": 1, "required": false, "default": 1 },
      { "name": "plan", "type": "string", "enum": ["free", "pro"], "required": false }
    ],
    "http": { "method": "POST" },
    "schedules": [
      {
        "cron": "0 9 * * MON-FRI",
        "timezone": "Europe/Amsterdam",
        "params": { "email": "ops@example.com" }
      }
    ]
  }
}
```

- An input has a `name` (a JS identifier), a `type` (`string`, `number`,
  `integer`, `boolean`, `object`, `array`) and optional rules: `required`
  (default true), `default` (only with `required: false`); for text `enum`, `minLength`,
  `maxLength`, `pattern`, `format` (`email`, `url`, `uuid`, `datetime`); for
  numbers `min`, `max`; for a list `items`; for an object `fields`.
  `enum` replaces the other text rules. `pattern` is RE2 syntax (no
  lookarounds or backreferences). `url` takes http(s) only. Names can't be
  `instanceId` or an object property such as `toString`; nesting stops at 8
  levels. A pattern holds up to 500 characters, and a trigger's patterns up
  to 1000 in all. A value checked against a pattern holds up to 1000
  characters; one check matches up to 10000 in all.
  `null` counts as not sent at every depth: an optional or defaulted field
  inside an `object` or an `items` element included, and it gets its default or
  is absent. Undeclared keys are dropped at every object level whose `fields`
  are declared. A trigger with no inputs passes the payload through untouched;
  an `object` input with no `fields` keeps any keys.
- A trigger needs `http` or at least one schedule; save refuses one with
  neither. A workflow that needs no trigger leaves `trigger` out.
- With `http`, the deployed URL takes that one method. POST, PUT and PATCH read
  a JSON body; GET and DELETE read the query string (no object or list inputs).
  A workflow answers `202 { "instanceId" }`, a function its result; bad inputs
  are `422 { "error", "fields": [{ "path", "message" }] }` (a body that isn't
  JSON `400`), another method `405`.
- The trigger answers at the root of the deployed URL only (`/`, or the root
  of a route the deploy is mounted under, such as `/v1/`). Any other path is
  `404` and starts nothing, so a browser's request for `/favicon.ico` is not a
  second run. `http.path` may be given as `"/"`, its only value for now.
  Without `http` the URL answers `404` to everything but a `POST` send-event
  (the built-in route is POST-only, whatever the trigger's method). A workflow whose method isn't GET also answers `GET ?instanceId=`
  with the run's status. A caller may name the run with `instanceId` (letters,
  digits, `-`, `_`, up to 100).
- The URL is public. Saving writes `handlers/fetch.ts` calling the default
  export of `#awaitstep/trigger` (and `handlers/scheduled.ts` calling
  `runTrigger` while there are schedules): add a token or signature check there.
- `schedules` replace the deploy configuration's `cronTriggers` on every
  deploy. Each schedule's `params` must pass the inputs, unless it has
  `"paramsFrom": "handler"`: then it takes no `params`, and your
  `handlers/scheduled.ts` gives each run its own. The same cron in the
  same timezone can't be listed twice, whatever its `params`: to start several
  runs from one schedule, see "One schedule, a run per item" in
  `references/operate.md`.
- The generated `awaitstep/trigger.ts` (read-only) exports `type Inputs`,
  `readInputs(request)`, `runTrigger(env, params)`, `runInputs(params)` and the
  default handler. Import `type Inputs` to type `event.payload` in a step: a
  workflow step takes `event: WorkflowEvent<Inputs>` (from `#awaitstep/runtime`),
  a function step `event: { payload: Inputs }`. It types the trigger payload,
  not the step's `inputs`.
- A workflow checks every run's payload against the inputs in a first durable
  step, `Check inputs`, defaults filled in, however the run starts: a Call Workflow node,
  `env.WORKFLOW.create` in a handler, the API. A payload that breaks them fails
  the run with `The inputs are not valid (<path>: <problem>)`.

## Runtime block

The canvas writes only what it owns:

```json
{
  "runtime": {
    "provider": "cloudflare",
    "env": [{ "name": "RESEND_API_KEY", "secret": true }],
    "resources": [{ "name": "ORDERS", "kind": "d1", "provider": "cloudflare" }]
  }
}
```

`runtime.env` declares **names and secrecy only**; values live in the dashboard.
It mirrors the workflow's own variables (the `envVars` column; the canvas writes
it on save). Add a handler-only variable to the workflow's variables with
`PATCH /workflows/:id` (`envVars`; see the
[variables reference](https://docs.awaitstep.dev/skills/awaitstep/references/variables.md))
so it has a value in the Worker; a name added only to `runtime.env` gets an
`Env` field but no value and is replaced when the variables are saved. The
generated `Env` includes every workflow variable, every `runtime.env` name and
the declared bindings, even when only a handler reads one; env reads in handler
or project files are not otherwise scanned. The editor type-checks this
interface; `source/check` does not.
`runtime.resources` declares provider resources by name; physical IDs belong to
the deployment connection.

Do **not** put `runtime.files`, `runtime.triggerCode` or `runtime.dependencies`
in a save. Project files own them (`handlers/…`, `package.json`); a stale copy is
dropped on save. Use the files API in `awaitstep-ide`.

## Programmatic builds

1. `GET /nodes` and `GET /workflows/:id/custom-nodes` for the catalog.
2. Build nodes with ids you can predict, names for people, and positions that read.
3. Build edges, then `entryNodeId`.
4. Save, then `POST /source/check`.
5. On `400`, read every `details[].path` and fix it; on `409`, re-read.

`references/examples/` holds complete documents, grouped by action:
`webhook-order.json`, `branch-and-loop.json`, `try-catch.json`,
`parallel-and-wait.json` and `sub-workflow-call.json`. `staircase-layout.json`
and `wave-layout.json` are the same flow in each arrangement: a load group
(parse, read orders) and a report group (summarize, post).

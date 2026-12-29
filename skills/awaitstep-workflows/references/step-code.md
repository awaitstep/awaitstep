# Step code

A step is a small module. The worker imports it and calls its default function
inside a durable step; retries, timeouts and the step boundary are the
platform's, not yours.

## The contract

```ts
export default async function fetch_order({
  env,
  event,
  inputs,
  ctx,
}: {
  env: Env
  event: { payload?: unknown }
  inputs: Record<string, unknown>
  ctx: { attempt: number }
}) {
  // ...
}
```

The parameters, in the order the worker passes them:

| Name     | What it is                                                |
| -------- | --------------------------------------------------------- |
| `env`    | The deployed environment. Secrets and bindings by name.   |
| `event`  | The trigger: `event.payload` is the request/trigger body. |
| `inputs` | Values of upstream steps, keyed by their variable names.  |
| `ctx`    | `ctx.attempt` is the current attempt, 1-indexed.          |

There is no `step`: the code already runs inside a step. Calling `step.do`,
`step.sleep`, `step.sleepUntil` or `step.waitForEvent` is refused on save; give
each its own node.

## Typing the contract

The editor type-checks this module; `source/check`, deploy and a test session do
not (see the IDE skill's
[type checking](https://docs.awaitstep.dev/skills/awaitstep-ide/references/type-checking.md)).

- `env: Env` is the generated ambient interface (the workflow's variables,
  `runtime.env` declarations and bindings). No import is needed; the deploy
  strips the type.
- With a Trigger node, import `type { Inputs } from '#awaitstep/trigger'` and
  type `event` as `WorkflowEvent<Inputs>` (from `#awaitstep/runtime`). Without
  one, `event.payload` has no generated type: declare your own payload type or
  narrow `unknown` before reading fields.
- `inputs` has no generated per-step type. Declare the upstream and container
  values the module reads, e.g. `inputs: { fetch_order: { id: string; total: number } }`;
  the generated call passes the names the module reads.
- `ctx` is always `{ attempt: number }`.

```ts
import type { Inputs } from '#awaitstep/trigger'
import type { WorkflowEvent } from '#awaitstep/runtime'

export default async function send_invoice({
  env,
  event,
  inputs,
}: {
  env: Env
  event: WorkflowEvent<Inputs>
  inputs: { fetch_order: { id: string; total: number } }
}) {
  const orderId = event.payload.orderId
  // ...
}
```

The function must be **named exactly the step's variable name**. That name is
derived from the node's display `name`:

- characters other than `A-Z a-z 0-9 _` become `_`; runs collapse; a trailing
  `_` is dropped; a leading digit gets a `_` prefix;
- it is written in **lowercase** — `Fetch order` becomes `fetch_order` — except a
  name typed as one word of code, such as `fetchOrder`;
- a name that is a runtime global (`fetch`, `Response`, `Date`, …) gets `_node`;
- a duplicate name gets `_2`, `_3`, … in document order.

Still name the node for people, `Fetch order` and never `fetch_order`: the name
is what they read on the canvas and in runs. The function must then be exactly
`fetch_order`. In a workflow whose document has no `nameStyle` the case is kept
(`Fetch_order`): follow the function names it already has. A save whose function name differs answers `400`
with "The function must be named `…`". The variable is also what downstream
steps read, and what `{{…}}` resolves to.

## Validate input in the trigger, not the step

If the artifact takes an HTTP body or a schedule's params, declare each field in
the `trigger` block (`ir.md`) and read the checked values from `event.payload`.
A first step that re-checks types, required fields, emails or ranges duplicates
the trigger, costs a step per request and answers `500` where the trigger
answers `422` with the failing paths. Keep a step for what a rule cannot say
(a non-empty list, a value that depends on another field) and for deriving
values the graph reuses.

## Reading upstream values

Only nodes that run before this one are in `inputs`.

```ts
export default async function notify({
  env,
  inputs,
}: {
  env: Env
  inputs: { fetch_order: { id: string; total: number } }
}) {
  const order = inputs.fetch_order
  const response = await fetch('https://api.example.com/notify', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.NOTIFY_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: order.id, total: order.total }),
  })
  if (!response.ok) throw new Error(`Notify failed: ${response.status}`)
  return { notified: true }
}
```

Equivalent:

```ts
const { fetch_order: order } = inputs
// or, in a body-shaped step, `fetch_order` is destructured for you.
```

**`inputs` holds only what the module reads and the call site can bind.** The
generator passes a name only when the module's text reads it (`inputs.name`, or
a destructure of `inputs`), and only if that node is in scope: ran earlier on
the same path or in the same arm. Dynamic access such as `inputs[name]` is not
traced, so read names literally.

**Steps inside a `try_catch` or `parallel` arm are not in `inputs`
after the block** (nor in a sibling arm, such as `catch`).
Only the container's own variable is: `inputs.<parallel_var>` is an array of
settled results, one `{ status, value }` per arm, in arm-edge order, every entry `{ status, value }` (see `node-data.md`). See
`node-data.md`. A step that reads `inputs.<arm_step>` after the block gets
`undefined` and fails with "Cannot read properties of undefined".

Inside a container the block adds bindings:

- a loop body: `inputs.<itemVar>` (the loop's `itemVar`, default `item`) and
  `inputs.index`; the loop's `indexVar` field does not rename the input;
- a catch arm: `inputs.error`;
- inline code inside those blocks reads the loop's item by its name and the
  error as `err` in a catch arm. It has no index: a body that needs the round's
  number is a module step reading `inputs.index`.

An upstream step named like a binding loses to the binding, by design.

## Inline steps

`data.inline: true` means the code is **statements**, not a module:

```ts
const total = items.reduce((sum, item) => sum + item.price, 0)
```

Inline code runs in the surrounding body, and what it declares stays in scope
for the nodes after it in the same block. A `return` in it leaves the function it lands in: the run,
a loop's body or a parallel's path. So it may return only where nothing runs
after it: the last step of the run (its value is the run's output), or the
last of a parallel's path (the path's value). Anywhere else, and anywhere
straight in a loop's body, a save refuses it. It has no retry, no timeout and no
step boundary, and in a workflow no durability. Use it for small glue; use a
module for work worth retrying or seeing in a run.

Four things about an inline step that a save refuses or that fail silently:

- **It has no value of its own.** Nothing reads `inputs.<inline_step>`. Later
  nodes read the names it declares: `inputs.total` in a module, `total` in
  inline code, `{{inputs.total}}` in a settings field. A loop whose body is inline code only gives no list either, so
  `inputs.<loop>` is `undefined`.
- **It never returns straight in a loop's body.** A round's value is a module
  step's `return`; inline code there only declares names for the steps after it.
- **It declares only names of its own.** Not a node's variable name, and not a
  name the generated code uses: `env`, `event`, `flow`, `step`, `stepArgs`,
  `platform`, in a loop's body `_loop_i`, `_loop_turns`, `_loop_exit`,
  `_results`, `_round`, in a catch arm `err`. The whole list is in
  `validation.md`.
- **It declares at most 500 names at its top level**, and a workflow's inline
  steps 5,000 in all: every node after it can read them. A save refuses more
  (`Inline step "<name>" declares 501 names at its top level, more than the
500 an inline step may. …`). Put a long list in a module step, or in one
  object.

## How many steps: cost

A step node is billed every time it runs, and it is also a journal entry and a
row in the run. Fewer, well-chosen steps are cheaper and read better; the
question is never "how little code", it is "what would a retry rerun".

**Merge when all three hold**

- rerunning the combined work is cheap - reads, lookups, pure computation;
- nothing in it is a side effect you would mind repeating;
- what the rest of the graph needs is returned from the merged step.

Two GETs where the second needs the first's id are one step, not two:

```ts
export default async function load_account({
  env,
  inputs,
}: {
  env: Env
  inputs: { parse: { id: string } }
}) {
  const account = await (await fetch(`${env.CRM_URL}/accounts/${inputs.parse.id}`)).json()
  const seats = await (await fetch(`${env.CRM_URL}/accounts/${account.id}/seats`)).json()
  return { account, seats }
}
```

Three chained `http_request` nodes are three steps; one step with those two
`fetch` calls is one. When every call is a read, prefer the step.

**Keep them apart when any holds**

- a side effect (charge, send, write): a retry repeats it;
- a paid, slow or rate-limited call;
- work whose failure must stop the run before the next thing happens.

`charge_card` and `send_receipt` in one step means a failed send charges the
card again. Two side effects are two steps, and a step that both reads and
sends ends with the send.

**Pure packaging does not need a node.** A step whose only job is to reshape
values for the next node is usually removable: put the object in the
consumer's own expression - `input` on a call node, `body` on an HTTP node - or
return the extra fields from the step that already computed them. One fewer
step, the same graph.

## Returning a value

`return` sets the step's value in the run and for downstream expressions. The
value must be serializable (JSON types). A step that returns nothing has no
value; do not reference it downstream. A returned value is stored and shown in the
run, so never return a secret or an `env` value; read `env` in each step
that needs it.

A step module may import:

```ts
import { helper } from '#app/lib/helper'
import { score } from '#modules/lead-scoring'
```

`#app/` is the workflow project; `#modules/` is the Library. Imports are hoisted
into the generated worker. Prefer `fetch`, `crypto`, `URL`, `Response`,
`TextEncoder` and the other Web APIs. Cloudflare enables `nodejs_compat`, so
some `node:*` modules can work there, but another provider may not provide them;
do not rely on `fs`, `eval` or `new Function`.

The generated modules — `#awaitstep/runtime`, `#awaitstep/workflow`,
`#awaitstep/function`, `#awaitstep/trigger`, `#awaitstep/inputs`,
`#awaitstep/env` and `#awaitstep/cloudflare` — and their exports are listed in
the IDE skill's
[generated modules reference](https://docs.awaitstep.dev/skills/awaitstep-ide/references/generated-modules.md).

## Retries, timeouts and exports

Set these on the node's `data`, not in the code:

```json
{
  "retryLimit": 3,
  "retryDelay": "10 seconds",
  "backoff": "exponential",
  "timeout": "2 minutes",
  "export": true,
  "exportAs": "order"
}
```

- `retryLimit` is the number of retries after the first attempt.
- `backoff` is `exponential`, `linear` or `constant`.
- `timeout` is per attempt, at most `30 minutes` (Cloudflare's default is 10
  minutes). A longer or unreadable timeout is refused on save. To wait longer,
  use `wait_for_event`, or a `while` loop with a `sleep` in its body.
- `export` / `exportAs` put this step's value in a Function's JSON response.
  A workflow ignores them.

## Rules of Workflows

Cloudflare runs the workflow's code again from the top after every sleep, wait
and restart; finished steps answer from their records. So:

- A branch, loop or break `condition` and a loop `collection` may not call
  `Date.now()`, `new Date()` with no argument, `Math.random()` or
  `crypto.randomUUID()`: a save refuses it. Compute the value in a step and test
  its result. `new Date(inputs.date)` is fine.
- Code inside a step may use them: its result is recorded once.
- A step never runs another step inside it. Loops and parallels are plain
  code; each step in them is its own, named per loop round.
- Inline code runs again on a resume, a step's code does not. A value set inside
  a step survives only if the step returns it; inline code that sets an outer
  variable sets it again. Inline code that sends or writes sends again, and a
  non-durable HTTP Request (`durable: false`) asks again and may get a
  different answer: make it a step, or keep the HTTP Request durable (the
  default), when it sends or when later steps go through its result.

Throw on failure. A caught error is a step that succeeded with a value; an
uncaught error is a retry and then a failed run, which is usually what you want.

## When a save is refused

- **"The function must be named …"** — the display name changed, or the
  function does not match. Fix the name (or rename the node) and save again.
- **"Inline steps hold statements, not a module."** — remove `inline` or
  convert the module to statements.
- **"Inline step … returns while more is still to run"** — remove the `return`,
  or make it a module step (always, inside a loop's body).
- **"Inline step … uses `break` or `continue` where no loop is around it"** —
  use an Exit node, or move the step before the paths split (after a join, or
  in a parallel's path, the step runs in a function of its own).
- **"Inline step … declares `x`, which generated code uses"** — rename `x`.
- **"Branch … reads `x` in its … condition, which isn't in scope there"** (or
  a loop's collection, a while or Exit condition) — the value is set later,
  or inside a try, a parallel's path or another branch's path the node is
  outside. Read something earlier on its path; in a catch path the error is
  `err` (`inputs.error` in a step module).
- **"Step … reads `inputs.x`, which isn't in scope where it runs"** — the same
  rule for a step module's inputs.
- **Step code is longer than 250,000 characters** — split it into a project
  helper (`#app/…`) or a Library module.
- **A reference to a downstream step** — expressions and `inputs` only see
  upstream values. Reorder the graph or carry the value through a step.

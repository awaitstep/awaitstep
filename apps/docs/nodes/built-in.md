# Built-in nodes reference

All 12 built-in nodes are available in every AwaitStep workflow. The Trigger node, which the canvas draws above the first node, is not one of them. It sets how a run starts and is described in [Trigger node and handlers](../building-workflows/handlers.md). They cannot be removed or overridden. Their definitions declare four providers (`cloudflare`, `inngest`, `temporal` and `stepfunctions`), but Cloudflare is the only provider shipped.

The generated code on this page is real generator output, trimmed to the lines that matter. A step's label is `Name (id)`, and its code is a module in `steps/<id>.ts`. See [Node types](../concepts/node-types.md) for more on how each node compiles.

---

## step

Run TypeScript inside a durable step.

**Config:**

| Field        | Type      | Required | Default       | Description                                                                                                          |
| ------------ | --------- | -------- | ------------- | -------------------------------------------------------------------------------------------------------------------- |
| `code`       | `code`    | yes      | none          | TypeScript to run. `ctx.attempt` is the current retry count (1-indexed). The return value must be JSON-serializable. |
| `inline`     | `boolean` | no       | `false`       | **Inline (no step)**: emit the code in the surrounding body, with no retries, timeout or durability.                 |
| `retryLimit` | `number`  | no       | `2`           | Max retry attempts. Every step carries this default; Cloudflare's own is 5.                                          |
| `retryDelay` | `string`  | no       | `5 seconds`   | Delay between retries (duration format).                                                                             |
| `backoff`    | `select`  | no       | `exponential` | Backoff strategy: `exponential`, `linear`, `constant`.                                                               |
| `timeout`    | `string`  | no       | none          | Per-attempt timeout (duration format).                                                                               |
| `export`     | `boolean` | no       | `false`       | **Return this value**: put the step's value in a function's response.                                                |
| `exportAs`   | `string`  | no       | node name     | **Response key** for the returned value.                                                                             |

**Output:** whatever the step's code returns.

**Generated code:**

```typescript
// awaitstep/workflow.ts
await flow.step(
  'Send (send)',
  { retries: { limit: 5, delay: '10 seconds', backoff: 'linear' }, timeout: '30 seconds' },
  async (ctx) => {
    await $Send(stepArgs({ env, event, inputs: { Get_user }, ctx }))
  },
)
```

```typescript
// steps/send.ts
export default async function Send({ env, event, inputs, ctx }) {
  const { Get_user } = inputs
  return inputs.Get_user.id
}
```

---

## branch

Conditional routing with several outgoing paths. Conditions are evaluated in order and the first truthy one wins.

**Config:**

| Field      | Type   | Required | Description                                                                                            |
| ---------- | ------ | -------- | ------------------------------------------------------------------------------------------------------ |
| `branches` | `list` | yes      | Ordered paths, each with a `label` and a `condition`. An empty condition on the last path is the else. |

Set the paths in the Branch node's settings. An outgoing edge's label names the path it leads to.

**Output:** none (routes to other nodes).

**Generated code:**

```typescript
if (Fetch_user.plan === 'paid') {
  // "Paid" arm nodes
} else {
  // "Other" arm nodes
}
```

---

## parallel

Run several paths at once. Execution resumes after every path has finished. A path that throws does not stop the others.

**Config:** none. Paths are the outgoing edges from this node.

**Output:** the `Promise.allSettled` array: one `{ status, value }` or `{ status, reason }` entry per path, in the order they were connected.

**Generated code:** each step in a path is a step of its own; `flow.block` tells the run's page where the fan-out began and ended. Paths of inline code only are the same block with no step inside, and run again when the run resumes.

```typescript
const Fan_out = await flow.block('Fan out (c)', async () => {
  return await Promise.allSettled(
    [
      async () => {
        const Notify_Slack = await flow.step('Notify Slack (a)' /* ... */)
        return Notify_Slack
      },
      async () => {
        const Send_email = await flow.step('Send email (b)' /* ... */)
        return Send_email
      },
    ].map((fn) => fn()),
  )
})
```

---

## loop

Repeat a set of steps using one of three loop modes. Nested loops are not supported.

**Config:**

| Field        | Type         | Required | Default   | Description                                |
| ------------ | ------------ | -------- | --------- | ------------------------------------------ |
| `loopType`   | `select`     | yes      | `forEach` | Loop mode: `forEach`, `while`, or `times`. |
| `collection` | `expression` | no       | none      | Array expression for `forEach` mode.       |
| `itemVar`    | `string`     | no       | `item`    | Current item variable name (`forEach`).    |
| `indexVar`   | `string`     | no       | `i`       | Current index variable name (`forEach`).   |
| `condition`  | `expression` | no       | none      | Continue condition for `while` mode.       |
| `count`      | `number`     | no       | `5`       | Iteration count for `times` mode. Min: 1.  |

**Output:** a list with one entry per pass. The entry is the value of the last node in the body that gave one back in that pass, or `null` when none did. Nodes in a path of a branch or a try/catch count too.

**Generated code (forEach):**

```typescript
const Each_order = await flow.block('Each order (lp)', async () => {
  const _results = []
  for (const [_loop_i, item] of Get.orders.entries()) {
    let _round = null
    try {
      const Process = await flow.step(
        `Process (body) [${_loop_i}]`,
        { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
        (ctx) => $Process(stepArgs({ env, event, inputs: { item }, ctx })),
      )
      if (Process !== undefined) _round = Process
    } finally {
      _results.push(_round)
    }
  }
  return _results
})
```

---

## break

Exit a loop early. The node is called **Exit** on the canvas. In a Parallel's path inside a loop it ends that path, and the loop stops once the other paths finish. Outside a loop it ends the run of the surrounding body.

**Config:**

| Field       | Type         | Required | Description                                                      |
| ----------- | ------------ | -------- | ---------------------------------------------------------------- |
| `condition` | `expression` | no       | Breaks only when truthy. Leave empty for an unconditional break. |

**Output:** none.

**Generated code:**

```typescript
if (Check.done) break
```

---

## try_catch

Wrap a group of steps in try/catch/finally error handling.

**Config:** none. Error handling paths are outgoing edges labeled `try`, `catch` or `finally`.

**Output:** none.

**Generated code:**

```typescript
try {
  await flow.step('Risky (risky)' /* ... */)
} catch (err) {
  const Handle = await flow.step(
    'Handle (handle)',
    { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
    (ctx) => $Handle(stepArgs({ env, event, inputs: { error: err }, ctx })),
  )
} finally {
  const Cleanup = await flow.step('Cleanup (clean)' /* ... */)
}
```

A node on the `catch` path reads the error as `inputs.error`.

---

## sleep

Pause execution for a duration. A sleep does not count toward Cloudflare's step limit.

**Config:**

| Field      | Type     | Required | Description                                                                |
| ---------- | -------- | -------- | -------------------------------------------------------------------------- |
| `duration` | `string` | yes      | Duration string (e.g. `30 seconds`, `5 minutes`, `2 hours`). Max 365 days. |

**Output:** none.

**Generated code:**

```typescript
await flow.sleep('Pause (nap)', '5 minutes')
```

---

## sleep_until

Pause execution until a fixed date and time.

**Config:**

| Field       | Type     | Required | Description                                                                                     |
| ----------- | -------- | -------- | ----------------------------------------------------------------------------------------------- |
| `timestamp` | `string` | yes      | ISO 8601 date and time with a time zone, e.g. `2027-01-01T09:00:00Z`. An expression is refused. |

**Output:** none.

**Generated code:**

```typescript
await flow.sleepUntil('Wait until (until)', new Date('2027-01-01T09:00:00Z'))
```

---

## wait_for_event

Pause execution until an external event is received. Send it from a handler with
`sendEvent` from `#awaitstep/workflow`:

```typescript
import { sendEvent } from '#awaitstep/workflow'

// The type is the node's eventType; the wait's value is the event, its `payload` what you send.
await sendEvent(env, instanceId, 'user-approval', { approved: true })
```

`getInstance(env, instanceId)` looks the run up first (`null` when there is none) and its
handle has the same `sendEvent(type, payload)`. `sendEvent` throws `InstanceNotFoundError`
(from `#awaitstep/runtime`) for an unknown id.

From outside, send it through AwaitStep's `POST /api/run/:workflowId` with
`{ "action": "send-event", "instanceId": "…", "type": "user-approval", "payload": { … } }`.
The worker's built-in route answers that body, unless `handlers/fetch.ts`
imports `sendEvent` or `getInstance`: then your handler receives it.

**Config:**

| Field       | Type     | Required | Default    | Description                                                                                         |
| ----------- | -------- | -------- | ---------- | --------------------------------------------------------------------------------------------------- |
| `eventType` | `string` | yes      | none       | Event type identifier. Letters, digits, hyphens and underscores. Max 100 chars.                     |
| `timeout`   | `string` | yes      | `365 days` | Max time to wait (e.g. `24 hours`). Max 365 days. Select the **on-event** and **on-timeout** paths. |

**Output:** the event. `payload` is the payload passed to `sendEvent`.

**Generated code:** the helper `waitForEventOrTimeout` returns a symbol on a timeout instead of rejecting, so the timeout path is a plain `if`.

```typescript
const Wait_for_approval = await waitForEventOrTimeout(flow, 'Wait for approval (wait)', {
  type: 'approval',
  timeout: '24 hours',
})
if (typeof Wait_for_approval === 'symbol') {
  // on-timeout path
} else {
  // on-event path
}
```

---

## http_request

Make an HTTP API call.

**Config:**

| Field         | Type      | Required | Default | Description                                                                                                                                                                                                      |
| ------------- | --------- | -------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `method`      | `select`  | yes      | `GET`   | HTTP method: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`.                                                                                                                                         |
| `url`         | `string`  | yes      | none    | Request URL. Must be a valid URL.                                                                                                                                                                                |
| `queryParams` | `json`    | no       | none    | Query parameters, appended to the URL by the runtime.                                                                                                                                                            |
| `headers`     | `json`    | no       | none    | JSON object of request headers.                                                                                                                                                                                  |
| `body`        | `code`    | no       | none    | Request body as a JS expression. Used for POST, PUT, PATCH. A single object or array literal (`{ id: 1 }`) is sent as JSON with `Content-Type: application/json`; anything else is passed to `fetch` as written. |
| `retryLimit`  | `number`  | no       | `2`     | Max retry attempts. Min: 0. Not used when `durable` is off.                                                                                                                                                      |
| `timeout`     | `string`  | no       | none    | Request timeout (duration format). Not used when `durable` is off.                                                                                                                                               |
| `durable`     | `boolean` | no       | `true`  | **Durable**: run the request inside a step, with retries, a timeout and durability. Off by default in a function.                                                                                                |
| `export`      | `boolean` | no       | `false` | **Return this value**: put the reply in a function's response.                                                                                                                                                   |
| `exportAs`    | `string`  | no       | none    | **Response key** for the returned value.                                                                                                                                                                         |

**Output:** the reply, as the runtime reads it:

- A 2xx reply with a JSON content type is parsed JSON.
- A 2xx reply with any other content type is the text of the body.
- An empty body is `null`.
- A reply that is not 2xx, or no reply, throws an `HttpError` with `status` (0 when there was no reply), `statusText`, `body` (as text, cut at 4096 characters), `method` and `url`. Put the node in a Try / Catch to handle it; the catch path reads `inputs.error.status`.

**Generated code:** by default the node is **durable**: the call is wrapped in a step, so a resumed run gets its response back instead of sending it again. The recorded response shows on the run's page and in the API, so keep tokens and personal data out of what the request returns. A failure is retried, so a request can go out again when its reply is lost. If it isn't safe to send twice (a charge, a webhook), set **Retries** to 0 or send an idempotency key. The key must stay the same on each attempt, so make it in an earlier step, not with `crypto.randomUUID()` in the request.

The durable form:

```typescript
const Fetch_user = await flow.step(
  'Fetch user (h)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  async () =>
    flow.http({
      method: 'POST',
      url: 'https://api.example.com/u',
      headers: { A: 'b' },
      body: { x: 1 },
    }),
)
```

With **Durable** off the node is a plain request with no retries and no timeout. In a workflow it is recorded as an inline call, so it runs again whenever the run's code does:

```typescript
const Fetch_user = await flow.inline('Fetch user (fetch_user)', () =>
  flow.http({ url: 'https://api.example.com/users/1' }),
)
```

---

## sub_workflow

Call another deployed workflow, optionally waiting for it to complete. The node is called **Call Workflow** on the canvas.

**Config:**

| Field               | Type      | Required     | Default     | Description                                                                                   |
| ------------------- | --------- | ------------ | ----------- | --------------------------------------------------------------------------------------------- |
| `target`            | `select`  | no           | `awaitstep` | **Deployed on**: `awaitstep` (picked here) or `cloudflare` (typed names).                     |
| `workflowId`        | `string`  | on AwaitStep | none        | The picked workflow's AwaitStep id.                                                           |
| `inputs`            | `object`  | no           | none        | **Inputs**: one value per input the picked workflow declares. Used over `input` when set.     |
| `input`             | `code`    | no           | none        | **Sent as**: what the workflow starts with, written as an object.                             |
| `waitForCompletion` | `boolean` | no           | `true`      | **Wait for it to finish.** Off, this workflow moves on once it starts.                        |
| `timeout`           | `string`  | no           | `5 minutes` | **Give up after**: then the node fails. A function ignores it.                                |
| `params`            | `json`    | no           | none        | `params.cf`: `scriptName`, `workflowName`, `className` on Cloudflare; `binding`, `retention`. |
| `export`            | `boolean` | no           | `true`      | **Return this value** in a function's response.                                               |
| `exportAs`          | `string`  | no           | none        | **Response key** for the returned value.                                                      |

**Deployed on.** On AwaitStep you pick a workflow from your workspace, or one another workspace of the project shares. A deploy binds it as its newest successful deploy on the same account left it, and is refused with "`<name>` isn't deployed to `<account>`. Deploy it there first." when it isn't live there; a save warns with the same message. On Cloudflare you type the Worker's name (Workers & Pages), the workflow's name (Workflows) and the class the Worker exports. Where the instance's call rules are strict there is no Cloudflare side.

**Inputs.** When the picked workflow's Trigger node declares inputs, the **Input** tab shows one row per input, with its type, a required mark and its default. Each row takes a literal or a `{{ }}` expression; literals are checked against the input's rules. A missing required input, or a name the workflow doesn't take, is flagged. A save warns about these; a deploy is refused when the call leaves out an input the workflow's version live on that account requires. The called workflow checks what it is sent against its Trigger node and fills in defaults, as it does for every run. A run whose inputs break the rules fails before its first step. Switch to **Code** to write the whole input as one expression instead. A workflow that declares no inputs, or one on Cloudflare, keeps the one **Sent as** box: on Cloudflare the call sends that box, whatever the form held.

**Advanced.** `params.cf.binding` renames the variable the code calls it through (only to rename: the default never clashes). `params.cf.retention` is how long Cloudflare keeps its run records.

**Output:** with `waitForCompletion` on, the child's output. With it off, the started instance (`{ instanceId }`).

**Generated code:**

```typescript
const Onboard__instance = await flow.step('Onboard (sub)--create', () =>
  flow.startWorkflow({
    workflow: 'Vx3kPq9aBc2d',
    waitForCompletion: true,
    timeout: '5 minutes',
  }),
)
const Onboard = await flow.awaitWorkflow('Onboard (sub)--await', Onboard__instance.instanceId, {
  workflow: 'Vx3kPq9aBc2d',
  waitForCompletion: true,
  timeout: '5 minutes',
})
```

The wait checks the child's status in a step, then sleeps. It sleeps 5 seconds at first and twice as long each time, up to 5 minutes. A wait of days sleeps longer, so a wait makes about 500 checks at most. When the child completes, its output is the node's value. When it fails, or once **Give up after** has passed since the first check, the node fails in a step named `<label>--await [failed]`. The error is the child's own, or `Gave up after 5 minutes: the workflow it called is still running`. Each check counts toward [Cloudflare's step limit](../concepts/cloudflare-limits.md) and the sleeps don't. A child that ends within a minute costs about 5 steps, a wait of days up to about 500.

The provider's platform adapter maps those calls to its own primitive. On Cloudflare, the generated entry implements them over the workflow and service bindings. <Badge type="warning" text="Cloudflare Only" />

---

## sub_script

Call another deployed function (`kind: 'script'`). The node is called **Call Function** on the canvas. Its **Deployed on** switch works as Call Workflow's: pick a function on AwaitStep, or type a Worker's name on Cloudflare. Its **Inputs** work as Call Workflow's too, filling the JSON body, for a function whose trigger reads one. A function that reads its inputs from the query string takes them in the path.

**Config:**

| Field        | Type      | Required     | Default     | Description                                                                  |
| ------------ | --------- | ------------ | ----------- | ---------------------------------------------------------------------------- |
| `target`     | `select`  | no           | `awaitstep` | **Deployed on**: `awaitstep` (picked here) or `cloudflare` (a typed Worker). |
| `scriptId`   | `string`  | on AwaitStep | none        | The picked function's AwaitStep id.                                          |
| `method`     | `select`  | yes          | `POST`      | HTTP method.                                                                 |
| `url`        | `string`  | yes          | `/`         | **Path**: the path the function sees on the request. A full URL also works.  |
| `headers`    | `json`    | no           | none        | Sent with the request.                                                       |
| `inputs`     | `object`  | no           | none        | One value per input the picked function declares, sent as the JSON body.     |
| `body`       | `code`    | no           | none        | Sent as JSON unless it is text. Used for POST, PUT, PATCH.                   |
| `retryLimit` | `number`  | no           | `2`         | Max retry attempts (in a workflow; in a function it runs inline).            |
| `timeout`    | `string`  | no           | none        | Per-attempt timeout.                                                         |
| `params`     | `json`    | no           | none        | `params.cf.scriptName` (the Worker, on Cloudflare); `params.cf.binding`.     |
| `export`     | `boolean` | no           | `true`      | **Return this value** in a function's response.                              |
| `exportAs`   | `string`  | no           | none        | **Response key** for the returned value.                                     |

**Generated code:**

```typescript
const Pricing = await flow.step(
  'Pricing (call)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  () => flow.callScript({ script: 'Pr1c1ngFn00x', method: 'GET', url: '/quote' }),
)
```

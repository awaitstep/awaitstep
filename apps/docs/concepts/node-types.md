# Node types

AwaitStep ships 12 built-in nodes. In a workflow, a step node is wrapped in `flow.step()` by the compile pipeline, which gives it durable execution, automatic retries and stored output. A step marked **Inline** is not a step, and an HTTP node is wrapped too unless its **Durable** switch is off (in a function it is a plain request unless switched on). The generated module imports `#awaitstep/runtime` and is provider-neutral: even `sub_workflow` and `sub_script` call the runtime's platform adapter, which the provider implements over its own primitives.

The Trigger node is not one of the 12. It is the workflow's `trigger`, not a graph node. See [Trigger node and handlers](../building-workflows/handlers.md).

The samples below are real generator output, trimmed to the lines that matter. Every step's label is `Name (id)`, and its code lives in its own module, `steps/<id>.ts`.

## step

Run TypeScript inside a durable step. The platform retries when the code throws.

| Field        | Type      | Required | Default       | Description                                                                                                           |
| ------------ | --------- | -------- | ------------- | --------------------------------------------------------------------------------------------------------------------- |
| `code`       | `code`    | yes      | none          | TypeScript to run. `ctx.attempt` holds the current attempt (1-indexed). The return value must be JSON-serializable.   |
| `inline`     | `boolean` | no       | `false`       | **Inline (no step)**: emit the code in the surrounding body with no step boundary. No retries, timeout or durability. |
| `retryLimit` | `number`  | no       | `2`           | Max retry attempts.                                                                                                   |
| `retryDelay` | `string`  | no       | `5 seconds`   | Delay between retries.                                                                                                |
| `backoff`    | `select`  | no       | `exponential` | Backoff strategy: `exponential`, `linear`, or `constant`.                                                             |
| `timeout`    | `string`  | no       | none          | Per-attempt timeout (for example `10 minutes`).                                                                       |
| `export`     | `boolean` | no       | `false`       | **Return this value**: put the value in a function's response. Functions only.                                        |
| `exportAs`   | `string`  | no       | node name     | **Response key** for the returned value.                                                                              |

The step's code is a module with a default-exported function named after the step. A step reads upstream values from `inputs`:

```typescript
// steps/send.ts
export default async function Send({ env, event, inputs, ctx }) {
  const { Get_user } = inputs
  return inputs.Get_user.id
}
```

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

A step's code is handed no `step` object. Calling `step.do`, `step.sleep`, `step.sleepUntil` or `step.waitForEvent` from it is refused when you save, because a step does not start another step. Put that work in its own node.

The retry settings are emitted even when you leave them unset: `{ retries: { limit: 2, delay: "5 seconds", backoff: "exponential" } }`.

---

## branch

Route execution to one of several paths. Conditions are evaluated in order and the first truthy one wins.

| Field      | Type   | Required | Description                                                                                            |
| ---------- | ------ | -------- | ------------------------------------------------------------------------------------------------------ |
| `branches` | `list` | yes      | Ordered paths, each with a `label` and a `condition`. An empty condition on the last path is the else. |

Set the paths in the Branch node's settings. An outgoing edge's label only names which path it leads to.

```typescript
if (Fetch_user.plan === 'paid') {
  const Charge_card = await flow.step('Charge card (charge)' /* ... */)
} else {
  await flow.sleep('Pause (nap)', '5 minutes')
}
```

---

## parallel

Run several paths at once. Execution resumes after every path has finished. A path that throws does not stop the others.

| Field    | Type | Required | Description                                  |
| -------- | ---- | -------- | -------------------------------------------- |
| _(none)_ | -    | -        | Paths are the outgoing edges from this node. |

In a workflow each path is a function and each step in it is a step of its own. `flow.block` is not a step: it tells the run's page where the fan-out began and ended. Paths of inline code only are the same block with no step inside, and run again when the run resumes:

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

Repeat a set of steps with `forEach`, `while`, or a fixed count. Nested loops are not supported.

| Field        | Type         | Required | Default   | Description                                           |
| ------------ | ------------ | -------- | --------- | ----------------------------------------------------- |
| `loopType`   | `select`     | yes      | `forEach` | `forEach`, `while`, or `times`.                       |
| `collection` | `expression` | no       | none      | Array to iterate over (`forEach` only).               |
| `itemVar`    | `string`     | no       | `item`    | Variable name for the current item (`forEach` only).  |
| `indexVar`   | `string`     | no       | `i`       | Variable name for the current index (`forEach` only). |
| `condition`  | `expression` | no       | none      | Continue condition (`while` only).                    |
| `count`      | `number`     | no       | `5`       | Number of iterations (`times` only).                  |

**Output:** a list with one entry per pass. The entry is the value of the last node in the body that gave one back in that pass, or `null` when none did. Nodes in a path of a branch or a try/catch count too.

In a workflow a loop with a step, sleep or wait in its body is plain code around them. Each is a step of its own, never one inside another. `flow.block` tells the run's page where the loop began and ended. A loop of inline code only is the same block with no step inside, and runs again when the run resumes. Each body step's label gets the iteration number as a suffix, `Name (id) [0]`, `[1]`, and so on:

```typescript
// forEach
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

A `times` loop uses `for (let _loop_i = 0; _loop_i < 3; _loop_i++)`, and a `while` loop uses `for (let _loop_turns = 1; <condition>; _loop_turns++)` with `_loop_i++` at the end of each pass. A condition or collection may not use `Date.now()`, `new Date()`, `Math.random()` or `crypto.randomUUID()`: they change when Cloudflare replays the run.

---

## break

Exit a loop early, optionally based on a condition. The node is called **Exit** on the canvas. In a Parallel's path inside a loop it ends that path, and the loop stops once the other paths finish. Outside a loop it ends the run of the surrounding body.

| Field       | Type         | Required | Description                                                      |
| ----------- | ------------ | -------- | ---------------------------------------------------------------- |
| `condition` | `expression` | no       | Breaks only when truthy. Leave empty for an unconditional break. |

```typescript
if (Check.done) break
```

---

## try_catch

Wrap a group of steps in try/catch/finally. Connect nodes to the `try`, `catch` and `finally` edges.

| Field    | Type | Required | Description                                                 |
| -------- | ---- | -------- | ----------------------------------------------------------- |
| _(none)_ | -    | -        | Error handling paths are the outgoing edges from this node. |

A node on the `catch` path reads the error as `inputs.error`:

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

```typescript
// steps/handle.ts
export default async function Handle({ env, event, inputs, ctx }) {
  return inputs.error.message
}
```

An HTTP node that gets a non-2xx reply throws an `HttpError`, so a catch path can read `inputs.error.status` and `inputs.error.body`.

---

## sleep

Pause execution for a duration. Workflows only. A sleep does not count toward Cloudflare's step limit.

| Field      | Type     | Required | Description                                                            |
| ---------- | -------- | -------- | ---------------------------------------------------------------------- |
| `duration` | `string` | yes      | Duration string (for example `10 seconds`, `5 minutes`). Max 365 days. |

```typescript
await flow.sleep('Pause (nap)', '5 minutes')
```

---

## sleep_until

Pause execution until a fixed date and time. Workflows only.

| Field       | Type     | Required | Description                                                                                            |
| ----------- | -------- | -------- | ------------------------------------------------------------------------------------------------------ |
| `timestamp` | `string` | yes      | ISO 8601 date and time with a time zone, for example `2027-01-01T09:00:00Z`. An expression is refused. |

```typescript
await flow.sleepUntil('Wait until (until)', new Date('2027-01-01T09:00:00Z'))
```

---

## wait_for_event

Pause execution until an event is sent to this workflow instance. Workflows only.

| Field       | Type     | Required | Default    | Description                                                                                        |
| ----------- | -------- | -------- | ---------- | -------------------------------------------------------------------------------------------------- |
| `eventType` | `string` | yes      | none       | Event type. Letters, digits, `-` and `_`, up to 100 characters.                                    |
| `timeout`   | `string` | yes      | `365 days` | Max wait (for example `24 hours`). Max 365 days. Select the **on-event** and **on-timeout** paths. |

The helper `waitForEventOrTimeout` runs the wait inside a `try...catch`, returns the event, and returns a symbol instead of rejecting when the wait times out. Only a timeout is handled this way: any other error is thrown as it came.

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

To send the event, see [Built-in nodes](../nodes/built-in.md#wait-for-event).

---

## http_request

Make an HTTP request.

| Field         | Type      | Required | Default | Description                                                                                           |
| ------------- | --------- | -------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `method`      | `select`  | yes      | `GET`   | HTTP method.                                                                                          |
| `url`         | `string`  | yes      | none    | Request URL. Must be a valid URL.                                                                     |
| `queryParams` | `json`    | no       | none    | Query parameters, appended to the URL by the runtime.                                                 |
| `headers`     | `json`    | no       | none    | JSON object of request headers.                                                                       |
| `body`        | `code`    | no       | none    | Request body. Used for POST, PUT, PATCH.                                                              |
| `retryLimit`  | `number`  | no       | `2`     | Max retry attempts. Not used when `durable` is off.                                                   |
| `timeout`     | `string`  | no       | none    | Request timeout. Not used when `durable` is off.                                                      |
| `durable`     | `boolean` | no       | `true`  | **Durable**: run the request inside a step, with retries and a timeout. Off by default in a function. |
| `export`      | `boolean` | no       | `false` | **Return this value**: put the reply in a function's response.                                        |
| `exportAs`    | `string`  | no       | none    | **Response key** for the returned value.                                                              |

**Output:** the reply, read by the runtime:

- A 2xx reply with a JSON content type is parsed JSON.
- A 2xx reply with any other content type is the text of the body.
- An empty body is `null`.
- A reply that is not 2xx, or no reply at all, throws an `HttpError` with `status` (0 when there was no reply), `statusText`, `body` (as text, cut at 4096 characters), `method` and `url`. Put the node in a Try / Catch to handle it; the catch path reads `inputs.error.status`.

By default an HTTP node is **durable**: the call is wrapped in a step. That buys retries, a timeout and, in a workflow, a result that survives a restart, so a resumed run doesn't send it again. The response must fit Cloudflare's 1 MiB limit for a step's result.

The recorded response shows on the run's page and in the API, so keep tokens and personal data out of what the request returns. A failure is retried, so a request can go out again when its reply is lost. If it isn't safe to send twice (a charge, a webhook), set **Retries** to 0 or send an idempotency key. The key must stay the same on each attempt, so make it in an earlier step, not with `crypto.randomUUID()` in the request.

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

With **Durable** off it is a plain request: no retries and no timeout. In a workflow it is recorded as an inline call, so it runs again whenever the run's code does (after a sleep, a wait or a retry):

```typescript
const Fetch_user = await flow.inline('Fetch user (fetch_user)', () =>
  flow.http({ url: 'https://api.example.com/users/1' }),
)
```

In a function the node is plain unless its **Durable** switch is on, as a function never resumes. The plain form is `await flow.http({ ... })` with no wrapper. A body that is a single object or array literal is sent as JSON with `Content-Type: application/json`; any other body is passed as written.

In a function, a node is part of the response only when its **Return this value** switch is on (or its name starts with `EXPORT_`). A step and an HTTP call start with it off; a sub-workflow and a sub-script start with it on.

---

## sub_workflow

Call another deployed workflow, optionally waiting for it to finish. The node is called **Call Workflow** on the canvas.

| Field               | Type      | Required     | Default     | Description                                                                                   |
| ------------------- | --------- | ------------ | ----------- | --------------------------------------------------------------------------------------------- |
| `target`            | `select`  | no           | `awaitstep` | **Deployed on**: `awaitstep` (picked here) or `cloudflare` (typed names).                     |
| `workflowId`        | `string`  | on AwaitStep | none        | The picked workflow's AwaitStep id.                                                           |
| `input`             | `code`    | no           | none        | **Sent as**: what the workflow starts with, written as an object.                             |
| `waitForCompletion` | `boolean` | no           | `true`      | **Wait for it to finish.** Off, this workflow moves on once it starts.                        |
| `timeout`           | `string`  | no           | `5 minutes` | **Give up after**: then the node fails. A function ignores it.                                |
| `params`            | `json`    | no           | none        | `params.cf`: `scriptName`, `workflowName`, `className` on Cloudflare; `binding`, `retention`. |
| `export`            | `boolean` | no           | `true`      | **Return this value** in a function's response.                                               |
| `exportAs`          | `string`  | no           | none        | **Response key** for the returned value.                                                      |

**Deployed on.** On AwaitStep you pick a workflow from your workspace, or one another workspace of the project shares. A deploy binds it as its newest successful deploy on the same account left it, and is refused with "`<name>` isn't deployed to `<account>`. Deploy it there first." when it isn't live there; a save warns with the same message. On Cloudflare you type the Worker's name (Workers & Pages), the workflow's name (Workflows) and the class the Worker exports. Where the instance's call rules are strict there is no Cloudflare side.

**Advanced.** `params.cf.binding` renames the variable the code calls it through (only to rename: the default never clashes). `params.cf.retention` is how long Cloudflare keeps its run records.

**Value:** with `waitForCompletion` on, the child's output. With it off, the started instance (`{ instanceId }`). In a function the call is always fire-and-forget: it hides the Waiting tab and ignores its settings, and the value is the instance handle.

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

The wait checks the child's status in a step, then sleeps. It sleeps 5 seconds at first and twice as long each time, up to 5 minutes. A wait of days sleeps longer, so a wait makes about 500 checks at most. When the child completes, its output is the node's value. When it fails, or once **Give up after** has passed since the first check, the node fails in a step named `<label>--await [failed]`. The error is the child's own, or `Gave up after 5 minutes: the workflow it called is still running`. Each check counts toward [Cloudflare's step limit](./cloudflare-limits.md) and the sleeps don't. A child that ends within a minute costs about 5 steps, a wait of days up to about 500.

---

## sub_script

Call another deployed function (`kind: 'script'`). The node is called **Call Function** on the canvas. Its **Deployed on** switch works as Call Workflow's: pick a function on AwaitStep, or type a Worker's name on Cloudflare.

| Field        | Type      | Required     | Default     | Description                                                                  |
| ------------ | --------- | ------------ | ----------- | ---------------------------------------------------------------------------- |
| `target`     | `select`  | no           | `awaitstep` | **Deployed on**: `awaitstep` (picked here) or `cloudflare` (a typed Worker). |
| `scriptId`   | `string`  | on AwaitStep | none        | The picked function's AwaitStep id.                                          |
| `method`     | `select`  | yes          | `POST`      | HTTP method.                                                                 |
| `url`        | `string`  | yes          | `/`         | **Path**: the path the function sees on the request. A full URL also works.  |
| `headers`    | `json`    | no           | none        | Sent with the request.                                                       |
| `body`       | `code`    | no           | none        | Sent as JSON unless it is text. Used for POST, PUT, PATCH.                   |
| `retryLimit` | `number`  | no           | `2`         | Max retry attempts (in a workflow; in a function it runs inline).            |
| `timeout`    | `string`  | no           | none        | Per-attempt timeout.                                                         |
| `params`     | `json`    | no           | none        | `params.cf.scriptName` (the Worker, on Cloudflare); `params.cf.binding`.     |
| `export`     | `boolean` | no           | `true`      | **Return this value** in a function's response.                              |
| `exportAs`   | `string`  | no           | none        | **Response key** for the returned value.                                     |

```typescript
const Pricing = await flow.step(
  'Pricing (call)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  () => flow.callScript({ script: 'Pr1c1ngFn00x', method: 'GET', url: '/quote' }),
)
```

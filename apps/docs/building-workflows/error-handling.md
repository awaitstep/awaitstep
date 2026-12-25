---
title: Error handling
---

# Error handling

## How errors work by default

When a step throws an error, the platform retries it according to the step's retry settings. After it runs out of retries, the error propagates up. If it reaches the top of the workflow, the run is marked `errored` and stops. See [Run lifecycle](../concepts/run-lifecycle.md).

## Configuring retries on a step

Retry settings exist on **Step**, durable **HTTP**, **Call Function** (in a workflow) and registry nodes. Branch, Loop, Parallel, Sleep, Wait for Event and Try / Catch take none. Open the node's settings and set the fields on its **Retries** tab:

| Field       | Default       | Description                                   |
| ----------- | ------------- | --------------------------------------------- |
| Retries     | 2             | Maximum number of retry attempts, at most 100 |
| Retry delay | `5 seconds`   | Delay between retries                         |
| Backoff     | `exponential` | `exponential`, `linear`, or `constant`        |
| Timeout     | none          | Maximum duration of a single attempt          |

### Generated retry config

The retry settings are always emitted, even when you leave them unset. The step's code lives in `steps/<id>.ts`:

```typescript
const Fetch_data = await flow.step(
  'Fetch Data (fetch_data)',
  { retries: { limit: 3, delay: '5 seconds', backoff: 'exponential' }, timeout: '30 seconds' },
  (ctx) => $Fetch_data(stepArgs({ env, event, inputs: {}, ctx })),
)
```

### HTTP nodes

An HTTP node is **Durable** by default: the request runs inside a step, with retries and a timeout. Its response is kept as the step's result, read or not, so it must fit Cloudflare's 1 MiB limit for a step's result. The recorded response shows on the run's page and in the API, so keep tokens and personal data out of what the request returns. A failure is retried, so a request can go out again when its reply is lost. If it isn't safe to send twice (a charge, a webhook), set **Retries** to 0 or send an idempotency key. The key must stay the same on each attempt, so make it in an earlier step, not with `crypto.randomUUID()` in the request. Turn **Durable** off for a response larger than 1 MiB. The request is then not a step: it has no retries and no timeout, and runs again whenever the run's code does.

A reply that is not 2xx, or no reply at all, throws an `HttpError` with `status`, `statusText`, `body`, `method` and `url`. See [Node types](../concepts/node-types.md#http-request).

## Try / Catch node

The **Try / Catch** node wraps a set of steps in a `try / catch / finally` block. Use it to handle an error without stopping the workflow.

### Structure

| Path    | Description                                           |
| ------- | ----------------------------------------------------- |
| try     | Steps to attempt                                      |
| catch   | Steps to run if a step in the try path throws         |
| finally | Steps that always run, whether or not something threw |

### Generated code

```typescript
try {
  const Charge_card = await flow.step(/* Charge card (charge) */)
} catch (err) {
  const Refund = await flow.step(
    'Refund (refund)',
    { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
    (ctx) => $Refund(stepArgs({ env, event, inputs: { error: err }, ctx })),
  )
} finally {
  const Release_lock = await flow.step(/* Release lock (release) */)
}
```

A step on the catch path reads the error as `inputs.error`:

```typescript
// steps/refund.ts
export default async function Refund({ env, event, inputs, ctx }) {
  return { reason: inputs.error.message }
}
```

:::tip
The Try / Catch node has no output. On the catch path, read the error as `inputs.error` in a step's code, or as <code v-pre>{{inputs.error.message}}</code> in a settings field. After a failed HTTP node, `inputs.error.status` and `inputs.error.body` are set.
:::

## NonRetryableError

Some errors should not be retried. A 400 reply means the request is invalid and retrying will not help. Cloudflare's `NonRetryableError` skips the remaining attempts and fails the step at once.

AwaitStep does not add an import for it to a step module. Import it in the step's file yourself. The editor's type hints declare it under `cloudflare:workers`, and AwaitStep's own generated platform module imports it from `cloudflare:workflows`. Which specifier resolves in your deployed step has not been confirmed.

```typescript
// steps/call_api.ts
import { NonRetryableError } from 'cloudflare:workflows'

export default async function Call_api({ env, event, inputs, ctx }) {
  const res = await fetch('https://api.example.com/submit', { method: 'POST' })
  if (res.status === 400) {
    throw new NonRetryableError('Invalid request')
  }
  if (!res.ok) throw new Error(`Server error: ${res.status}`)
  return await res.json()
}
```

## Error propagation summary

| Scenario                        | Behavior                                                      |
| ------------------------------- | ------------------------------------------------------------- |
| Step throws a retryable error   | The platform retries up to the retry limit                    |
| Step throws `NonRetryableError` | Fails at once, with no retries                                |
| Step exhausts its retries       | The error propagates to the parent (Try / Catch or the top)   |
| Catch path throws               | The error propagates to the next outer Try / Catch or the top |
| Uncaught error at the top       | The run is marked `errored`                                   |

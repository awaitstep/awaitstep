---
title: Sequential steps
---

# Sequential steps

The most common workflow pattern is a series of steps that run one after another. Each step can read the values the steps before it returned.

## How it works

Steps run in the order the edges connect them. A Step node becomes a `flow.step()` call in a provider-neutral module. Sleep, Sleep Until and Wait for Event use their own calls, and Branch, Loop and the other control-flow nodes become plain control flow around the steps. A durable HTTP node is a step too, and a step marked **Inline** emits no step at all. See [Node types](../concepts/node-types.md) for each node's output.

If a step throws, the platform retries it as the step's retry settings say. When it runs out of retries, the workflow stops and the run is marked `errored`. On Cloudflare, the adapter wraps the module in a `WorkflowEntrypoint` class. <Badge type="warning" text="Cloudflare Only" />

Code shows each step as its own file, `steps/<id>.ts`.

## Example: look up a user and email them

The workflow has two steps:

1. **Get user** reads `userId` from the trigger payload and returns the user.
2. **Send email** uses the user from step 1.

### Canvas nodes

| Order | Node name  | Node type | Key config                                                    |
| ----- | ---------- | --------- | ------------------------------------------------------------- |
| 1     | Get user   | Step      | Code that returns `{ id, email }`                             |
| 2     | Send email | Resend    | Action: Send Email, To: <code v-pre>{{get_user.email}}</code> |

### Generated code

Step 1 reads the payload from `event`:

```typescript
// steps/get_user.ts
export default async function get_user({ env, event, inputs, ctx }) {
  const userId = event.payload?.userId
  if (!userId) throw new Error('userId is required')
  return { id: userId, email: `user-${userId}@example.com` }
}
```

The workflow calls each step module. Because **Send email** reads `get_user`, step 1 is stored in a variable and passed in as an input:

```typescript
// awaitstep/workflow.ts
const get_user = await flow.step(
  'Get user (get_user)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  (ctx) => $get_user(stepArgs({ env, event, inputs: {}, ctx })),
)

await flow.step(
  'Send email (send_email)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  async (ctx) => {
    await $send_email(stepArgs({ env, event, inputs: { get_user }, ctx }))
  },
)
```

A Resend node's code comes from its registry template, not from your workflow. Its fields include **From**, **To**, **Subject** and **HTML Body**, and it reads its key from the `RESEND_API_KEY` variable.

## Key points

- Steps run one at a time. The second step does not start until the first completes.
- A step's return value is stored in a variable named after the step's display name, in lowercase with spaces turned into `_`. A step named **Validate Input** is `validate_input`, and a step named **Get user** is `get_user`. A name typed as one word of code, such as `fetchOrder`, stays as it is. A workflow made before lowercase names keeps the case you typed. Two steps with the same name get `_2`, `_3` and so on.
- A step reads an upstream value as `inputs.<Name>`, for example `inputs.get_user.email`. A step whose value nothing reads is emitted without a variable.
- If a step fails after its retries, the workflow stops and the run is marked `errored`. Put the step in a [Try / Catch](./error-handling.md#try-catch-node) to handle the error.
- AwaitStep sets no limit on the number of steps. Cloudflare limits the steps in one instance, and sleeps do not count. See [Cloudflare limits](../concepts/cloudflare-limits.md).

## Adding retries to a step

Open the step's settings on the canvas, or select the step in Code's **Steps** list, and on the **Retries** tab set **Retries**, **Retry delay**, **Backoff** and optionally **Timeout**. The defaults are a limit of 2, a delay of `5 seconds` and `exponential` backoff, and they are emitted even when you leave them unset. The timeout applies to each attempt: Cloudflare's default is 10 minutes, and AwaitStep refuses one over 30 minutes. To wait longer, use **Wait for Event**, or check in a loop with a **Sleep**.

```typescript
const my_step = await flow.step(
  'My step (my_step)',
  { retries: { limit: 3, delay: '10 seconds', backoff: 'linear' }, timeout: '30 seconds' },
  (ctx) => $my_step(stepArgs({ env, event, inputs: {}, ctx })),
)
```

Retry settings exist on Step, durable HTTP, Call Function and registry nodes. See [Error handling](./error-handling.md).

## Inline steps

A step normally runs as a durable step: retried, timed out and saved by the runtime. Turn on **Run inline** on the **Retries** tab of the node's settings on the canvas, in the step's details in Code, or in Code's **Add** dialog to run it in the workflow's body instead. It has no retries, timeout or durability, and adds no step to the run.

An inline step has no value of its own. Later nodes read the names it declares at its top level instead:

```typescript
// an inline step
const total = inputs.get_order.items.length
const message = `Order has ${total} items`
```

A later step's code reads `inputs.message`. A settings field reads it as <code v-pre>{{inputs.message}}</code>. See [Expressions](./expressions.md).

## Reading the trigger payload

A step reads the payload the run was started with as `event.payload`:

```typescript
// steps/read_order.ts
export default async function read_order({ env, event, inputs, ctx }) {
  return { orderId: event.payload?.orderId }
}
```

Settings fields can read it too, with <code v-pre>{{event.payload.orderId}}</code>. See [Expressions](./expressions.md).

---
title: Sub-Workflows
---

# Sub-Workflows

The **Sub-Workflow** node spawns a separate deployed workflow as a child of the current one. This lets you compose large workflows from smaller, reusable pieces.

## When to use sub-workflows

- A workflow has grown too large and should be split into logical units.
- The same sequence of steps is reused across multiple parent workflows.
- You want the child to have its own retry settings and run history. With **Wait for Completion** on, a failed or terminated child still fails the parent unless you wrap the node in a Try/Catch. With it off, the parent does not see the child's failure.
- A step sequence needs its own retry configuration and versioning lifecycle.

## Configuration

| Field               | Required | Description                                                                    |
| ------------------- | -------- | ------------------------------------------------------------------------------ |
| Workflow            | Yes      | The target workflow's AwaitStep id or deployed name.                           |
| Export name         | No       | Provider export name, where the provider has one (Cloudflare: class name).     |
| Input               | No       | The params passed to the child, written as an object literal.                  |
| Wait for Completion | No       | Whether to pause the parent until the child finishes. On by default.           |
| Timeout             | No       | Defaults to `5 minutes`. See the note below.                                   |
| Provider params     | No       | Provider-scoped settings, e.g. `{ "cf": { "binding": "ORDER_FULFILLMENT" } }`. |

The **Timeout** value is passed along with the call, but nothing in the generated code stops the wait when it passes. Do not rely on it to end a wait.

The canvas warns "Select a workflow to deploy" when **Workflow** is empty.

The node is provider-neutral. The generated code calls the runtime's platform
adapter (`flow.startWorkflow`, `flow.workflowStatus`); the provider decides how
to start the child and read its status.

### Cloudflare specifics

On Cloudflare the adapter derives a workflow binding from the **export name**
(`OrderFulfillment` → `ORDER_FULFILLMENT`) unless `params.cf.binding` names it
explicitly.

**Workflow** names the target's Worker. For an AwaitStep workflow that is
`awaitstep-<id>`, and its Cloudflare workflow has the same name, so renaming
the target doesn't change it. For a workflow outside AwaitStep, name the Worker
that holds it; its Cloudflare workflow must be named after the export name in
kebab case (`VendorPayments` → `Vendor-Payments`).

## Generated code

### With `waitForCompletion: true` (default)

```typescript
const Order__instance = await flow.step('Order (s)--create', () =>
  flow.startWorkflow({
    workflow: 'order-fulfillment',
    exportName: 'OrderFulfillment',
    input: { id: 1 },
    waitForCompletion: true,
  }),
)

const Order = await flow.step(
  'Order (s)--await',
  { retries: { limit: 60, delay: '5 seconds', backoff: 'linear' } },
  async () => {
    const status = await flow.workflowStatus(Order__instance.instanceId, {
      workflow: 'order-fulfillment',
      exportName: 'OrderFulfillment',
      input: { id: 1 },
      waitForCompletion: true,
    })
    if (status.status === 'complete' || status.status === 'succeeded') return status.output
    if (
      status.status === 'errored' ||
      status.status === 'failed' ||
      status.status === 'terminated' ||
      status.status === 'cancelled'
    ) {
      throw new Error(status.error?.message ?? 'Sub-workflow failed')
    }
    throw new Error('Still running')
  },
)
```

The second step polls the child. It retries up to 60 times with a 5-second delay and linear backoff, and it throws "Still running" until the child is done. Cloudflare's platform adapter throws a `NonRetryableError` when the child has errored or been terminated, so the parent's step fails at once and the child is not polled again.

### With `waitForCompletion: false`

```typescript
const Order__instance = await flow.step('Order (s)--create', () =>
  flow.startWorkflow({
    workflow: 'order-fulfillment',
    exportName: 'OrderFulfillment',
    input: { id: 1 },
    waitForCompletion: false,
  }),
)
```

The parent continues immediately after creating the child instance, and the node's value is `{ instanceId }`. Use this for fire-and-forget scenarios.

## Wrangler bindings <Badge type="warning" text="Cloudflare Only" />

AwaitStep automatically generates the full Cloudflare Workflow binding in `wrangler.json` at deploy time. For a sub-workflow with class name `OrderFulfillment`, where the **Workflow** field holds `awaitstep-abc123`, the generated binding is:

```json
{
  "workflows": [
    { "binding": "WORKFLOW", "name": "parent-workflow", "class_name": "ParentWorkflow" },
    {
      "binding": "ORDER_FULFILLMENT",
      "name": "Order-Fulfillment",
      "class_name": "OrderFulfillment",
      "script_name": "awaitstep-abc123"
    }
  ]
}
```

:::info
`script_name` is whatever you entered in the **Workflow** field. Deploy the child before the parent: Cloudflare binds to a worker that exists. AwaitStep does not check this itself.
:::

## Passing data in and out

### Input to the child

Set the **Input** field to an object literal:

```javascript
{ orderId: Fetch_order.id, amount: Fetch_order.total }
```

The child receives it as its params, which it reads as `event.payload`.

### Output from the child

When **Wait for Completion** is on, the node's value is the output Cloudflare reports for the child. A workflow generated by AwaitStep has a `run` function with no return statement, so a child built on the canvas has no output to read. A step after the node reads the value as `inputs.Order`.

## Error handling

With **Wait for Completion** on, a child that errors or is terminated makes the parent's polling step throw a `NonRetryableError`, and the parent fails. Wrap the sub-workflow node in a **Try/Catch** node if you want to handle a failed child. With it off, the parent does not wait and does not see the child's failure.

## Calls that loop back

A workflow that starts itself would start a new run with every run, and each of those would start another.

- **A node that names its own workflow is refused.** A save warns about it, and a deploy, a test session and a local run refuse it, with `This calls "X", which is the one it is in`.
- **A chain may be five calls deep.** A calls B, B calls C, and so on: the fifth workflow in a row may still call a sixth, and the sixth may call nothing. Its Call Workflow node fails with `Workflow "X" was not started: this run is already 5 calls deep`, and is not retried. This is what stops two workflows that call each other, which nothing checks when you deploy.

To keep the count, a run that a Call Workflow node started has `_depth` and a number at the end of its instance id, for example `0b6c…_depth2`. A function has no run id, so a Call Function node sends the count in the `x-awaitstep-call-depth` header, and a function that starts a workflow counts on from it. A function called from outside AwaitStep starts its own chain.

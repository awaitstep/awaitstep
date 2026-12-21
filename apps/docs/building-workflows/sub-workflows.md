---
title: Call Workflow
---

# Call Workflow

The **Call Workflow** node starts a separate deployed workflow as a child of the current one. This lets you compose large workflows from smaller, reusable pieces.

## When to use sub-workflows

- A workflow has grown too large and should be split into logical units.
- The same sequence of steps is reused across multiple parent workflows.
- You want the child to have its own retry settings and run history. With **Wait for Completion** on, a failed or terminated child still fails the parent unless you wrap the node in a Try/Catch. With it off, the parent does not see the child's failure.
- A step sequence needs its own retry configuration and versioning lifecycle.

## Configuration

The node's **Workflow** tab says where the workflow it calls is deployed. The other tabs open once it names one.

**On AwaitStep** (the default): pick a workflow from this workspace, or one another workspace of the project shares. Each entry shows where it comes from and the accounts it is live on. Once picked, the line under the picker says which version is live where, with a link that opens it. The node stores the workflow's id, so renaming the target changes nothing.

**On Cloudflare**: a workflow deployed outside AwaitStep. Enter the **Worker name** (Workers & Pages), the **Workflow name** (Workflows) and the **Class name** the Worker exports. All three are needed. A Worker or workflow name AwaitStep deployed is refused here: pick it On AwaitStep instead. Where the instance's call rules are strict (Managed Cloud), there is no Cloudflare side.

| Tab      | Field                 | Description                                                     |
| -------- | --------------------- | --------------------------------------------------------------- |
| Workflow | Deployed on           | On AwaitStep or On Cloudflare.                                  |
| Input    | Sent as               | What the workflow starts with, written as an object.            |
| Waiting  | Wait for it to finish | Off, this workflow moves on once it starts. On by default.      |
| Waiting  | Give up after         | Defaults to `5 minutes`. Then the node fails.                   |
| Advanced | Binding               | Renames the variable the code calls it through. Only to rename. |
| Advanced | Retention             | How long Cloudflare keeps its run records.                      |

A function can't sleep, so it never waits: in a function the Waiting tab is hidden, and the node's value is the started run, `{ instanceId }`.

The node is provider-neutral. The generated code calls the runtime's platform
adapter (`flow.startWorkflow`, `flow.awaitWorkflow`); the provider decides how
to start the child and read its status.

### Deploying

A workflow picked on AwaitStep is bound as its newest successful deploy on the account you deploy to. Deploy it there first: otherwise the deploy is refused with "`<name>` isn't deployed to `<account>`. Deploy it there first." A save warns with the same message, or with "`<name>` isn't deployed yet" when it is live nowhere.

## Generated code

### With `waitForCompletion: true` (default)

```typescript
const Order__instance = await flow.step('Order (s)--create', () =>
  flow.startWorkflow({
    workflow: 'Vx3kPq9aBc2d',
    input: { id: 1 },
    waitForCompletion: true,
    timeout: '5 minutes',
  }),
)

const Order = await flow.awaitWorkflow('Order (s)--await', Order__instance.instanceId, {
  workflow: 'Vx3kPq9aBc2d',
  input: { id: 1 },
  waitForCompletion: true,
  timeout: '5 minutes',
})
```

The wait checks the child's status in a step, then sleeps: 5 seconds at first and twice as long each time, up to 5 minutes (longer for a wait of days, so a wait makes about 500 checks at most). When the child completes, its output is the node's value. When it fails, or once **Give up after** has passed since the first check, the node fails in a step named `<label>--await [failed]`, with the child's error or `Gave up after 5 minutes: the workflow it called is still running`. Each check counts toward [Cloudflare's step limit](../concepts/cloudflare-limits.md) and the sleeps don't: a child that ends within a minute costs about 5 steps, a wait of days up to about 500.

### With `waitForCompletion: false`

```typescript
const Order = await flow.step('Order (s)--create', () =>
  flow.startWorkflow({
    workflow: 'Vx3kPq9aBc2d',
    input: { id: 1 },
    waitForCompletion: false,
  }),
)
```

The parent continues immediately after creating the child instance, and the node's value is `{ instanceId }`. Use this for fire-and-forget scenarios.

A node's value is declared only when something reads it. When nothing reads `Order`, the step is written without `const` but still returns the instance, so the run shows it, and a waiting call keeps `Order__instance` but drops `const Order =`. The same goes for a step, an HTTP Request, a Call Function and a custom node. A Parallel nothing reads builds no list of its paths' values.

## Wrangler bindings <Badge type="warning" text="Cloudflare Only" />

AwaitStep writes the Cloudflare Workflow binding into `wrangler.json` at deploy time. For a workflow picked on AwaitStep (id `Vx3kPq9aBc2d`, whose live deploy exports `OrderFulfillment`), the binding is named after its id, so two calls never clash:

```json
{
  "workflows": [
    { "binding": "WORKFLOW", "name": "awaitstep-parent", "class_name": "ParentWorkflow" },
    {
      "binding": "AWAITSTEP_WF_Vx3kPq9aBc2d",
      "name": "awaitstep-vx3kpq9abc2d",
      "class_name": "OrderFulfillment",
      "script_name": "awaitstep-vx3kpq9abc2d"
    }
  ]
}
```

On the Cloudflare side the binding comes from the class name (`ChargeCard` → `CHARGE_CARD`), with the Worker and workflow names you entered. **Binding** under Advanced renames either.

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

With **Wait for Completion** on, a child that errors or is terminated makes the parent's polling step throw a `NonRetryableError`, and the parent fails. Wrap the Call Workflow node in a **Try/Catch** node if you want to handle a failed child. With it off, the parent does not wait and does not see the child's failure.

## Calls that loop back

A workflow that starts itself would start a new run with every run, and each of those would start another.

- **A node that names its own workflow is refused.** A save warns about it, and a deploy, a test session and a local run refuse it, with `This calls "X", which is the one it is in`.
- **A chain may be five calls deep.** A calls B, B calls C, and so on: the fifth workflow in a row may still call a sixth, and the sixth may call nothing. Its Call Workflow node fails with `Workflow "X" was not started: this run is already 5 calls deep`, and is not retried. This is what stops two workflows that call each other, which nothing checks when you deploy.

To keep the count, a run that a Call Workflow node started has `_depth` and a number at the end of its instance id, for example `0b6c…_depth2`. A function has no run id, so a Call Function node sends the count in the `x-awaitstep-call-depth` header, and a function that starts a workflow counts on from it. A function called from outside AwaitStep starts its own chain.

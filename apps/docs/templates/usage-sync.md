---
title: Usage sync to Stripe
---

# Usage sync to Stripe

This template collects usage records, posts each one to a Stripe billing meter, then posts a summary to Slack. It is built to run from a cron trigger. It is in the **Billing** tab of the [template picker](./index.md#pick-a-template).

## The graph

```mermaid
flowchart TD
  A[collect_usage] --> B[each_customer]
  B -->|body| C[report_usage]
  B -->|then| D[post_summary]
```

## What each node does

| Node            | Type         | What it does                                                                                                                                       |
| --------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `collect_usage` | Step         | Returns `{ records }`. Each record has an `id`, a `customerId` and a `quantity`. The template returns one placeholder record.                      |
| `each_customer` | Loop         | A `forEach` over the records, with `record` as the item. The `body` path runs for each one. The `then` path runs after the loop ends.              |
| `report_usage`  | HTTP Request | Posts to `https://api.stripe.com/v1/billing/meter_events` with `Authorization: Bearer ${env.STRIPE_SECRET_KEY}`. The event name is `api_requests`. |
| `post_summary`  | Slack        | Sends "Usage synced for N customers" to `#billing`.                                                                                                |

## What to fill in

- Replace the placeholder record in `collect_usage` with a read of each customer's usage since the last run.
- Give each record an `id` that is stable for the customer and the period. Stripe drops a repeated identifier, so a retried run does not bill twice.
- Change `event_name` in the request body from `api_requests` to your meter's event name.
- Change the Slack channel if you do not use `#billing`.
- Install the Slack node if your organization does not have it. See [Marketplace](../nodes/marketplace.md).

## Variables

| Name                | Read by                                |
| ------------------- | -------------------------------------- |
| `STRIPE_SECRET_KEY` | `report_usage`                         |
| `SLACK_BOT_TOKEN`   | `post_summary`, through the Slack node |

Set them in **⋮ → Environment variables…** or at a higher level, as secrets. See [Secrets and variables](../building-workflows/secrets.md).

## Run it

The template reads no payload, so it can start from a schedule. Schedules are set per account on the workflow's Deploy page, under **Settings**, **Scheduling**, **Schedules**. The cron handler is `handlers/scheduled.ts`. A new one is an empty stub, so write the call that starts the workflow in it:

```typescript
import { startWorkflow } from '#awaitstep/workflow'
import type { ScheduledContext } from '#awaitstep/runtime'

export default async function ({ env }: ScheduledContext<Env>): Promise<void> {
  await startWorkflow(env, {})
}
```

This handler is an example for you to adapt. It is not part of the template. See [Triggering](../building-workflows/triggering.md).

To run it once by hand, click **Run** in the workflow's header, or use an API key:

```bash
curl -X POST https://run.awaitstep.dev/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey"
```

An empty body runs with no params. See [Triggers](../api/triggers.md). Self-hosted, the address is `<your address>/api/run/<workflow-id>`.

## Generated code

The generated workflow, trimmed. The loop is one step with its body inside. The HTTP node is not durable, so it runs inside the loop's step.

```typescript
// awaitstep/workflow.ts
const collect_usage = await flow.step(
  'collect_usage (collect_usage)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  (ctx) => $collect_usage(stepArgs({ env, event, inputs: {}, ctx })),
)

await flow.step('each_customer (each_customer)', async (ctx) => {
  let _output // the last value a body step returned
  for (const record of collect_usage.records) {
    const report_usage = await flow.inline('report_usage (report_usage)', () =>
      flow.http({
        method: 'POST',
        url: 'https://api.stripe.com/v1/billing/meter_events',
        /* headers, body */
      }),
    )
  }
  return _output
})

const post_summary = await flow.step('post_summary (post_summary)', () =>
  $post_summary({ env, inputs: { collect_usage } }),
)
```

See [Loops](../building-workflows/loops.md) and [Node Types](../concepts/node-types.md#loop).

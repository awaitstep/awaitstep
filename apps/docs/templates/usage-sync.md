---
title: Usage sync to Stripe
---

# Usage sync to Stripe

This template collects usage records, posts each one to a Stripe billing meter, then posts a summary to Slack. It is built to run from a schedule. It is in the **Billing** tab of the [template picker](./index.md#pick-a-template).

## The graph

```mermaid
flowchart TD
  A[collect_usage] --> B[each_customer]
  B -->|body| C[report_usage]
  B -->|then| D[post_summary]
```

## What each node does

| Node            | Type         | What it does                                                                                                                                                         |
| --------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `collect_usage` | Step         | Returns `{ records }`. Each record has an `id`, a `customerId` and a `quantity`. The template returns one placeholder record.                                        |
| `each_customer` | Loop         | A `forEach` over the records, with `record` as the item. The `body` path runs for each one. The `then` path runs after the loop ends.                                |
| `report_usage`  | HTTP Request | Posts to `https://api.stripe.com/v1/billing/meter_events` with <code v-pre>Authorization: Bearer {{env.STRIPE_SECRET_KEY}}</code>. The event name is `api_requests`. |
| `post_summary`  | Slack        | Sends "Usage synced for N customers" to `#billing`.                                                                                                                  |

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

Set them with **Variables** in the editor, or at a higher level, as secrets. See [Secrets and variables](../building-workflows/secrets.md).

## Run it

The template reads no payload, so it can start from a schedule. Add one on the Trigger node's **Schedule** tab, for example `0 2 * * *` for every night at 02:00, pick its timezone, save and deploy. Saving writes `handlers/scheduled.ts`, which starts the run for each fire. See [Schedules](../deploying/schedules.md). To try it before you deploy, use **Start schedule** in a [test session](../building-workflows/testing.md#schedules).

To run it once by hand, click **Run** in the workflow's header, or use an access key:

```bash
curl -X POST http://localhost:8080/api/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey"
```

An empty body runs with no params. See [Triggers](../api/triggers.md). Self-hosted, the address is `<your address>/api/run/<workflow-id>`.

## Generated code

The generated workflow, trimmed. The HTTP node is durable, so each customer's request is a step of its own, sent once, retried on its own and named per round. Each customer is one step, so a run's step limit caps how many it reports; see [Cloudflare limits](../concepts/cloudflare-limits.md). Nothing reads the loop's value, so it keeps no list of the responses.

```typescript
// awaitstep/workflow.ts
const collect_usage = await flow.step(
  'collect_usage (collect_usage)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  (ctx) => $collect_usage(stepArgs({ env, event, inputs: {}, ctx })),
)

await flow.block('each_customer (each_customer)', async () => {
  for (const [_loop_i, record] of collect_usage.records.entries()) {
    await flow.step(
      `report_usage (report_usage) [${_loop_i}]`,
      { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
      async () =>
        flow.http({
          method: 'POST',
          url: 'https://api.stripe.com/v1/billing/meter_events',
          /* headers, body */
        }),
    )
  }
})

const post_summary = await flow.step('post_summary (post_summary)', () =>
  $post_summary({ env, inputs: { collect_usage } }),
)
```

See [Loops](../building-workflows/loops.md) and [Node types](../concepts/node-types.md#loop).

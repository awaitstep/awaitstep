# Cloudflare limits

Workflows deployed by AwaitStep run on Cloudflare Workflows, so Cloudflare's limits apply to them. Cloudflare changes these limits from time to time. This page lists the ones that matter most when you design a workflow, and checks them against [Cloudflare's Workflows limits page](https://developers.cloudflare.com/workflows/reference/limits/). Check that page for the current values and for anything not listed here.

AwaitStep does not set or check any of these numbers itself. A limit that is hit shows up as an error on the run.

## Core limits

| Limit                       | Value                                                                   | Notes                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Steps per workflow instance | 1,024 on Workers Free. On Workers Paid, 10,000 by default, up to 25,000 | Sleeps do not count. The Paid ceiling is set in the worker's `limits`.                                 |
| Step result size            | 1 MiB                                                                   | Applies to a step's returned value (not to streams).                                                   |
| Event payload size          | 1 MiB                                                                   | The payload a run starts with, and an event sent to a waiting run.                                     |
| State kept per instance     | 100 MB on Workers Free, 1 GB on Workers Paid                            | Includes the stored output of every step.                                                              |
| Sleep duration              | 365 days                                                                | The longest a `sleep` can last.                                                                        |
| Wait for event timeout      | 1 second to 365 days                                                    |                                                                                                        |
| Wall time per step          | Unlimited                                                               | A step is bound by Cloudflare's CPU time limit, not by elapsed time.                                   |
| Step timeout                | 30 minutes in AwaitStep (Cloudflare's default is 10 minutes)            | A longer timeout is refused on save. Wait longer with Wait for Event, or check in a loop with a Sleep. |
| Concurrent instances        | 50,000 on Workers Paid                                                  | Instances that are waiting or paused do not count.                                                     |
| New instances per second    | 300 per account, 100 per workflow on Workers Paid                       |                                                                                                        |

CPU time per step is the Workers CPU limit. See [Cloudflare's Workers limits](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) for the current figure. A deploy setting, **CPU limit (ms)**, sets the limit per invocation for a deployment.

## Steps

Every `flow.step` becomes one Cloudflare step. A step node is one step. A Loop or Parallel with steps inside is no step itself: each body or path step counts, so a loop over N items takes about N steps. A Loop or Parallel of inline code only takes no step. Cloudflare does not count sleeps (`sleep` and `sleep_until`) toward the step limit. A Call Workflow node that waits for its child takes one step to start it and one per status check. That is about 6 for a child that ends within a minute, up to about 500 for a wait of days.

To process a long list without using a step for each item, do the work for a batch of items inside one step. Step code is a module, so it can loop and use `Promise.all` itself:

```typescript
// steps/process_items.ts
export default async function Process_items({ env, event, inputs, ctx }) {
  // processItem is your own function, for example imported from a project file with #app/
  const items: { id: string }[] = inputs.Get_items.items
  const results = []
  for (let i = 0; i < items.length; i += 10) {
    const batch = items.slice(i, i + 10)
    results.push(...(await Promise.all(batch.map((item) => processItem(item)))))
  }
  return { processed: results.length }
}
```

A sub-workflow is another option: each child run is its own instance with its own step budget.

## Time

Cloudflare does not cap the wall time of a workflow step, but a step must stay inside the CPU limit. When AwaitStep calls a function, it waits 30 seconds for the answer. See AwaitStep's limits below.

To wait for something slow, do not hold a step open:

1. **Use a webhook.** Start the external job in one step, then add a `wait_for_event` node to wait for its callback.
2. **Use a sleep.** Start the job, sleep for a while with a `sleep` node, then check the result in the next step.
3. **Use a sub-workflow.** Offload the long-running part to a child workflow.

## Payload size

The 1 MiB limits apply to a step's returned value and to event payloads. If a step produces more, store the data in KV, R2 or D1 and return a reference:

```typescript
// steps/save_document.ts
export default async function Save_document({ env, event, inputs, ctx }) {
  const key = `docs/${crypto.randomUUID()}`
  await env.BUCKET.put(key, inputs.Build_document.text)
  return { documentKey: key }
}
```

`env.BUCKET` is detected as an R2 binding. See [Deploy pipeline](./deploy-pipeline.md#binding-detection).

## Concurrency

Cloudflare allows up to 50,000 running instances on Workers Paid. Instances that are waiting (asleep, waiting for an event or between retries) or paused do not count, so a very large number of instances can sleep at once. If you expect a burst of new runs, spread the starts out, or rate-limit the code that starts them.

## Functions

A Function runs its whole graph in one Worker invocation, so [Cloudflare's Workers limits](https://developers.cloudflare.com/workers/platform/limits/) apply to the run as a whole, not to each step. The step, state and sleep limits above do not apply: a Function stores no state and cannot sleep.

| Limit                             | Value                                                                      |
| --------------------------------- | -------------------------------------------------------------------------- |
| CPU time per run                  | 10 ms on Workers Free. On Workers Paid, 30 seconds by default, up to 5 min |
| External calls per run            | 50 on Workers Free, 10,000 on Workers Paid                                 |
| Outgoing connections open at once | 6                                                                          |
| Memory                            | 128 MB                                                                     |
| Run time on a schedule            | 15 minutes                                                                 |
| Run time called at its own URL    | No limit while the caller stays connected                                  |

Waiting on a call is not CPU time, so a few API calls use milliseconds of CPU even when they take seconds. A run called through `POST /run` gets 30 seconds (see below). A Function's retries last seconds, not hours: when they run out, the run fails and the next call starts again from the top. Only calls made through AwaitStep (`POST /run`, the dashboard) are listed under Runs; scheduled runs and calls to the Function's own URL are not.

## AwaitStep's own limits

These are set by AwaitStep, not by Cloudflare.

| Limit                                            | Value                                                                             |
| ------------------------------------------------ | --------------------------------------------------------------------------------- |
| Run params sent to `POST /workflows/:id/trigger` | 100 KB                                                                            |
| Body sent to `POST /run/:id`                     | 100 KB                                                                            |
| Wait for a function to answer                    | 30 seconds, then `504`                                                            |
| Function answer kept on a run                    | The first 100 KB of the body                                                      |
| Write requests                                   | 30 per minute per user                                                            |
| Instance retention                               | 7 days for finished and failed instances unless you set it, up to your plan's cap |
| Steps recorded per run                           | 50,000                                                                            |
| Step output stored per run                       | 1 MB in all; one step's output is cut past 64 KB when shown                       |
| Retries in a function's steps                    | At most 10 attempts, and at most 30 seconds for any pause or timeout              |
| CPU limit (ms)                                   | A deploy setting. Unset uses Cloudflare's default                                 |

Past the step and output limits, the run keeps going, but the extra steps are not recorded on the run page.

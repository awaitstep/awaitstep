# Moving a Cloudflare Workflow onto AwaitStep

For a Worker that already runs a `WorkflowEntrypoint`. Moving it is a rebuild:
nothing imports the class. Read its code and wrangler config, build the graph,
prove it, then switch over. A Worker without a Workflow is in
[Porting an existing Worker](https://docs.awaitstep.dev/skills/awaitstep-functions/references/porting-a-worker.md).

Each `WorkflowEntrypoint` class becomes its own AwaitStep workflow, deployed as
a new Worker beside the old one.

## What becomes what

| In the Worker                                                | In AwaitStep                                                                                                    |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `step.do(name, config, fn)`                                  | A step node (or a registry node for a known service). Retries and timeout go in the node's `config`             |
| `step.sleep`, `step.sleepUntil`                              | `sleep`, `sleep_until`                                                                                          |
| `step.waitForEvent`                                          | `wait_for_event`, with an arm for the timeout                                                                   |
| `if`, `for`, `Promise.all`, `try` around steps               | `branch`, `loop`, `parallel`, `try_catch`                                                                       |
| Code between steps                                           | Inside a step. An inline step only for cheap code that gives the same answer when it is replayed                |
| What `run()` returns                                         | A top-level inline step that ends with `return { … }`                                                           |
| The payload type                                             | `trigger.inputs`; steps read `event.payload` as `Inputs`                                                        |
| A `fetch` handler that calls `create`                        | `trigger.http`, or `handlers/fetch.ts` when it does more                                                        |
| `triggers.crons`, or `schedules` on the workflow's own entry | `trigger.schedules`                                                                                             |
| A `scheduled` handler that starts many runs (`createBatch`)  | "One schedule, a run per item" in `references/operate.md`                                                       |
| `retention` on each `create`                                 | Instance retention in the deploy settings, for all runs (7 days when unset). The user sets it in the dashboard  |
| `vars` and secrets                                           | The workflow's own variables. The user enters secret values                                                     |
| KV, D1, R2, queue and Hyperdrive bindings                    | Bindings with the same names, mapped to the **same** resource IDs in the deploy settings (`awaitstep-bindings`) |
| Shared files and private packages                            | Library modules (`awaitstep-modules`). Public npm packages go in `package.json`                                 |
| `compatibility_date`, flags, routes                          | The deploy settings                                                                                             |
| Durable Objects                                              | No binding kind for them. Keep them in the old Worker and call it through a service binding                     |

Keep the old step names: they make the runs of both easy to compare.

## Look for these first

- A `step.do` inside a helper or a `.map()` is still a step. Draw it as a node
  in a `loop` or `parallel`.
- A step's result must be JSON and under about 1 MiB. Write a larger one to R2
  or KV and return its key.
- `event.schedule` (`cron`, `scheduledTime`) is there only for a run that
  Cloudflare's own workflow schedule started. A step that reads it needs the time
  as an input: set `"paramsFrom": "handler"` on the schedule and pass it from
  `handlers/scheduled.ts` (`references/operate.md`).
- Another Worker that starts the workflow through its binding keeps starting the
  **old** one until its config names the new one. List these callers for the user.

## Prove it

1. `source/check`, then a test session (`references/verify.md`). KV, D1, R2 and
   Queues are emulated there and start empty: the session does not read the live
   data. Hyperdrive connects to the real database the person sets for it in the
   dashboard; the session is refused until they do. Workers AI, Vectorize,
   Browser and service bindings are not emulated, so a step that uses one can
   fail there and still be right.
2. Prove those steps with a real run: the user deploys the version **without
   its schedule**, then starts one run from the dashboard. It uses the live
   resources, so choose an input that is safe to write twice.
3. Compare its steps and output with a run of the old workflow.

## Switch over

Both Workers read and write the same KV, database and queues. While both have a
schedule, every item is handled twice: two emails, two rows. So, in this order,
each step the user's to approve:

1. Set `"triggers": { "crons": [] }` in the **old** Worker's wrangler config and
   deploy it. Deleting the key is not enough: wrangler then leaves the crons that
   are live. Check on the Worker's Triggers page that none are left.
   `crons` does not reach a schedule in the `schedules` of the workflow's own
   entry (under `workflows` or `exports`), which starts runs without a
   `scheduled` handler. Wrangler refuses an empty list there, so delete the key
   and deploy. Cloudflare does not document whether that removes the live
   schedule: the user checks in the Cloudflare dashboard that the workflow has
   none left before step 3.
2. Wait 15 minutes. Cloudflare can take that long to apply a cron change, so the
   old cron may still fire. A tick that falls in the gap is skipped: pick a quiet
   time, or start that run by hand afterwards.
3. Add the schedule to the new workflow and deploy it.
4. Point other callers, and any route or custom domain, at the new one.
5. Let the old runs end. Runs in progress do not move, and one that sleeps or
   waits can take days. Send events to the Worker that has the run.
6. Remove the old Worker only when none of its runs are left.

To go back, take the schedule off the new workflow and deploy it, wait the same
15 minutes, then put the old cron back.

A queue has one consumer Worker at a time: remove the old consumer before
deploying a handler for the same queue.

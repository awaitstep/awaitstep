---
title: Move a Cloudflare Workflow to a visual editor
description: Have Claude Code rebuild your WorkflowEntrypoint class as an AwaitStep workflow on your own Cloudflare account, then switch over without double runs.
date: 2026-12-27
order: 1
draft: true
---

This guide is for you if a Worker of yours runs a `WorkflowEntrypoint` today. You ask Claude Code to rebuild it in AwaitStep, deploy it beside the old one and then switch over.

The workflow still runs on Cloudflare Workflows, in your own account. What changes is how you work on it. Cloudflare's dashboard can [draw your code as a diagram](https://developers.cloudflare.com/workflows/build/visualizer/). In AwaitStep you also edit the workflow on that canvas, or in code, and you deploy and roll back from the same place.

There is no import button. Claude reads your code and builds the workflow again, so plan time to check its work.

<!-- VIDEO: 60 to 90 second clip goes here -->

<!-- BEFORE THIS SHIPS: the example is a simplified version of a real scraper that was moved. The generic version was built and checked on a local instance. It won't be deployed (Frank, 2026-12-27), so nothing here may say it was. The prompt in step 1 still has to be run on 2.1.0. -->

## What you need

- An AwaitStep instance with your Cloudflare account and Claude Code connected: [Install AwaitStep](/guides/self-host-docker-claude-code). Give Claude Code **Full access** to one workspace.
- Your Worker's code and its Wrangler config on your computer.
- The right to deploy the old Worker, for the switch at the end.

## The example: a listings scraper

The example is a simplified version of a real Worker that we moved. The real one now runs on Cloudflare from AwaitStep. We rebuilt and checked the simple version for this guide, but didn't deploy it. Every hour, a cron starts one run for each listings page that is due. A run then:

1. scrapes the page with Browser Rendering and drops the listings it has seen before, using KV;
2. fetches the details of the new ones and cleans them up with Workers AI;
3. saves them to Postgres through Hyperdrive and marks them as seen.

Shortened, the old code looks like this:

```ts
export class ListingsScraper extends WorkflowEntrypoint<Env, Target> {
  async run(event: WorkflowEvent<Target>, step: WorkflowStep) {
    const target = event.payload

    const fresh = await step.do(
      'scrape listings',
      { retries: { limit: 2, delay: '30 seconds' }, timeout: '5 minutes' },
      async () => {
        const listings = await scrapeListings(this.env.BROWSER, target)
        return onlyUnseen(this.env.KV_SEEN, target.id, listings)
      },
    )
    if (fresh.length === 0) return

    const details = await step.do(
      'fetch details',
      { retries: { limit: 2, delay: '2 minutes' }, timeout: '25 minutes' },
      () => fetchDetails(this.env.BROWSER, this.env.AI, fresh),
    )

    // No retries: a second insert would save everything twice.
    await step.do(
      'save listings',
      { retries: { limit: 0, delay: '1 second' }, timeout: '5 minutes' },
      async () => {
        const db = this.env.HYPERDRIVE.connectionString
        const links = await insertListings(db, details)
        await markSeen(this.env.KV_SEEN, target.id, links)
      },
    )
  }
}

export default {
  async scheduled(_controller, env) {
    const hour = new Date().getUTCHours()
    const due = targets.filter((target) => target.hours.includes(hour))
    await env.SCRAPER.createBatch(due.map((target) => ({ params: target })))
  },
} satisfies ExportedHandler<Env>
```

## 1. Ask Claude to move it

Start `claude` in your Worker's folder and paste this:

```text
Move the Cloudflare Workflow in this folder to AwaitStep.
First list what you found:
steps, schedules, bindings, variables and callers.
Keep the step names, retries and timeouts.
Check it, but don't test or deploy it yet.
Tell me what doesn't move.
```

AwaitStep gives Claude its instructions for this move over the connection, so you don't have to explain how. Each `WorkflowEntrypoint` class becomes a workflow of its own.

This is what your code turns into:

| In your Worker                          | In AwaitStep                                           |
| --------------------------------------- | ------------------------------------------------------ |
| `step.do`                               | A **Step** node, with its retries and timeout          |
| `step.sleep`, `step.sleepUntil`         | **Sleep**, **Sleep Until**                             |
| `step.waitForEvent`                     | **Wait for Event**, with a path for the timeout        |
| `if`, `for`, `Promise.all`, `try`       | **Branch**, **Loop**, **Parallel**, **Try / Catch**    |
| Crons                                   | Schedules on the **Trigger** node                      |
| `createBatch` in a `scheduled` handler  | `handlers/scheduled.ts`, which starts a run for each   |
| Your own files, such as `src/scrape.ts` | A module in the **Library**                            |
| KV, D1, R2, Browser, AI, Hyperdrive     | Bindings with the same names, using the same resources |
| Variables and secrets                   | The workflow's variables. You type the secret values   |

## 2. Read what Claude built

Open the workflow in AwaitStep and click **Open editor**. This is the example:

![The scraper on the canvas: a trigger, scrape listings, a branch called anything new, fetch details, save listings and mark seen](/guides/listings-scraper-canvas.webp)

Go through yours next to the old code. These are the places to look:

**Early returns became paths.** `if (fresh.length === 0) return` is now the branch **anything new?**. The path for nothing new is empty, so the run ends there.

**One step became two.** The old code saved the listings and marked them as seen in one step without retries. Now only **save listings** goes without them. If **mark seen** fails, it's tried again and nothing is saved twice.

**The helpers are in the Library.** A step imports them, so its own code stays short:

```ts
import { onlyUnseen, scrapeListings } from '#modules/listings'
import type { Target } from '#modules/listings'
import type { WorkflowEvent } from '#awaitstep/runtime'

export default async function scrape_listings({
  env,
  event,
}: {
  env: Env
  event: WorkflowEvent<Target>
}) {
  const target = event.payload
  const listings = await scrapeListings(env.BROWSER, target)
  return { fresh: await onlyUnseen(env.KV_SEEN, target.id, listings) }
}
```

**The dispatcher is a file.** `handlers/scheduled.ts` picks the pages that are due and starts a run for each:

```ts
import { runTrigger } from '#awaitstep/trigger'
import type { ScheduledContext } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'
import { targets } from '#modules/listings'

export default async function ({ env, scheduledTime }: ScheduledContext<Env>) {
  const hour = new Date(scheduledTime).getUTCHours()
  const due = targets.filter((target) => target.hours.includes(hour))
  const runs = await Promise.allSettled(due.map((target) => runTrigger(env, target)))

  const failed = runs.filter((run) => run.status === 'rejected')
  if (failed.length > 0) {
    throw new Error(`${failed.length} of ${due.length} runs did not start`)
  }
}
```

**Inline steps read results differently.** A normal step gets earlier results through `inputs`, such as `inputs.fetch_details`. An inline step uses the name alone: `fetch_details`. When we moved the real Worker, one step got this wrong and the check didn't catch it. The first full run did.

### The code it compiles to

Every save turns the canvas into TypeScript, and that is what gets deployed to your account. This is the workflow above:

```ts
export default defineWorkflow<Env>({
  id: 'Listings_scraper',
  async run(flow) {
    const env = flow.env
    const event = flow.event
    const scrape_listings = await flow.step(
      'scrape listings (scrape_listings)',
      { retries: { limit: 2, delay: '30 seconds', backoff: 'exponential' }, timeout: '5 minutes' },
      (ctx) => $scrape_listings(stepArgs({ env, event, inputs: {}, ctx })),
    )

    if (scrape_listings.fresh.length > 0) {
      const fetch_details = await flow.step(
        'fetch details (fetch_details)',
        {
          retries: { limit: 2, delay: '2 minutes', backoff: 'exponential' },
          timeout: '25 minutes',
        },
        (ctx) => $fetch_details(stepArgs({ env, event, inputs: { scrape_listings }, ctx })),
      )
      const save_listings = await flow.step(
        'save listings (save_listings)',
        { retries: { limit: 0, delay: '5 seconds' }, timeout: '5 minutes' },
        (ctx) => $save_listings(stepArgs({ env, event, inputs: { fetch_details }, ctx })),
      )
      await flow.step(
        'mark seen (mark_seen)',
        { retries: { limit: 2, delay: '10 seconds', backoff: 'exponential' }, timeout: '1 minute' },
        (ctx) => $mark_seen(stepArgs({ env, event, inputs: { save_listings }, ctx })),
      )
    }
  },
})
```

Each node is one `flow.step`, with the retries and timeout you see on the canvas. The branch is a plain `if`. The code of each step is in a file of its own.

To read yours, open the **Code** view and click **Files**. Then open **Generated**, `awaitstep`, `workflow.ts`. The file is read-only, because the canvas writes it again on every save. Review it the way you'd review any other code.

If your workflow has secrets, type their values yourself in its variables. Don't paste them into the chat.

## 3. Test what can be tested

Click **Test workflow** in the editor, or ask Claude to test it. A test deploys nothing. KV, D1, R2 and queues are copies that start empty, so your live data there is safe. Calls to other services are real.

Some things don't work in a test: Browser Rendering, Workers AI, Vectorize and service bindings. Hyperdrive needs a test database that you choose. A scraper like this one needs Browser Rendering in its first step, so a test can't get past it. You'd test it with one real run, in step 5.

## 4. Deploy it without its schedule

With two live schedules, every page is scraped twice. So leave the new one off for now:

```text
Take the schedule off the new workflow and remember it for later.
Use the resource IDs from my Wrangler config for the bindings.
Then deploy it.
```

The new workflow gets a Worker of its own, with a name that starts with `awaitstep-`. The old Worker keeps running.

If your old Worker reads from a queue, remove it as the consumer before you deploy the new one. A queue has one consumer at a time.

## 5. Start one run by hand

On the workflow's page, click **Run** and give it one real payload. Both versions use your live data, so choose one that is safe.

For a scraper like this one, that means a page the old Worker won't scrape within the hour. Both share the list of seen listings, so whichever runs first saves the new ones and the other finds nothing. Compare the run with an earlier one of the old Worker, not with one a minute later.

Open the run from the **Runs** tab. Check each step's output and how often it was tried. Then look at the rows it saved.

## 6. Switch over

Do this in order, at a quiet time:

1. **Stop the old schedule.** Set `"triggers": { "crons": [] }` in the old Worker's Wrangler config and deploy it. Deleting the `crons` line isn't enough, because [Cloudflare then keeps the live ones](https://developers.cloudflare.com/workers/configuration/cron-triggers/). If your workflow has its own `schedules` in that config, delete that key too. Then check in the Cloudflare dashboard that neither the Worker nor the workflow has a schedule left. If one is still there, don't turn on the new one yet.
2. **Wait 15 minutes.** Cloudflare can take that long to apply it.
3. **Add the schedule to the new workflow** and deploy it. If a scheduled run fell in the gap, start it by hand.
4. **Point everything else at the new one:** routes, domains and other Workers that start it through a binding. The new workflow has no public address until you add one on the Deploy page.
5. **Let the old runs finish.** They don't move. One that sleeps or waits can take days, and its events must still go to the old Worker.
6. **Remove the old Worker** when none of its runs are left.

No schedule? Start at point 4.

**To go back,** take the schedule off the new workflow and deploy it. Wait 15 minutes, then put the old one back.

## What doesn't move

- **Durable Objects** stay in the old Worker. Your workflow can call that Worker through a service binding, so don't remove it.
- **Large results.** A step can return about 1 MiB. Write anything larger to R2 or KV and return its key.
- **Runs and their history** stay with the old Worker.
- **Retention per run.** If you set `retention` in `create` or `createBatch`, choose one setting for all runs under **Instance retention** on the Deploy page.

## If something goes wrong

- **The deploy says a binding isn't mapped.** Give Claude the resource ID from your Wrangler config, or fill it in under **Bindings** in AwaitStep.
- **Everything happens twice.** A schedule or another Worker still starts the old one.
- **Claude says a permission is missing.** Connect again from `/mcp` and pick **Full access** on the workspace.
- **The deploy fails.** See [Deploy failures](https://docs.awaitstep.dev/troubleshooting/deploy-failures).

---
title: Move a Cloudflare Workflow to a visual editor
description: Have Claude Code rebuild your WorkflowEntrypoint class as an AwaitStep workflow on your own Cloudflare account, then switch over without double runs.
date: 2026-12-27
order: 1
topic: Cloudflare Workflows
thumb: /guides/listings-scraper-canvas.webp
draft: false
---

Your workflow still runs on Cloudflare Workflows. What changes is how you work on it. Cloudflare's dashboard can [draw your code as a diagram](https://developers.cloudflare.com/workflows/build/visualizer/). In AwaitStep you also edit it there, or in code.

<!-- VIDEO: 60 to 90 second clip goes here -->

<!-- The example is a simplified version of a real scraper that was moved. It won't be deployed (Frank, 2026-12-27), so nothing here may say it was. QA, 2026-12-28, on 2.1.0 built from its tag: works up to the deploy. Not checked: step 6, step 7 and the real Claude Code program. Add `updated` once those are done. -->

## What you need

- AwaitStep with your Cloudflare account and Claude Code connected: [Install AwaitStep](/guides/self-host-docker-claude-code). Give Claude Code **Full access** to one workspace.
- Your Worker's code and its Wrangler config on your computer.
- The right to deploy the old Worker, for the switch at the end.

## The example

We moved a real scraper and made a simple version of it for this guide. We built and checked that version, but didn't deploy it. Every hour, a cron starts a run for each listings page that is due. A run then:

1. scrapes the page and drops the listings it has seen before;
2. fetches the details of the new ones;
3. saves them to Postgres and marks them as seen.

This is the old code, shortened:

<!-- code: Old Worker -->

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

Claude gets its instructions for the move from AwaitStep. This is what your code turns into:

| In your Worker                          | In AwaitStep                                                                |
| --------------------------------------- | --------------------------------------------------------------------------- |
| `step.do`                               | A **Step** node, with its retries and timeout                               |
| `step.sleep`, `step.sleepUntil`         | **Sleep**, **Sleep Until**                                                  |
| `step.waitForEvent`                     | **Wait for Event**, with a path for the timeout                             |
| `if`, `for`, `Promise.all`, `try`       | **Branch**, **Loop**, **Parallel**, **Try / Catch**                         |
| Crons                                   | Schedules on the **Trigger** node                                           |
| `createBatch` in a `scheduled` handler  | `handlers/scheduled.ts`, which starts a run for each                        |
| Your own files, such as `src/scrape.ts` | A file in the workflow, or a **Library** module if several workflows use it |
| KV, D1, R2, Browser, AI, Hyperdrive     | Bindings with the same names, using the same resources                      |
| Variables and secrets                   | The workflow's variables. You type the secret values                        |

## 2. Compare the canvas with your code

Open the workflow in AwaitStep and click **Open editor**. This is our example:

![The scraper on the canvas: a trigger, scrape listings, a branch called anything new, fetch details, save listings and mark seen](/guides/listings-scraper-canvas.webp)

Three things are different from the old code:

- **An early return is now a path.** `if (fresh.length === 0) return` became the branch **anything new?**. Its empty path ends the run.
- **We split one step.** Saving and marking as seen were one step without retries. Now **mark seen** can be tried again without saving twice. Our prompt keeps your steps as they are, so ask Claude if you want a split like this.
- **The cron handler is a file.** `handlers/scheduled.ts` picks the pages that are due and starts a run for each.

> **Check your inline steps.** A normal step reads earlier results through `inputs`, such as `inputs.fetch_details`. An inline step uses the name alone: `fetch_details`. The check doesn't always catch a mix-up. In our move, only the first full run did.

## 3. Review the generated code

Every save turns the canvas into TypeScript, and that is what gets deployed to your account. Our example becomes this:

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

Each node is one `flow.step`, with its retries and timeout. The branch is a plain `if`. The code of each step is in a file of its own.

To read yours, open the **Code** view and click **Files**. Then open **Generated**, `awaitstep`, `workflow.ts`. The file is read-only, because the canvas writes it again on every save.

> **Careful: secrets.** Type their values yourself, in the workflow's variables. Don't paste them into the chat.

## 4. Test it

Click **Test workflow** in the editor, then **Run** in the panel that opens. A test deploys nothing. KV, D1, R2 and queues are copies that start empty, but calls to other services are real.

> **Not everything works in a test.** Browser Rendering, Workers AI, Vectorize and service bindings don't. With Hyperdrive, **Test workflow** stays grey until you choose a test database. Our scraper needs Browser Rendering in its first step, so it can only be tried with a real run, in step 6.

## 5. Deploy it without its schedule

With two live schedules, everything happens twice. So leave the new one off for now:

```text
Take the schedule off the new workflow and remember it for later.
Use the resource IDs from my Wrangler config for the bindings.
Then deploy it.
```

The new workflow gets a Worker of its own, with a name that starts with `awaitstep-`. The old Worker keeps running.

> **Was the schedule its only trigger?** A workflow can't be saved with nothing to start it, so Claude may turn on HTTP for now. That doesn't give it a public address.

> **Careful: queues.** A queue has one consumer at a time. If your old Worker reads from one, remove it as the consumer before you deploy.

## 6. Start one run by hand

On the workflow's page, click **Run** and give it one real payload. Then open the run from the **Runs** tab and check each step's output.

> **Careful: this is your live data.** Both versions use it, so choose a payload that is safe. For a scraper, take a page the old Worker won't scrape within the hour. Compare the run with an earlier one of the old Worker.

## 7. Switch over

Do this in order, at a quiet time. No schedule? Start at point 4.

> **Careful: don't only delete the `crons` line.** [Cloudflare then keeps the live schedules](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

1. **Stop the old schedule.** Set `"triggers": { "crons": [] }` in the old Worker's Wrangler config, delete the workflow's own `schedules` key if it has one, and deploy.
2. **Check that it's gone.** Wait 15 minutes, because Cloudflare can take that long. The Cloudflare dashboard should show no schedule on the Worker or the workflow. If one is still there, stop here.
3. **Add the schedule to the new workflow** and deploy it. If a scheduled run fell in the gap, start it by hand.
4. **Point everything else at the new one:** routes, domains and Workers that start it through a binding. It has no public address until you add one on the Deploy page.
5. **Let the old runs finish.** They don't move, and their events must still go to the old Worker.
6. **Remove the old Worker** when none of its runs are left.

> **To go back,** take the schedule off the new workflow and deploy it. Wait 15 minutes, then put the old one back.

## What doesn't move

- **Durable Objects** stay in the old Worker. Your workflow can call it through a service binding, so don't remove it.
- **Large results.** A step can return about 1 MiB. Write anything larger to R2 or KV and return its key.
- **Old runs and their history** stay with the old Worker.
- **Retention per run.** Set it for all runs at once, under **Instance retention** on the Deploy page. Successful and failed runs each have their own.

## If something goes wrong

- **The deploy says a binding isn't mapped.** Give Claude the resource ID from your Wrangler config, or fill it in under **Bindings**.
- **Everything happens twice.** A schedule or another Worker still starts the old one.
- **Claude says a permission is missing.** Connect again from `/mcp` and pick **Full access** on the workspace.
- **The deploy fails.** See [Deploy failures](https://docs.awaitstep.dev/troubleshooting/deploy-failures).

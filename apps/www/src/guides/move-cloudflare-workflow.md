---
title: Move a Cloudflare Workflow to a visual editor
description: Have Claude Code rebuild your WorkflowEntrypoint class as an AwaitStep workflow on your own Cloudflare account, test it, and switch over safely.
date: 2026-12-27
order: 1
draft: true
---

This guide is for you if a Worker of yours runs a `WorkflowEntrypoint` today. You ask Claude Code to rebuild it in AwaitStep, test it, run both side by side and then switch over.

The workflow still runs on Cloudflare Workflows, in your own account. What changes is how you work on it. Cloudflare's dashboard can [draw your code as a diagram](https://developers.cloudflare.com/workflows/build/visualizer/). In AwaitStep you also edit the workflow on that canvas, or in code, and you test, deploy and roll back from the same place.

There is no import button. Claude reads your code and builds the workflow again, so plan time to check its work.

<!-- VIDEO: 60 to 90 second clip goes here -->

<!-- BEFORE THIS SHIPS: every step must come from Tech Lead's real run (/mnt/project-files/content/guides/cloudflare-run/). Places marked RUN still need its output. -->

## What you need

- An AwaitStep instance with your Cloudflare account and Claude Code connected: [Install AwaitStep](/guides/self-host-docker-claude-code). Give Claude Code **Full access** to one workspace.
- Your Worker's code and its Wrangler config on your computer.
- The right to deploy the old Worker, for the switch at the end.

## 1. Open your Worker in Claude Code

Start `claude` in the Worker's folder. This guide uses [Cloudflare's own Workflows starter](https://developers.cloudflare.com/workflows/get-started/guide/). It has two steps, a wait for an approval, a sleep and a step that retries. Shortened, it looks like this:

```ts
export class MyWorkflow extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const files = await step.do('my first step', async () => {
      /* … */
    })

    await step.waitForEvent('request-approval', {
      type: 'approval',
      timeout: '1 minute',
    })

    const apiResponse = await step.do('some other step', async () => {
      const resp = await fetch('https://api.cloudflare.com/client/v4/ips')
      return await resp.json()
    })

    await step.sleep('wait on something', '1 minute')

    await step.do(
      'make a call to write that could maybe, just might, fail',
      { retries: { limit: 5, delay: '5 second', backoff: 'exponential' } },
      async () => {
        /* … */
      },
    )
  }
}
```

## 2. Ask Claude to move it

```text
Move the Cloudflare Workflow in this folder to AwaitStep.
First list what you found: steps, schedules, bindings, secrets and callers.
Keep the step names.
Check it, but don't test or deploy it yet.
Tell me what doesn't move.
```

AwaitStep gives Claude its instructions for this move over the connection, so you don't have to explain how. Each `WorkflowEntrypoint` class becomes a workflow of its own.

<!-- RUN: Claude's list, shortened -->

This is what your code turns into:

| In your Worker                             | In AwaitStep                                           |
| ------------------------------------------ | ------------------------------------------------------ |
| `step.do`                                  | A **Step** node, with its retries and timeout          |
| `step.sleep`, `step.sleepUntil`            | **Sleep**, **Sleep Until**                             |
| `step.waitForEvent`                        | **Wait for Event**, with a path for the timeout        |
| `if`, `for`, `Promise.all`, `try`          | **Branch**, **Loop**, **Parallel**, **Try / Catch**    |
| The payload type                           | The inputs on the **Trigger** node                     |
| A `fetch` handler that starts the workflow | The Trigger node's HTTP setting, or a code file        |
| Cron schedules                             | Schedules on the Trigger node                          |
| KV, D1, R2, queue and Hyperdrive bindings  | Bindings with the same names, using the same resources |
| Variables and secrets                      | The workflow's variables. You type the secret values   |

Code between two steps moves into a step.

## 3. Read what Claude built

Open the workflow in AwaitStep and click **Open editor**. Go through it next to your old code:

- Is every `step.do` there, also the ones inside helper functions and loops?
- Do the retries and timeouts match?
- What happens when a wait times out? In your old code the step throws. Here it is a path on the canvas, so decide where it goes.

<!-- RUN: picture of the graph on the canvas, and what needed a hand fix -->

Add the secret values yourself, in the workflow's variables. Don't paste them into the chat.

## 4. Test it on AwaitStep

In the editor, click **Test workflow**, then **Start**. Type a payload and click **Run**. Each step shows its attempts and its output.

When the run waits for the approval, pick the `approval` event under **Send an event** and click **Send event**. The starter waits only a minute. Leave it once, too, and check that the run takes the timeout path you chose.

No events in your workflow? Then you can also ask Claude to test it and show you each step's result.

A test doesn't deploy anything. KV, D1, R2 and queues are copies that start empty, so the test can't touch your live data there. Calls to other services are real, and so is a Hyperdrive database. Pick a payload that may safely send or write something.

Workers AI, Vectorize, Browser Rendering and service bindings don't work in a test. A step that uses one can fail here and still be right.

<!-- RUN: the test result -->

## 5. Deploy it beside the old one

If your old workflow has a schedule, leave it out of the new one for now. With both live, every item is handled twice.

If your old Worker reads from a queue, remove it as the consumer before you deploy the new one. A queue has one consumer at a time.

```text
Take the schedules off the new workflow and remember them for later.
Use the same KV, D1 and other resource IDs as my Wrangler config.
Then deploy it.
```

The new workflow gets a Worker of its own, with a name that starts with `awaitstep-`. The old Worker keeps running untouched.

Now start one run of each with the same payload. Both use your live resources, so choose one that is safe to handle twice. Compare the two runs by step name: the results, the number of tries and what the run returned.

<!-- RUN: the same run in Cloudflare's dashboard and in AwaitStep, side by side -->

## 6. Switch over

Do this in order, at a quiet time:

1. **Stop the old schedule.** Set `"triggers": { "crons": [] }` in the old Worker's Wrangler config and deploy it. Deleting the `crons` line isn't enough, because [Cloudflare then keeps the live ones](https://developers.cloudflare.com/workers/configuration/cron-triggers/). Check in the Cloudflare dashboard that none are left.
2. **Wait 15 minutes.** Cloudflare can take that long to apply it.
3. **Add the schedule to the new workflow** and deploy it. If a scheduled run fell in the gap, start it by hand.
4. **Point everything else at the new one:** routes, domains and other Workers that start it through a binding.
5. **Let the old runs finish.** They don't move. One that sleeps or waits can take days, and its events must still go to the old Worker.
6. **Remove the old Worker** when none of its runs are left.

<!-- CHECK: how to stop a schedule set in the `schedules` list of the workflow's own Wrangler entry (new since June 2026). Cloudflare's docs don't say. -->

No schedule? Start at point 4.

**To go back,** take the schedule off the new workflow and deploy it. Wait 15 minutes, then put the old one back.

## What doesn't move

- **Durable Objects** stay in the old Worker. Your workflow can call that Worker through a service binding, so don't remove it.
- **Large results.** A step can return about 1 MiB. Write anything larger to R2 or KV and return its key.
- **Runs and their history** stay with the old Worker.
- **Retention per run.** If you set `retention` when you create a run, choose one setting for all runs on the Deploy page instead.

## If something goes wrong

- **The deploy says a binding isn't mapped.** Give Claude the resource ID from your Wrangler config, or fill it in under **Bindings** in AwaitStep.
- **The workflow runs twice.** A schedule or another Worker still starts the old one.
- **Claude says a permission is missing.** Connect again from `/mcp` and pick **Full access** on the workspace.
- **The deploy fails.** See [Deploy failures](https://docs.awaitstep.dev/troubleshooting/deploy-failures).

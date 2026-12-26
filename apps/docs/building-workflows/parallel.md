---
title: Parallel
---

# Parallel

## Parallel node

The **Parallel** node runs several paths at once. Execution continues after every path has finished. A path that throws does not stop the others and does not fail the node.

### When to use

Use Parallel for independent work that does not depend on each other's results. Examples are sending an email and a Slack message at the same time, or fetching data from two separate APIs.

### Adding a parallel node

1. Drag a **Parallel** node onto the canvas.
2. Connect two or more paths from it. Each path starts at the first step you connect.
3. To continue after the paths, connect the next node to the Parallel node's continue connection (labeled `then`).

With no connections the canvas shows an error. With one connection it warns you to connect at least two to run them at the same time.

A path cannot lead straight into a step that another path, or something outside the block, also reaches. That is refused when you save.

Paths may meet again at a step, which then runs after the Parallel. It runs where the Parallel itself sits: at the top level, on every pass of a loop, or inside one path of a branch, a try/catch or another Parallel.

The same holds for a block inside one of a Parallel's paths. Say a try/catch's try and catch paths both lead to a step: that step runs right after the try/catch, in the same path, before the Parallel ends. If that path failed before reaching it, it doesn't run.

A step that only one of a Parallel's paths leads to, but that can't run right after a block in that path, is refused when you save. For example, the try/catch also has a `then` that leads somewhere else, or the step comes after two steps that one step leads to. Written after the Parallel, it would wait for the other paths and run even when its own path failed. Connect it so it follows one node, or to the `then` of the block whose paths it joins.

### Generated code

Each path is a function, and the call is `Promise.allSettled`. Each step in a path is a step of its own, never one inside another, as Cloudflare's [rules of Workflows](https://developers.cloudflare.com/workflows/build/rules-of-workflows/) ask. `flow.block` is not a step: it tells the run's page where the parallel began and ended.

```typescript
const Fan_out = await flow.block('Fan out (p)', async () => {
  return await Promise.allSettled(
    [
      async () => {
        const Notify_Slack = await flow.step(
          'Notify Slack (a)',
          { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
          (ctx) => $Notify_Slack(stepArgs({ env, event, inputs: {}, ctx })),
        )
        return Notify_Slack
      },
      async () => {
        const Send_email = await flow.step(/* Send email (b) */)
        return Send_email
      },
    ].map((fn) => fn()),
  )
})

await flow.step(/* After (c), the node on the then connection */)
```

When every path holds only inline code, it is the same `flow.block` with no step inside. Inline code runs again when a run resumes, so the paths run again then; see [Loops](./loops.md#what-runs-again-when-a-run-resumes).

### Reading the results

The node's value is the array `Promise.allSettled` returns, with one entry per path in the order you connected them. Each entry is `{ status: 'fulfilled', value }` or `{ status: 'rejected', reason }`. A step after the block reads it as `inputs.Fan_out`:

```typescript
// steps/summarize.ts
export default async function Summarize({ env, event, inputs, ctx }) {
  const [slack, email] = inputs.Fan_out
  return { slackOk: slack.status === 'fulfilled', emailId: email.value?.id }
}
```

Because a rejected path does not fail the node, check `status` before you use `value`.

## Taking the first result

There is no Race node. Cloudflare's rules of Workflows ask for a race to be one step with plain code inside. Its winner is then saved once, and a replay gets the same one back. Put the paths' work in one **Step** node and use `Promise.race` in its code:

```typescript
// steps/fastest.ts
export default async function Fastest({ env, event, inputs, ctx }) {
  const ask = (url: string) => fetch(url).then((response) => response.json())
  return await Promise.race([ask(env.PROVIDER_A_URL), ask(env.PROVIDER_B_URL)])
}
```

The step's retries and timeout cover the whole race, and a retry runs every path again. The paths that lose keep running until they finish or the step ends.

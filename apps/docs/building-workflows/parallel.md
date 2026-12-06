---
title: Parallel & Race
---

# Parallel & Race

## Parallel node

The **Parallel** node runs several paths at once. Execution continues after every path has finished. A path that throws does not stop the others and does not fail the node.

### When to use

Use Parallel for independent work that does not depend on each other's results. Examples are sending an email and a Slack message at the same time, or fetching data from two separate APIs.

### Adding a parallel node

1. Drag a **Parallel** node onto the canvas.
2. Connect two or more paths from it. Each path starts at the first step you connect.
3. To continue after the paths, connect the next node to the Parallel node's continue connection (labelled `then`).

With no connections the canvas shows an error. With one connection it warns you to connect at least two to run them at the same time.

A path cannot lead straight into a step that another path, or something outside the block, also reaches. That is refused when you save.

### Generated code

The whole fan-out is one outer `flow.step`, and each path is a function inside it. The call is `Promise.allSettled`:

```typescript
const Fan_out = await flow.step('Fan out (p)', async () => {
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

## Race node

The **Race** node runs several paths at once. The node's value is the value returned by the first path to finish.

### When to use

Use Race to take the fastest result from several sources, such as two providers where you want whichever answers first.

### Generated code

It has the same shape as Parallel, with `Promise.race` in place of `Promise.allSettled`:

```typescript
const Fastest = await flow.step('Fastest (r)', async () => {
  return await Promise.race(
    [
      async () => {
        const Provider_A = await flow.step(/* Provider A (a) */)
        return Provider_A
      },
      async () => {
        const Provider_B = await flow.step(/* Provider B (b) */)
        return Provider_B
      },
    ].map((fn) => fn()),
  )
})
```

`Promise.race` settles with the first path to finish, so if that path throws, the node throws.

The generated code does not cancel the paths that lose a race. AwaitStep does not document what Cloudflare does with them.

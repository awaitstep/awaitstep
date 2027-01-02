---
title: Loops
---

# Loops

The **Loop** node repeats a sequence of steps. Three loop types are supported: `forEach`, `while` and `times`. Nested loops are not supported, and a loop inside another loop is refused when you save.

Connect the steps to repeat to the loop's body. Each body step runs once per pass.

A loop with a step, sleep or wait in its body runs as plain code. Each of those is a step of its own, named per pass. None runs inside another step, as Cloudflare's [rules of Workflows](https://developers.cloudflare.com/workflows/build/rules-of-workflows/) ask. After a sleep or wait, Cloudflare runs the workflow's code again from the top: finished steps answer from their records and are not run again. A loop whose body is only inline code is plain code too, and uses no step.

### What runs again when a run resumes

Inline code is not durable: when the run resumes, it runs again, in a loop as anywhere else. A step's code does not: its result comes back from the record. So a value inline code sets before a sleep is set again after it, and a value set inside a step is kept only if the step returns it.

For example, an inline step declares `let total = 0`, a loop's inline body adds `total += invoice.amount`, then a sleep, then a step sends `total`. When the run resumes after the sleep, the inline code and the loop run again from the same invoices, and the step sends the same total. Inline code that sends or writes something (a `fetch`, a non-durable HTTP Request, an Inline node) runs again too. To send it once, make that work a step, or leave **Durable** on for the HTTP Request (the default). Inline code must also give the same result each time it runs: `Date.now()`, `Math.random()` or a non-durable HTTP Request whose answer can change give a different list after a resume. Steps after the loop that go through that list by position then use the results of other items. Leave such a request durable, so its answer is recorded once. And inline code has no retries or timeout: an error in it fails the run unless a Try / Catch catches it.

## Loop types

### forEach

Iterates over a collection. The collection is an expression that evaluates to an array, such as a reference to an upstream step's output.

| Field         | Description                                         | Example                                     |
| ------------- | --------------------------------------------------- | ------------------------------------------- |
| Collection    | Expression that evaluates to an array               | <code v-pre>{{fetch_orders.results}}</code> |
| Item variable | Name for each item inside the body (default `item`) | `order`                                     |

A body step reads the current item as `inputs.<Item variable>`, for example `inputs.order`, and the pass number as `inputs.index`. A settings field in the body reads them as <code v-pre>{{inputs.order}}</code> and <code v-pre>{{inputs.index}}</code>. Every loop type gives its body `inputs.index`, counting from 0. The item variable can't share a name with a step inside the loop, or with a step its collection reads. Save, Check and Deploy refuse it until you rename one.

**Generated code:**

```typescript
const each_order = await flow.block('Each order (lp)', async () => {
  const _results = []
  for (const [_loop_i, order] of fetch_orders.results.entries()) {
    let _round = null
    try {
      const Email = await flow.step(
        `Email (body) [${_loop_i}]`,
        { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
        (ctx) => $email(stepArgs({ env, event, inputs: { order }, ctx })),
      )
      if (Email !== undefined) _round = Email
    } finally {
      _results.push(_round)
    }
  }
  return _results
})
```

```typescript
// steps/email.ts
export default async function email({ env, event, inputs, ctx }) {
  return { sentTo: inputs.order.email }
}
```

:::info
Each body step's label gets the pass number as a suffix, `[0]`, `[1]` and so on, so every pass's step has a unique name. Cloudflare Workflows requires unique step names within an instance. `flow.block` is not a step: it tells the run's page where the loop began and ended.
:::

### while

Repeats while a condition is true. The condition is written as it is into the loop, in the scope outside the body. Leave it blank to repeat until an Exit node.

The condition runs again each time Cloudflare replays the run, so it must give the same answer each time: `Date.now()`, `new Date()`, `Math.random()` and `crypto.randomUUID()` are refused there, in a Break's condition, in a Branch's condition and in a loop's collection. Compute the value in a step first and use its result. `new Date(inputs.date)` reads a date you pass in and is allowed.

| Field           | Description                                                                      | Example |
| --------------- | -------------------------------------------------------------------------------- | ------- |
| Condition       | JavaScript expression                                                            | `true`  |
| Most iterations | The loop fails after this many iterations (default `100000`, at most `10000000`) | `500`   |

A body step's result is declared inside the loop, so the condition cannot read it. A step before the loop is read once and its value does not change. To end a `while` loop, put an **Exit** node in the body with a condition on a body step's result:

```typescript
const Poll = await flow.block('Poll (lp)', async () => {
  const _results = []
  let _loop_i = 0
  for (let _loop_turns = 1; true; _loop_turns++) {
    if (_loop_turns > 100000) throw new Error('Loop "Poll" stopped after 100000 iterations. …')
    let _round = null
    try {
      const Check = await flow.step(`Check (chk) [${_loop_i}]` /* ... */)
      if (Check !== undefined) _round = Check
      if (Check.done) break
    } finally {
      _results.push(_round)
    }
    _loop_i++
  }
  return _results
})
```

To poll for longer than a step may take (30 minutes), put a **Sleep** in the body. Each pass checks, then sleeps, and the run costs nothing while it sleeps.

:::warning
A `while` loop whose condition never becomes false and that has no Exit node that fires stops with an error after **Most iterations**, and the run fails. Set the number no higher than the loop needs.
:::

### times

Repeats a fixed number of times.

| Field | Description                                         | Example |
| ----- | --------------------------------------------------- | ------- |
| Count | Number of iterations (default `5`, at most `10000`) | `3`     |

**Generated code:**

```typescript
const Retry = await flow.block('Retry (lp)', async () => {
  const _results = []
  for (let _loop_i = 0; _loop_i < 3; _loop_i++) {
    let _round = null
    try {
      const Attempt = await flow.step(`Attempt (body) [${_loop_i}]` /* ... */)
      if (Attempt !== undefined) _round = Attempt
      await flow.sleep(`Wait a bit (nap) [${_loop_i}]`, '1 minute')
    } finally {
      _results.push(_round)
    }
  }
  return _results
})
```

## Returning a value from a loop

The loop's value is a list with one entry per pass. Each entry is the value of the last node in the body that gave one back in that pass, or `null` when none did. A node inside a path of a Branch or a Try / Catch counts too. The pass that hit an Exit counts too.

A downstream step reads it by the loop's name, for example `inputs.each_order`:

```typescript
// each_order is [{ sentTo: 'a@example.com' }, null, { sentTo: 'c@example.com' }]
const sent = inputs.each_order.filter((entry) => entry !== null)
```

A loop with nothing in its body that gives a value has no value.

## Exit node

The **Exit** node leaves a loop early. It has an optional **Condition**. With a condition it exits only when the condition is truthy, and with none it always exits. You do not need a Branch for it.

```typescript
if (Check.done) break
```

Inside a **Parallel**'s path in a loop, an Exit can't stop the other paths already running. It ends its own path and makes this pass the last: the other paths finish, then the loop stops. That pass's value stays in the loop's list.

```typescript
if (Check.done) {
  _loop_exit = true
  return
} // in the path
// …after every path has settled:
if (_loop_exit) break
```

Outside a loop, an Exit node ends the surrounding body.

:::tip
Use Exit in a `while` loop to stop on a result that only exists inside the body, which the loop's own condition cannot read.
:::

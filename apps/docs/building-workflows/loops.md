---
title: Loops
---

# Loops

The **Loop** node repeats a sequence of steps. Three loop types are supported: `forEach`, `while` and `times`. Nested loops are not supported, and a loop inside another loop is refused when you save.

Connect the steps to repeat to the loop's body. Each body step runs once per pass.

## Loop types

### forEach

Iterates over a collection. The collection is an expression that evaluates to an array, such as a reference to an upstream step's output.

| Field         | Description                                         | Example                                     |
| ------------- | --------------------------------------------------- | ------------------------------------------- |
| Collection    | Expression that evaluates to an array               | <code v-pre>{{Fetch_orders.results}}</code> |
| Item Variable | Name for each item inside the body (default `item`) | `order`                                     |

A body step reads the current item as `inputs.<Item Variable>`, for example `inputs.order`, and the pass number as `inputs.index`. Every loop type gives its body `inputs.index`, counting from 0. The item variable can't share a name with a step inside the loop. Check and Deploy refuse it until you rename one.

**Generated code:**

```typescript
const Each_order = await flow.step('Each order (lp)', async (ctx) => {
  let _output // the last value a body step returned
  for (const [_loop_i, order] of Fetch_orders.results.entries()) {
    const Email = await flow.step(
      `Email (body) [${_loop_i}]`,
      { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
      (ctx) => $Email(stepArgs({ env, event, inputs: { order }, ctx })),
    )
    if (Email !== undefined) _output = Email
  }
  return _output
})
```

```typescript
// steps/email.ts
export default async function Email({ env, event, inputs, ctx }) {
  return { sentTo: inputs.order.email }
}
```

:::info
Each body step's label gets the pass number as a suffix, `[0]`, `[1]` and so on, so every pass's step has a unique name. Cloudflare Workflows requires unique step names within an instance.
:::

### while

Repeats while a condition is true. The condition is written as it is into the loop, in the scope outside the body. Leave it blank to repeat until an Exit node.

| Field           | Description                                                                      | Example |
| --------------- | -------------------------------------------------------------------------------- | ------- |
| Condition       | JavaScript expression                                                            | `true`  |
| Most iterations | The loop fails after this many iterations (default `100000`, at most `10000000`) | `500`   |

A body step's result is declared inside the loop, so the condition cannot read it. A step before the loop is read once and its value does not change. To end a `while` loop, put an **Exit** node in the body with a condition on a body step's result:

```typescript
const Poll = await flow.step('Poll (lp)', async (ctx) => {
  let _output // the last value a body step returned
  let _loop_i = 0
  for (let _loop_turns = 1; true; _loop_turns++) {
    if (_loop_turns > 100000) throw new Error('Loop "Poll" stopped after 100000 iterations. …')
    const Check = await flow.step(`Check (chk) [${_loop_i}]` /* ... */)
    if (Check !== undefined) _output = Check
    if (Check.done) break
    _loop_i++
  }
  return _output
})
```

This was derived from the generated code and has not been run against Cloudflare.

:::warning
A `while` loop whose condition never becomes false and that has no Exit node that fires stops with an error after **Most iterations**. In a workflow, Cloudflare then retries the loop's step as it retries any step that throws, so set the number no higher than the loop needs.
:::

### times

Repeats a fixed number of times.

| Field | Description                                         | Example |
| ----- | --------------------------------------------------- | ------- |
| Count | Number of iterations (default `5`, at most `10000`) | `3`     |

**Generated code:**

```typescript
const Retry = await flow.step('Retry (lp)', async (ctx) => {
  let _output // the last value a body step returned
  for (let _loop_i = 0; _loop_i < 3; _loop_i++) {
    const Attempt = await flow.step(`Attempt (body) [${_loop_i}]` /* ... */)
    if (Attempt !== undefined) _output = Attempt
  }
  return _output
})
```

## Returning a value from a loop

Return the value from a step in the body. The loop's value is the last value a body step returned. A downstream step reads it by the loop's name, for example `inputs.Each_order`.

## Exit node

The **Exit** node leaves a loop early. It has an optional **Condition**. With a condition it exits only when the condition is truthy, and with none it always exits. You do not need a Branch for it.

```typescript
if (Check.done) break
```

Outside a loop, an Exit node ends the surrounding body.

:::tip
Use Exit in a `while` loop to stop on a result that only exists inside the body, which the loop's own condition cannot read.
:::

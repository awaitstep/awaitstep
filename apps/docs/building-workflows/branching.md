---
title: Branching
---

# Branching

The **Branch** node routes execution to one of several paths based on conditions. One arm runs each time the node is reached, and the others are skipped.

## Adding a branch

1. Drag a **Branch** node onto the canvas from the control-flow panel.
2. In the node's settings, add as many arms as you need.
3. Each arm has a **label** and a **condition**, a JavaScript expression that evaluates to a boolean.
4. The last arm can have an empty condition to act as the `else`.
5. Connect each arm's output to the first node of its path.

The canvas checks the arms when you save:

- Labels must be unique. An arm is matched to its outgoing connection by its label, so a label cannot be blank.
- An arm with a condition and no connection is an error.
- With no else arm, you get a warning.

## Conditions

A condition is plain JavaScript. It reads the values of the steps before it by their variable names, which are the step's display name with spaces turned into `_` and the case kept. A node named **Charge** is `Charge`, and a node named **Get user** is `Get_user`. <code v-pre>{{...}}</code> references work in a condition too.

| Example condition                   | Meaning                                   |
| ----------------------------------- | ----------------------------------------- |
| `Charge.success === true`           | The step named Charge returned success    |
| `Validate.score >= 80`              | The step named Validate met the threshold |
| `event.payload?.tier === "premium"` | The trigger payload has a tier field      |
| _(empty)_                           | Else / fallback                           |

Cloudflare runs a workflow's code again from the top after every sleep, wait and restart, so a condition must give the same answer each time. `Date.now()`, `new Date()`, `Math.random()` and `crypto.randomUUID()` are refused in a condition. Compute the value in a step first and test its result: `Check_time.isWeekend`, not `new Date().getDay() === 0`. `new Date(inputs.date)` reads a date you pass in and is allowed.

## Generated code

A branch with a paid arm and an else arm compiles to:

```typescript
const Get_user = await flow.step(/* Get user (get) */)

if (Get_user.plan === 'paid') {
  const Charge_card = await flow.step(
    'Charge card (a)',
    { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
    (ctx) => $Charge_card(stepArgs({ env, event, inputs: {}, ctx })),
  )
} else {
  const Send_reminder = await flow.step(
    'Send reminder (b)',
    { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
    (ctx) => $Send_reminder(stepArgs({ env, event, inputs: {}, ctx })),
  )
}
```

## Merging branches

You can connect several arms to one downstream node. The node runs at the end of each arm: the generated code writes it once, as a function every arm calls, so it runs after whichever arm ran.

```typescript
const $$join_Notify = async () => {
  const Notify = await flow.step(/* Notify (m) */)
}
if (Get_user.plan === 'paid') {
  const Charge_card = await flow.step(/* Charge card (a) */)
  await $$join_Notify()
} else {
  const Send_reminder = await flow.step(/* Send reminder (b) */)
  await $$join_Notify()
}
```

When another path leads to that node too, such as an arm of a branch around this one, it runs after the outer branch instead, once, so every path that leads to it runs it. Check accepts this only when every path through the outer branch reaches the node. Otherwise the node would also run on paths that don't lead to it.

A branch with no else path, whose `then` leads to the node its paths meet at, works the same way. The node runs right after the branch, where the branch sits, including inside a loop or another block's path.

Only one arm runs each time the node is reached. A Branch inside a Loop runs once per iteration.

:::tip
Always include an else arm. If no arm matches, nothing in the branch runs, and that includes a merge step connected after it. The workflow does not run the merge step on its own.
:::

A settings field after the arms join can read only what every arm has. A value only one arm creates does not exist when another arm ran, so reading it there is refused. Read it inside its own arm, or declare it before the branch in an inline step (`let message = "none"`) and assign it in the arm (`message = "hi"`).

## Nested branches

Branches can be nested. Place another Branch node inside any arm. The generated code has nested `if / else if / else` blocks.

:::warning
Deep nesting makes workflows hard to read. If you nest more than two levels, consider splitting the workflow into a [sub-workflow](./sub-workflows.md).
:::

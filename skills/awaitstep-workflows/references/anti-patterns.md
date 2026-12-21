# Anti-patterns

A workflow can pass `source/check`, save, deploy and still be wrong: the checks
read syntax and references, not how the platform runs the graph. These are the
shapes that fail in production. Each says what it looks like, why it breaks, and
what to build instead.

## Containers

### Sleep or wait inside a loop

```json
{ "type": "loop", "data": { "loopType": "forEach", ... } }   // body: send -> sleep 2 days
```

A loop compiles to **one** `flow.step(...)`, and everything in the body is a
nested step inside it, named `[0]`, `[1]`, ... Cloudflare's rules say to avoid
nested steps, "particularly `step.sleep()` or `step.waitForEvent()` within a
`step.do()`". A sleep there is not its own checkpoint, and a restart can replay
the loop.

**Instead:** put the pacing in top-level `sleep` nodes between sends; or send one
due item per scheduled run with a cursor you own; or start a child per iteration
and let it sleep at its own top level. A loop that does not sleep is fine.

### A container whose only purpose is sequencing

Three `parallel` arms with one node each, or a `try_catch` around a call that
cannot fail, adds steps, arms and indirection for nothing.

**Instead:** chain the nodes. Add a container when behaviour differs per arm
(branch), when arms must overlap (parallel) or when a failure needs its
own path (try_catch).

## Steps

### One step that does everything

Fetch the customer, charge the card, send the receipt and write the audit row in
a single `step`. A restart re-runs the step from its first line, so the card is
charged twice and the receipt may never send.

**Instead:** split at every side effect. Reads and pure computation can share a
step; a charge, a send and a write are one step each, and the combined step ends
with its side effect.

### A step per call

Five `http_request` nodes for one read path, or a step whose only job is to
rename fields for the next node. Each one costs a step, a journal entry and a
row in the run - steps are the billed unit, so this is the most expensive habit
an agent has.

**Instead:** merge cheap, idempotent reads into one step and return everything
downstream needs; put pure reshaping in the consumer's expression (`input` on
a call node, `body` on an HTTP node). Keep steps apart only where a retry
would repeat a side effect, a charge or a slow call.

### Two side effects in one step

`send_receipt` and `charge_card` in one body: a failure in the send retries the
charge. The retry is not a fresh attempt at the failure - it is the whole step
again. (Its opposite - a step per call - is just as wrong, and costs more.)

**Instead:** one side effect per step, and put the side effect last when a step
must also do reads.

### Inline steps for durable work

`"inline": true` runs raw statements in the surrounding scope: no step boundary,
no retry, no timeout, no checkpoint - and in a workflow no durability. It runs
again whenever the run resumes after a sleep or wait, in a loop or parallel too.

**Instead:** inline only for glue that is cheap to repeat (reshaping, a sum).
Anything that calls out, writes, charges or sends is a module step.

### An inline step that returns a round's value

```json
{ "type": "step", "data": { "inline": true, "code": "return { id: invoice.id }" } } // in a loop's body
```

Inline code is pasted into the loop, so the `return` would end the whole loop
on the first item (in a Function, the whole run), and the loop would still give
no list. A save refuses it.

**Instead:** a module step in the body: `return { id: inputs.invoice.id }`.
The loop's value is then one entry per round.

### Returning a secret or a whole environment

A step's return value is stored and shown in the run. `return { env }` or
`return { apiKey }` writes the secret into the run record.

**Instead:** return the fields the next step needs, never the credential. Read
`env` in each step that needs it.

### Expecting state to survive outside a step

A module-level `let cache = {}` or a variable from an earlier step used as if it
were live: after a restart the module is evaluated again and nothing you did not
`return` from a step is there. A module step that changes a variable outside it
(`total += …`, `list.push(…)`) loses the change on a resume: the step answers
from its record and its code does not run.

**Instead:** pass values through step returns, or `wait_for_event` payloads, or
your own store. Inline code may set an outer variable (an inline step's
`let total = 0`, then `total += invoice.amount` in an inline loop body): it runs
again on a resume, from the same inputs.

## Containers (reading results)

### Reading a `try` arm's step from `catch`, `finally` or after the block

`inputs.charge_payment` in the catch arm, or `inputs.primary_rates` in the step
after a `try_catch`: the value is not in scope, so it is `undefined` and nothing
throws - a refund step quietly decides there was no charge, a "failed" email
goes out for a shipped order. **Instead:** do the follow-up work inside the arm
that has the value, make recovery work from values known before the block, or
fetch with a primary-then-backup inside one step (both reads are cheap).

### Reading an arm's step after a `parallel`

`inputs.domain_signals` in the step after a parallel whose arm holds
`domain_signals`: the arm variable is not in scope there, so it is `undefined`,
and the first property read throws a 500 at run time. `source/check` does not
catch it.

**Instead:** read `inputs.<parallel_var>` - an array in arm-edge order whose entries are all `{ status, value }`

- read `entry.value` (`node-data.md`).

## Calls between artifacts

### Waiting on a call that returns nothing

`sub_workflow` with `waitForCompletion: true` reads the child's output - and a
workflow has none unless its last top-level node is an `inline` step ending in
`return`. The node resolves to `undefined` after the child has run.

**Instead:** call a Function (`sub_script`) when you need a value back, or pass
`waitForCompletion: false` and keep `{ instanceId }`.

### Giving up before the child can finish

`waitForCompletion: true` waits for the child only as long as `timeout` says
(`"5 minutes"` when left out), then fails the parent while the child keeps
running. A child that sleeps for two days needs a `timeout` longer than that.

**Instead:** set `timeout` to cover the child's longest run (up to 365 days).
The parent sleeps between checks, which cost no step, but each check is one: a
wait of days takes up to about 500 steps.
Or start it detached and have the child write its result where the parent's next
run reads it.

## Waits and rate

### A wait with no timeout arm

`wait_for_event` with only an `onEvent` arm: if the event never comes, the run
waits up to the timeout (as long as 365 days) and then has nowhere to go.

**Instead:** always give it a timeout that fits the business case and an
`onTimeout` arm that escalates, retries or closes the run.

### Polling with a `while` loop

`while` over an external system with a `sleep` between polls: every poll and
every sleep is a billed step of its own, named per round, and a slow system
holds the instance.

**Instead:** `wait_for_event` when something can tell you it is done, or a
schedule that re-checks and exits early.

## I/O

### A secret in a header expression

`http_request` with `"Authorization": "Bearer {{env.API_KEY}}"`: a secret is not
an expression, so it is either dropped or sent literally.

**Instead:** a `step` that reads `env.API_KEY` and calls `fetch`, or a registry
node whose secret field names the env var.

### Treating `http_request` as a `{ status, body }` envelope

It returns the parsed body for `application/json`/`+json`, the text for any other content type (`JSON.parse` it), and `null` when empty,
**throws** on a non-2xx reply - there is no `.status`, no `.ok`, no `.body`.

**Instead:** read the body's own fields, and put the node where a throw should
retry or be caught.

### Work in `handlers/fetch.ts` instead of the graph

Code in the entry file answers the request before the Trigger node sees it: no
instance, no run record, no step retries, and the trigger's inputs and schedules
stop applying. Codegen warns when the file stops calling `#awaitstep/trigger`.

**Instead:** keep the handler thin and the work in the graph, or accept that the
artifact is a plain Worker and drop the trigger.

## Registry nodes

### A key pasted into `data`

`"apiKey": "sk-live-..."` in the IR is a key in the version history forever.

**Instead:** leave the field out; the definition names the env var
(`RESEND_API_KEY`), and the workflow has a variable of that name (declared in
`runtime.env`). A required secret left out warns, it does not block.

### `data.retryLimit` on a registry node

Only steps read `retryLimit`. A registry node's retries are `config.retries`,
and with neither set the node's own `defaultRetries` applies - so a node that
looks like it retries once may retry three times.

**Instead:** set `config.retries` when the default is wrong, and check the node's
shipped default before assuming.

### Guessing `action` labels

`action: "send_message"` is not an option, so the node runs its first action or
fails outright.

**Instead:** take the label from `registry-nodes.md` verbatim.

### A hand-written step for a service the registry covers

A `step` that calls Telegram's or Slack's API with `fetch` while the registry
has a node for it: the request, its errors and its secret are now code to
maintain, and the canvas shows a code box where a form would do. The node not
being installed is no reason to write the step; the user installs it on review.

**Instead:** place the registry node (`node-data.md`), and keep a step for what
the node's fields cannot express, such as rounding a number for its text.

## Before you save

0. Does any step read a node from another arm, or from inside an arm after the block? Only the container's own value (`parallel`) crosses.
1. Does any loop body sleep, wait, or hold a side effect that cannot repeat?
2. Is every side effect its own step, and is it the last thing that step does?
3. Is anything durable written as an `inline` step, or does one `return` or sit alone in a loop whose list is read?
4. Does every call node either detach, or expect `undefined`, or call a Function?
5. Does every `wait_for_event` have a timeout arm?
6. Does anything outside a step look like state?
7. Does the entry handler do work instead of the graph?
8. Is any step only reshaping values for the next node?
9. Merge the cheap idempotent reads; keep every side effect in its own step.
10. Is any registry secret, or a node's retry setting, in the wrong field?
11. Does any step call a service the registry has a node for?

# Function or workflow

`kind` is set when the artifact is created and never changes, so choose it
first.

- A **Function** (`kind: "script"`, `awaitstep-functions`) runs the whole
  graph in one invocation. Cloudflare bills its request and CPU time only, and
  an HTTP caller gets the result in the same reply.
- A **workflow** (`kind: "workflow"`, `awaitstep-workflows`) is durable: every
  step's result is stored, a failing step retries on its own while finished
  steps are not run again, every run is listed under Runs, and a run can sleep
  or wait for days. Cloudflare bills each step and the
  stored state (kept 7 days by default) on top of requests and CPU, and the
  URL answers `202 { "instanceId" }` before the run ends.

## The rule

Build a **Function** when all three hold:

1. **Nothing sleeps or waits.** No `sleep`, `sleep_until` or
   `wait_for_event`, no waiting on a person or a callback.
2. **The work fits in one invocation.** A bounded number of calls that ends
   well inside 30 seconds when called through `POST /run`, or 15 minutes on a
   schedule, within the
   [Function limits](https://docs.awaitstep.dev/skills/awaitstep-functions/references/limits.md).
3. **Running it again from the start is harmless.** A Function's retries
   last seconds (10 attempts, pauses of 30 seconds at most). When they run
   out, the run fails, and the next call or scheduled tick repeats every call
   before the failure. That is fine for reads and idempotent writes. A send
   or charge is safe only as the last node with retries off
   (`retries.limit: 0`) or with an idempotency key the receiving service
   honours: a call that timed out may still have gone through. A workflow's
   step retries for as long as it is set to, and never repeats the steps that
   finished.

Otherwise build a **workflow**, and also when a list has no fixed bound, the
user needs to pause, resume or terminate a run, or a run must show each step:
a Function's run is recorded as one call, with its request and its answer.

A schedule does not decide it: a Function runs on `trigger.schedules` too.

Tell the user which kind you chose and why, in one line.

## Examples

| The job                                                             | Kind     | Why                                     |
| ------------------------------------------------------------------- | -------- | --------------------------------------- |
| Every 15 minutes, read a price and post to a chat when it moves     | Function | Post is last, retries off               |
| Format a form's answers and post them to Slack and Telegram         | Function | The posts are last, retries off         |
| A webhook that looks an order up and answers with its status        | Function | The caller reads the result             |
| Charge a card, then email a receipt through a service that can fail | Workflow | A retry from the top would charge twice |
| Send a reminder, wait 3 days, send another                          | Workflow | It sleeps                               |
| Sync every customer in a CRM, page by page                          | Workflow | The list has no fixed bound             |
| An approval flow that waits for someone to click                    | Workflow | It waits for an event                   |

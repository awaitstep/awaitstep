# Function limits

A Function's whole run is one Cloudflare Worker invocation, so Cloudflare's
Workers limits apply to the run as a whole, not to each step. Figures as of
December 2026; check
[Cloudflare's Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
for the current ones.

| Limit                                | Value                                                                            |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| Wait for the answer to `POST /run`   | 30 seconds, then `504` (AwaitStep's limit)                                       |
| Run time when called at its own URL  | No limit while the caller stays connected; the caller's own timeout decides      |
| Run time on a schedule               | 15 minutes                                                                       |
| CPU time                             | 10 ms on Workers Free; on Paid 30 s by default, up to 5 min (deploy's CPU limit) |
| External calls (subrequests) per run | 50 on Workers Free; 10,000 on Paid                                               |
| Outgoing connections open at once    | 6: a `parallel` with more arms making calls waits for a free one                 |
| Memory                               | 128 MB, for everything the run holds                                             |
| Work after the reply (`waitUntil`)   | Up to 30 seconds                                                                 |
| A step's retries                     | At most 10 attempts; each pause or timeout at most 30 s (AwaitStep's limit)      |

Time spent waiting on a call is not CPU time: a run of a few API calls uses
milliseconds of CPU even when it takes seconds. The limits usually hit first
are the 50 calls on Workers Free and the caller's timeout.

## What a Function gives up

- **Short retries, then from the top.** A step retries inside the run only:
  at most 10 attempts, pauses of 30 s at most. A workflow's step can retry
  for hours, and its finished steps are never run again while it does. When a
  Function's step runs out of retries the run fails, and the next call or
  tick repeats every call before it. Put a send or a charge last with
  retries off (`retries.limit: 0`), or give it an idempotency key; when
  neither is possible, build a workflow.
- **No sleep, no wait, no run control.** `sleep`, `sleep_until` and
  `wait_for_event` are refused on save. There is no pause, resume or
  terminate, and a `sub_workflow` only starts its child.
- **Runs only through AwaitStep.** A call through `POST /run` or the
  dashboard is recorded under Runs. A scheduled tick and a call to the
  Function's own URL are not: a failed tick shows only in Cloudflare's logs.
  When someone needs to see each scheduled run, build a workflow.
- **The caller waits for the result.** An HTTP trigger answers when the graph
  ends, not with `202` at once. A caller with a short timeout (a payment
  provider's webhook) needs a short graph.

## What it saves

A workflow is billed for its requests, its CPU time, every step it runs and
the state it stores. A Function is billed for its request and CPU time only,
and AwaitStep keeps no run tracker for it on the account. See
[Cloudflare's Workflows pricing](https://developers.cloudflare.com/workflows/reference/pricing/).

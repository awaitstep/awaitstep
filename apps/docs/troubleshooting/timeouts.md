---
title: Timeouts
---

# Timeouts

## A step exceeds its timeout

**Cause:** The step's **Timeout** is set lower than the work needs, or the external API it calls is too slow. A step has no timeout unless you set one. When an attempt runs past it, the attempt fails and is retried according to the node's retry settings. The error you see in the run comes from the platform that runs the workflow, so this page does not quote it.

**Fix:**

1. Open the node's panel.
2. Increase the **Timeout** value (for example `2 minutes` or `10 minutes`).
3. Or find out why the external API is slow and fix that.

A timeout is a number and a unit: `second(s)`, `minute(s)`, `hour(s)` or `day(s)`, for example `"30 seconds"`, `"5 minutes"` or `"1 hour"`. Weeks and months are not units.

### In a function

A function has no durable runtime, so a step inside one runs in the request. A timed-out attempt fails with `Step "<name>" timed out after <ms> ms`. Attempts are capped at 10, and every wait, a backoff pause or a timeout, at 30 seconds. A timed-out attempt is abandoned, not aborted, so with retries the next attempt may start while the old one still runs.

---

## A Wait for Event reaches its timeout

**Cause:** A **Wait for Event** node did not receive the event within its timeout. The wait does not throw. The run takes the node's **on-timeout** path. It errors only if that path throws.

**Fix:**

- Connect the node's **When the wait times out** path. The canvas requires it.
- On that path, notify the people involved that no response came, or take a default action.

The code the node generates returns a symbol when the wait times out:

```typescript
const Wait_approval = await waitForEventOrTimeout(flow, 'Wait approval (w)', {
  type: 'approval-decision',
  timeout: '72 hours',
})
if (typeof Wait_approval === 'symbol') {
  // the on-timeout path
} else {
  // the on-event path
}
```

Only a timeout from the platform takes the on-timeout path. Any other error is thrown as it came. See [Sleep, Sleep Until & Wait for Event](../building-workflows/sleeping.md).

---

## A workflow cannot wait as long as you need

**Cause:** A sleep and a wait for an event can each last up to 365 days. [Cloudflare Limits](../concepts/cloudflare-limits.md) lists the limits that apply to a run.

**Fix:**

- Use a duration of 365 days or less.

---

## `fetch` calls time out inside steps

**Cause:** The `fetch` call inside a step has no timeout, and the external API is hanging.

**Fix:** Add an `AbortController` with a timeout to the `fetch` call in the step's module:

```typescript
const controller = new AbortController()
const timeout = setTimeout(() => controller.abort(), 10_000) // 10 seconds

try {
  const res = await fetch('https://api.example.com/data', {
    signal: controller.signal,
  })
  clearTimeout(timeout)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return await res.json()
} catch (err) {
  clearTimeout(timeout)
  throw err // let the step retry
}
```

You can also set the step's **Timeout** in the node's panel. The attempt then fails when it runs too long and is retried per the node's retries. In a function the attempt is only abandoned, so the `AbortController` is the way to stop the request itself.

---

## Retry delay is too long

**Cause:** A step has a long retry delay (for example `"1 hour"`) and a high retry limit, so the run is held up for many hours. The defaults are a limit of 2, a delay of `5 seconds` and `exponential` backoff.

**Fix:**

- Reduce the retry delay or limit.
- Use exponential backoff to start with short delays and grow only for persistent failures:

```json
{
  "retries": { "limit": 5, "delay": "10 seconds", "backoff": "exponential" }
}
```

The limit counts retries after the first attempt. With exponential backoff and a 10-second initial delay, the delays are 10s, 20s, 40s, 80s and 160s, about 5 minutes in total before the step fails.

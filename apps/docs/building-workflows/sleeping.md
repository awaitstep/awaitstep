---
title: Sleep, Sleep Until & Wait for Event
---

# Sleep, Sleep Until & Wait for Event

A workflow can pause for a duration, until a date, or until an event arrives. While it is paused the run is `waiting`. The platform keeps its state and resumes it, as described in [Run lifecycle](../concepts/run-lifecycle.md#waiting-runs).

These three nodes are for workflows only. A function has no sleep, Sleep Until or Wait for Event node.

## Sleep

The **Sleep** node pauses execution for a fixed duration. A sleep does not count toward Cloudflare's step limit.

### Configuration

| Field    | Type              | Example                                        |
| -------- | ----------------- | ---------------------------------------------- |
| Duration | string (duration) | `30 seconds`, `5 minutes`, `2 hours`, `7 days` |

A duration is a whole number, a space and a unit in lower case: `second(s)`, `minute(s)`, `hour(s)` or `day(s)`. It can be up to 365 days. The duration is fixed: an expression can't set it. Weeks and months are not units. Save and Deploy refuse a duration they can't read, with a message that says how to write one. Every other duration in a workflow (a step's timeout and retry delay, a Call Workflow's time to wait, a custom node's duration fields) is written the same way.

### Generated code

```typescript
await flow.sleep('Wait (s)', '24 hours')
```

## Sleep Until

The **Sleep Until** node pauses until a date and time.

### Configuration

| Field       | Type              | Example                |
| ----------- | ----------------- | ---------------------- |
| Date & Time | string (ISO 8601) | `2027-01-15T09:00:00Z` |

The value is a fixed ISO 8601 date and time with a time zone (`Z` or an offset such as `+02:00`). An expression such as <code v-pre>{{parse_schedule.scheduledAt}}</code> is refused on save.

### Generated code

```typescript
await flow.sleepUntil('Until (u)', new Date('2027-01-15T09:00:00Z'))
```

## Wait for Event

The **Wait for Event** node pauses execution until an event is sent to the run. Use it for flows where a person or another system decides what happens next.

### Configuration

| Field      | Type              | Required | Description                                                                        |
| ---------- | ----------------- | -------- | ---------------------------------------------------------------------------------- |
| Event type | string            | Yes      | The type of event to wait for. Letters, digits, `-` and `_`, up to 100 characters. |
| Timeout    | string (duration) | Yes      | Maximum time to wait. Defaults to `365 days`, which is also the maximum.           |

Set three paths in the node's panel: **When the event arrives**, **When the wait times out**, and **After the wait**. The canvas requires the first two to be set.

### Generated code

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

The wait does not throw when it times out. The helper returns a symbol instead, and the on-timeout path runs. Any other error is thrown as it came.

When an event arrives, the node's value is the event, and `payload` is what was sent. A step on the on-event path reads it as `inputs.Wait_approval.payload`:

```typescript
// steps/approved.ts
export default async function Approved({ env, event, inputs, ctx }) {
  return inputs.Wait_approval.payload.approved
}
```

### Sending events to a waiting run

With an access key, send the event with `POST /api/run/:workflowId`, using `action: "send-event"`. See [Run endpoint](../api/run.md#send-an-event). The key needs `workflows:run`.

```bash
curl -X POST http://localhost:8080/api/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "send-event",
    "instanceId": "<instance-id>",
    "type": "approval-decision",
    "payload": { "approved": true, "comments": "Looks good" }
  }'
```

`instanceId` is the run's `instanceId`, which the call that started the run returned. `type` is the node's Event type. The call answers `200` `{ "ok": true }`, or `404` if the instance is not found. No run is recorded for the event.

From your own code, such as `handlers/fetch.ts`, call `sendEvent` from `#awaitstep/workflow`. The dashboard's trigger endpoint, `POST /api/workflows/:id/trigger`, takes a session only and answers `403` to an access key.

### After the wait

A step connected as **After the wait** runs once either path is done, whichever ran. A settings field there can read only what both paths have: a value only one path creates is refused. The wait's own result is there on both.

### Adding steps from Code

In the Code view's **Steps** side bar, the **⋯** menu of a wait, or of a branch, loop, parallel or try/catch, has two ways to add:

- **New node after…** adds a step that runs after the whole block.
- **Add to a path** lists each path. A path that has steps gets the new step first. An empty path, such as an unconnected on-timeout path, starts with it. A parallel also offers a new path.

Like every change in Code, it waits for Save.

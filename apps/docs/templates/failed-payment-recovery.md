---
title: Failed payment recovery
---

# Failed payment recovery

This template emails a customer whose payment failed, then waits 3 days for a `payment-succeeded` event. If the event arrives, the run records the recovery. If it does not, the run downgrades the account. It is in the **Billing** tab of the [template picker](./index.md#pick-a-template).

## The graph

```mermaid
flowchart TD
  A[read_invoice] --> B[email_customer]
  B --> C{wait_for_payment}
  C -->|event| D[payment_recovered]
  C -->|timeout| E[downgrade_account]
```

## What each node does

| Node                | Type           | What it does                                                                                                          |
| ------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------- |
| `read_invoice`      | Step           | Reads Stripe's `invoice.payment_failed` event from `event.payload` and returns `invoiceId`, `customerId` and `email`. |
| `email_customer`    | Resend         | Sends "Your payment didn't go through" to the invoice's email. The sender is the placeholder `you@example.com`.       |
| `wait_for_payment`  | Wait for Event | Waits up to 3 days for an event of type `payment-succeeded`. It has an on-event path and an on-timeout path.          |
| `payment_recovered` | Step           | Runs when the event arrives. Returns `{ status: "recovered", invoiceId }`.                                            |
| `downgrade_account` | Step           | Runs on timeout. Returns `{ status: "downgraded", customerId }`. It holds a `// TODO:` to downgrade the account.      |

## What to fill in

- Set the Resend sender in `email_customer` to an address you own.
- Replace the TODO in `downgrade_account` with the call that downgrades or pauses the account in your app.
- In your `handlers/fetch.ts`, check Stripe's `Stripe-Signature` header before you start the workflow. The template's own `// TODO:` says anyone can post a fake event to a public URL. See [Inbound webhook handler](./inbound-webhook-handler.md) for a signature check.
- Install the Resend node if your organization does not have it. See [Marketplace](../nodes/marketplace.md).

## Variables

| Name             | Read by          |
| ---------------- | ---------------- |
| `RESEND_API_KEY` | `email_customer` |

Set it with **Variables** in the editor, or at a higher level. See [Secrets and variables](../building-workflows/secrets.md).

## Run it

The template sets nothing on the Trigger node, which takes any payload until you declare inputs. The first step reads `event.payload.data.object`, so the run needs Stripe's event as its payload. After you deploy, start a run from the dashboard, or with an access key:

```bash
curl -X POST http://localhost:8080/api/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{ "data": { "object": { "id": "in_123", "customer": "cus_123", "customer_email": "ada@example.com" } } }'
```

In the dashboard, click **Run** in the workflow's header and paste the same JSON as the payload. See [Triggering](../building-workflows/triggering.md).

The answer holds the run's `instanceId`. While the run waits, send the event to it:

```bash
curl -X POST http://localhost:8080/api/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "send-event",
    "instanceId": "9d3f1a2b-4c5e-6d7f-8a9b-0c1d2e3f4a5b",
    "type": "payment-succeeded",
    "payload": {}
  }'
```

The run then takes the event path. If no event arrives in 3 days, it takes the timeout path. See [Triggers](../api/triggers.md#sending-events-to-a-waiting-run). Self-hosted, the address is `<your address>/api/run/<workflow-id>`.

## Generated code

This is the generated workflow, trimmed to the lines that matter. The wait returns a symbol when it times out, so the check on `typeof` picks the path. Each step's code is in its own file, `steps/<id>.ts`.

```typescript
// awaitstep/workflow.ts
const read_invoice = await flow.step(
  'read_invoice (read_invoice)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  (ctx) => $read_invoice(stepArgs({ env, event, inputs: {}, ctx })),
)

const email_customer = await flow.step('email_customer (email_customer)', () =>
  $email_customer({ env, inputs: { read_invoice } }),
)

const wait_for_payment = await waitForEventOrTimeout(flow, 'wait_for_payment (wait_for_payment)', {
  type: 'payment-succeeded',
  timeout: '3 days',
})
if (typeof wait_for_payment === 'symbol') {
  const downgrade_account = await flow.step(/* ... */)
} else {
  const payment_recovered = await flow.step(/* ... */)
}
```

The Resend node's code comes from its registry template, not from your workflow. See [Node types](../concepts/node-types.md#wait-for-event) for the wait helper.

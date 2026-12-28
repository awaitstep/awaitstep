---
title: Inbound webhook handler
---

# Inbound webhook handler

This template checks a webhook's signature, then routes the event by its type. It is in the **Integrations & ops** tab of the [template picker](./index.md#pick-a-template).

## The graph

```mermaid
flowchart TD
  A[verify_signature] --> B{route_event}
  B -->|user_created| C[handle_user]
  B -->|order_paid| D[handle_order]
  B -->|other| E[ignore_event]
```

## What each node does

| Node               | Type   | What it does                                                                                                                                           |
| ------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `verify_signature` | Step   | Takes `rawBody` and `signature` from `event.payload`, checks a base64 HMAC-SHA256 of the body with `WEBHOOK_SECRET`, and returns `{ id, type, data }`. |
| `route_event`      | Branch | Three paths: `user_created` when the type is `user.created`, `order_paid` when it is `order.paid`, and `other` as the else.                            |
| `handle_user`      | Step   | Holds a `// TODO:` to create the user in your app.                                                                                                     |
| `handle_order`     | Step   | Holds a `// TODO:` to mark the order paid in your app.                                                                                                 |
| `ignore_event`     | Step   | Returns `{ ignored: <type> }` for any other event.                                                                                                     |

`verify_signature` has its retries set to 0. A request with a bad signature does not get better on a retry.

## What to fill in

- Change the check to match your provider's signing scheme. The template checks a base64 HMAC-SHA256 of the body. Stripe, for one, signs `timestamp.body` in hex and sends it in the `Stripe-Signature` header.
- Reject old timestamps, so a captured request cannot be replayed. The step has a `// TODO:` for it.
- Skip events you have already handled. The step has a `// TODO:` to store the event id.
- Change the path conditions in `route_event` to your own event types.
- Fill in `handle_user` and `handle_order`.

## Variables

| Name             | Read by            |
| ---------------- | ------------------ |
| `WEBHOOK_SECRET` | `verify_signature` |

Set it with **Variables** in the editor, or at a higher level, as a secret. See [Secrets and variables](../building-workflows/secrets.md).

## Run it

The step needs the raw request body and the signature header as the payload. The default fetch handler parses the body, so this template needs a handler of your own. Open `handlers/fetch.ts` in **Code** and pass both values on. The header name depends on your provider. This handler does not call the Trigger node, so **Save** asks you to confirm, and the node's method and input checks do not run. That is what you want here, because the step checks the signature itself:

```typescript
import { startWorkflow } from '#awaitstep/workflow'
import type { FetchContext } from '#awaitstep/runtime'

export default async function ({ request, env }: FetchContext<Env>): Promise<Response> {
  const rawBody = await request.text()
  const signature = request.headers.get('X-Signature')
  return Response.json(await startWorkflow(env, { rawBody, signature }))
}
```

This handler is an example for you to adapt. It is not part of the template. The workflow needs a URL of its own for a provider to call it. See [Trigger node and handlers](../building-workflows/handlers.md), [Triggering](../building-workflows/triggering.md) and [Custom routes](../building-workflows/custom-routes.md).

To try the workflow without a provider, post a payload to the run endpoint with an access key. The signature must match a base64 HMAC-SHA256 of `rawBody`, made with your `WEBHOOK_SECRET`:

```bash
curl -X POST http://localhost:8080/api/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{ "rawBody": "{\"id\":\"evt_1\",\"type\":\"user.created\"}", "signature": "<base64 HMAC>" }'
```

See [Triggers](../api/triggers.md). Self-hosted, the address is `<your address>/api/run/<workflow-id>`.

## Generated code

The generated workflow, trimmed. The branch is an `if` chain, and each path is a step.

```typescript
// awaitstep/workflow.ts
const verify_signature = await flow.step(
  'verify_signature (verify_signature)',
  { retries: { limit: 0, delay: '5 seconds' } },
  (ctx) => $verify_signature(stepArgs({ env, event, inputs: {}, ctx })),
)

if (verify_signature.type === 'user.created') {
  const handle_user = await flow.step(/* ... */)
} else if (verify_signature.type === 'order.paid') {
  const handle_order = await flow.step(/* ... */)
} else {
  const ignore_event = await flow.step(/* ... */)
}
```

The signature check is in `steps/verify_signature.ts`. See [Branching](../building-workflows/branching.md).

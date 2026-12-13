---
title: Webhooks
---

# Webhooks

## Outgoing webhooks

AwaitStep does not send outgoing webhooks from the platform itself. There are no callbacks or webhook subscriptions for run lifecycle events (started, completed, errored, and so on). A workflow that fails sends a notice to the Inbox and by email, not to a URL.

If you need to be notified when a run finishes, you have two options:

- **Poll the run endpoint.** See [Triggering Runs via API](./triggers.md) for a polling example.
- **Add a final step to your workflow.** Place an HTTP Request node at the end of your workflow that sends a request to your endpoint. This is the recommended approach.

### Notify your server on completion

Add an **HTTP Request** node as the last step in your workflow:

| Field   | Value                                                                 |
| ------- | --------------------------------------------------------------------- |
| Method  | `POST`                                                                |
| URL     | `https://your-server.example.com/webhooks/workflow-complete`          |
| Headers | <code v-pre>{"Authorization": "Bearer {{env.WEBHOOK_SECRET}}"}</code> |
| Body    | `{"workflowId": "...", "status": "complete"}`                         |

This gives you full control over the payload and authentication. Turn on **Durable** for the node if the request should retry when your server is down.

## Incoming webhooks

A workflow has no public URL by default. It deploys with `workers.dev` and preview URLs off, and AwaitStep starts its runs through Cloudflare's API. A workflow becomes a webhook endpoint once it has a URL of its own: a route, a custom domain, or `workers.dev` turned on. A request to that URL reaches the workflow's `handlers/fetch.ts`.

A function is different: it keeps `workers.dev` on by default, so it has a URL as soon as it is deployed.

### How it works

1. Open the workflow's **Deploy** page and, in the **Settings** card, add a route or a custom domain under **Routing**, or turn on `workers.dev` under **Preview & access**. See [Custom routes](/building-workflows/custom-routes).
2. Deploy.
3. Register the URL as a webhook endpoint in the sending service (GitHub, Stripe, Shopify, and so on).

With the default `handlers/fetch.ts`, a request on the Trigger node's method (`POST` unless you changed it) is checked against the node's inputs, starts a new workflow instance with that data as params, and is answered with what `startWorkflow` returns for the new instance. A request that breaks the inputs is `422`. See [Trigger node and handlers](/building-workflows/handlers). A GET request with `?instanceId=` reports that instance's status.

Runs started this way are not recorded in AwaitStep's Runs. Runs started through `POST /api/run/:workflowId` are, because AwaitStep names the run's instance in a header, and the first instance the handler creates takes it. See [Triggering Workflows](/building-workflows/triggering).

:::warning The URL is public
Anyone who can reach a route, a custom domain or `workers.dev` can call the handler. Check what you need to (a signature, a shared secret) in `handlers/fetch.ts` before you start a run.
:::

### Customising the handler

The default handler starts an instance for any request that passes the Trigger node's checks, and it does not know who sent it. To change it, open `handlers/fetch.ts` in Code and keep calling `httpTrigger`, or call `readInputs` and answer yourself. You can:

- Validate a signature before accepting the webhook
- Extract specific fields from the request body
- Filter out event types you don't care about

### Responding quickly

The default handler starts a workflow instance and answers right away. The work of the workflow runs afterwards in the Workflow runtime, so the sender is not kept waiting. A sending service that needs a fast `200 OK` fits this model: answer, then process durably.

## REST API trigger as an alternative

If you want a key to decide when a workflow starts, without giving the workflow a public URL, use `POST /api/run/:workflowId`. See [Triggering Runs via API](./triggers.md).

---
title: Run endpoint
---

# Run endpoint

One endpoint lets an API key start a workflow run, send an event to a waiting run, or call a function: `POST /run/:workflowId`. The workflow or function must be deployed first.

## Address

| Where           | Address                                       |
| --------------- | --------------------------------------------- |
| AwaitStep Cloud | `https://run.awaitstep.dev/run/<workflow-id>` |
| Self-hosted     | `<your address>/api/run/<workflow-id>`        |

Self-hosted, it is a normal route of the API. Every example below works with the self-hosted address in place of the Cloud one.

## What the key needs

The key needs `workflows:run`, and it must be a project or workspace key. An organization key answers `403`. A signed-in session answers `401` `{ "error": "Use an API key" }`. See [API keys](./keys) for how to make one.

The workflow is named by its id, so the request needs no `?projectId=` or `?workspaceId=`. A workflow the key does not reach is `404`.

```bash
curl https://run.awaitstep.dev/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey"
```

## Check a key first

`GET /run/:workflowId` asks whether the key may run the workflow. It makes the same checks as the `POST` and starts nothing.

```json
{
  "workflowId": "wf_abc123",
  "kind": "workflow",
  "organizationId": "org_1",
  "projectId": "prj_1",
  "key": { "id": "key_1", "expiresAt": null, "readsRuns": true },
  "live": { "connectionId": "conn_xyz789", "provider": "cloudflare" }
}
```

`kind` is `workflow` or `script` (a function). `key.readsRuns` says whether the key also holds `runs:read`. `live` is the account the newest live deploy went out on, or `null` when it is not live there. A key that could not run the workflow gets the `401`, `403` or `404` the `POST` gives.

## Parameters

| Param        | In    | Description                                                                                   |
| ------------ | ----- | --------------------------------------------------------------------------------------------- |
| `account`    | query | A connection ID to run on. Without it, the account of the newest live deploy is used          |
| `instanceId` | body  | Names the run's instance: up to 100 letters, digits, `-` or `_`. Without it, a new id is made |

With `?account=`, the workflow must be live on that account. The body is capped at 100 KB.

## Start a workflow

The JSON body is the run's params. The workflow reads it as `event.payload`. An empty body runs with no params.

```bash
curl -X POST "https://run.awaitstep.dev/run/wf_abc123?account=conn_xyz789" \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{ "instanceId": "order-42", "orderId": "ord_001", "amount": 4999 }'
```

A workflow with no URL of its own, which is the default, is started through Cloudflare's API. The answer is `201`:

```json
{ "runId": "run_7", "instanceId": "order-42", "status": "queued" }
```

Poll with the `runId`, not the `instanceId`. See [Polling run status](./triggers#polling-run-status).

A workflow has a URL of its own once it has a route, a custom domain or `workers.dev` turned on (see [Custom routes](/building-workflows/custom-routes)). Then the request goes through the workflow's `handlers/fetch.ts`, with the body bytes, the `Content-Type` and the query string (without `account`) as sent. The answer is the handler's own. The run's id is in the `X-AwaitStep-Run-Id` header, and when a run started, `X-AwaitStep-Instance-Id` names its instance. A handler that starts nothing is recorded as a call, with the handler's status and body.

### Workflows with a Trigger node

When the deployed version has a Trigger node with HTTP on and the workflow has a URL of its own, the call goes to that URL on the trigger's method, and the entry checks the inputs. For a `GET` or `DELETE` trigger, send a flat JSON object. AwaitStep moves its values into the query string. A nested object or list is `422`. See [Trigger node and handlers](/building-workflows/handlers).

Without a URL of its own, or with HTTP off, a workflow's run starts through Cloudflare's API and AwaitStep checks the body against the trigger's inputs first. Defaults are filled in and undeclared keys are dropped. A body that breaks the inputs is `422`, naming each field:

```json
{
  "error": "The inputs are not valid",
  "fields": [{ "path": "email", "message": "Invalid email address" }]
}
```

A function with HTTP off cannot be called: `409`.

## Send an event

A run that waits at a **Wait for Event** node resumes when you send it an event. Use the same endpoint, with `action: "send-event"`:

```bash
curl -X POST https://run.awaitstep.dev/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "send-event",
    "instanceId": "order-42",
    "type": "approval-decision",
    "payload": { "approved": true }
  }'
```

`type` is the node's Event Type: up to 100 letters, digits, `-` or `_`. The query form `?action=send-event&instanceId=…&type=…` also works, with the body as the payload.

| Status | Body                                | When                                           |
| ------ | ----------------------------------- | ---------------------------------------------- |
| `200`  | `{ "ok": true }`                    | The event was sent. No run is recorded for it  |
| `400`  | `{ "error": "…" }`                  | `instanceId` or `type` is missing or not valid |
| `404`  | `{ "error": "Instance not found" }` | No such instance                               |

When the workflow has a URL of its own, the body goes to `handlers/fetch.ts` like any other, and the handler answers. The worker's built-in route answers `{ "ok": true }` unless `handlers/fetch.ts` takes `sendEvent` or `getInstance` from `#awaitstep/workflow`. Then the handler owns the request.

::: warning A worker's own URL is public
Anyone who can reach it can call the handler, send the built-in send-event body, or name an instance id. An id you choose, such as `order-42`, is not a secret. A wait that only you may resume needs a check of its own in `handlers/fetch.ts`.
:::

## Call a function

For a function, the body is sent on as it is, bytes with its `Content-Type` (JSON when none is given). The answer is the function's own:

- Its status, `Content-Type` and body. The first 100 KB of the body is returned. `X-AwaitStep-Body-Truncated: true` says it was cut.
- The call's id in `X-AwaitStep-Run-Id`. The call is recorded as a run whose instance id starts with `call_`. On AwaitStep Cloud, calls are counted instead; see [Run lifecycle](/concepts/run-lifecycle).
- A redirect keeps its status, but its target is in `X-AwaitStep-Function-Location`, never `Location`.
- `Content-Security-Policy: default-src 'none'; sandbox`. Other response headers are not passed on.

A function that answers `500` answers `500` here, and the run is `errored`. If the function gives no answer within 30 seconds, the answer is `504`:

```json
{ "error": "The function didn’t answer within 30 s.", "runId": "run_8" }
```

A function is called at its deploy's custom domain, else its route's URL, else its `workers.dev` address. A deploy with none of these, or whose URL is not https on a public host name, answers `400`. See [Functions](./rest#functions).

## Errors

Errors come as `{ "error": "…" }`.

| Status | When                                                                                                                                             |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `400`  | The body is over 100 KB, or is not JSON for a workflow with no URL of its own. `Content-Type` is not a media type. A function has no URL to call |
| `401`  | A session was used, or the key is invalid or expired                                                                                             |
| `403`  | The key lacks `workflows:run`, or is an organization key                                                                                         |
| `404`  | The workflow is not found, or is not live on any account, or not live on the account named by `?account=`                                        |
| `409`  | The `instanceId` is already in use, or a function has HTTP off                                                                                   |
| `422`  | The `instanceId` is not valid, or the body breaks the Trigger node's inputs                                                                      |
| `429`  | The provider is busy, or the rate limit is used up                                                                                               |
| `502`  | Cloudflare refused to start the run. Nothing is recorded                                                                                         |
| `504`  | A function did not answer within 30 seconds                                                                                                      |

A call that is refused records nothing.

## Rate limits

`POST /run/:workflowId` is limited to 30 requests a minute per user. Every route also has a limit of 200 requests a minute per IP. Past either, the answer is `429` with a `Retry-After` header.

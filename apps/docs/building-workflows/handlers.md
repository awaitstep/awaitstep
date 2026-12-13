---
title: Trigger node and handlers
---

# Trigger node and handlers

The Trigger node says how a workflow or function starts: the inputs a run takes, whether an HTTP request starts it, and its [schedules](../deploying/schedules.md). Handlers are the files under `handlers/` that answer a request, a schedule or a queue message. The node's checks run inside two of them, `handlers/fetch.ts` and `handlers/scheduled.ts`.

## The node

A new workflow or function starts with a Trigger node: HTTP on, the `POST` method, no inputs and no schedule. It is not a step. The canvas draws it above the first node, with a line that says what it does, such as `POST · 2 inputs · 1 schedule` or `No HTTP`. A red dot on the node means it has a problem. Click it to open its settings.

A workflow has at most one. To remove it, use **Remove trigger** in its settings. To bring it back, click **Add trigger** in the node palette, or in Code's **Steps** view. A workflow saved before the node existed has none until you add one, and keeps starting as it did.

The panel has three tabs:

| Tab          | What it sets                                               |
| ------------ | ---------------------------------------------------------- |
| **Inputs**   | The values a run takes, and the rules each one meets       |
| **HTTP**     | Whether a request starts a run, and with which method      |
| **Schedule** | Cron schedules. See [Schedules](../deploying/schedules.md) |

Changes wait for **Save**, like any other edit. A save is refused when the node starts nothing: HTTP is off and there is no schedule. The panel says "The Trigger node starts nothing: turn on HTTP or add a schedule", and so does the API (`400`, with `trigger` as the path).

## Inputs

Click **Add input** and give it a name and a type. A run is checked against the inputs before it starts, and the values arrive in your steps as `event.payload.<name>`.

- With no inputs, a run takes whatever it is sent.
- With inputs, a run must send each required one. Anything not declared is dropped, and a default fills in a value that is left out.
- A name is a JavaScript identifier: letters, digits, `_` or `$`, not starting with a digit. It cannot be `instanceId`, which names the run, or a name every object already has, such as `constructor` or `toString`.
- An input is required unless you turn **Required** off. A **Default** is only for an optional input, and it must pass the input's own rules.
- A workflow can have up to 100 inputs.

| Type         | Rules you can set                                                                   |
| ------------ | ----------------------------------------------------------------------------------- |
| Text         | **Allowed values**, **Format**, **Min characters**, **Max characters**, **Pattern** |
| Number       | **Minimum**, **Maximum**                                                            |
| Whole number | **Minimum**, **Maximum**                                                            |
| True / false | None                                                                                |
| List         | **Each item**: anything, or a type                                                  |
| Object       | None. It takes any object                                                           |

For text, **Format** is **Email**, **URL** (web addresses, `http` or `https`, only), **UUID** or **Date and time** (ISO 8601, with an offset allowed). **Allowed values** replaces the other text rules, so set one or the other. **Pattern** is a regular expression the text must match. Lookarounds and backreferences are not supported, and the save says so. A pattern holds up to 500 characters, and all of a Trigger node's patterns up to 1,000 together. A text checked against a pattern holds up to 1,000 characters, and one request or run checks up to 10,000 characters against patterns in all.

The node's problems show beside the tab that can fix them, and on the node.

## HTTP

Turn **Start over HTTP** on and pick the **Method**: `POST`, `GET`, `PUT`, `PATCH` or `DELETE`. The node answers only that method.

| Method                 | Where the inputs arrive                                                     |
| ---------------------- | --------------------------------------------------------------------------- |
| `POST`, `PUT`, `PATCH` | In the request body, as JSON                                                |
| `GET`, `DELETE`        | In the query string, such as `?email=a@b.co`. Values are read as their type |

A `GET` or `DELETE` URL cannot carry an object or a list, so a node that uses one of those methods cannot have inputs of those types. The save is refused until you use `POST`.

The node does not give the workflow a public URL. A workflow has none by default; see [Custom routes](./custom-routes.md). Once it has one, anyone who can reach it can start a run, so the node's checks are about the shape of the request, not who sent it. For that, add your own check in `handlers/fetch.ts` (see below).

What the entry answers:

| Case                                     | Status | Body                                                                                       |
| ---------------------------------------- | ------ | ------------------------------------------------------------------------------------------ |
| A workflow run starts                    | `202`  | What `startWorkflow` returns for the new instance                                          |
| A function runs                          | `200`  | The function's returned values                                                             |
| A different method                       | `405`  | `{ "error": "Send a POST request" }`, with an `Allow` header                               |
| The body is not JSON                     | `400`  | `{ "error": "The body must be JSON" }`                                                     |
| An input breaks its rules, or is missing | `422`  | `{ "error": "The inputs are not valid", "fields": [{ "path": "email", "message": "…" }] }` |
| The `instanceId` is not valid            | `422`  | A message that says what an id takes                                                       |

A missing required input has the message `Required`. A value of `null` for an optional input counts as not sent. In a query string, an empty value counts as not sent, and `true`, `1`, `false` and `0` are read as booleans.

A body or query can carry an `instanceId` to name the run. It takes up to 100 letters, digits, `-` or `_`, and does not start with `-`.

A workflow whose method is not `GET` still answers `GET ?instanceId=<id>` with that instance's status, or `404` with `Instance not found`.

With HTTP off, every request gets `404` with "This workflow has no HTTP trigger" ("This function has no HTTP trigger" for a function). A run can still start from a schedule or from AwaitStep, and waiting runs still get their events.

Runs started from AwaitStep, with **Run** in the dashboard or with `POST /api/run/:workflowId`, are checked against the same inputs. See [Run endpoint](../api/run.md).

## Handler files

A project can hold these files under `handlers/`. Each has a default export, and the file name is what the deploy reads.

| File                        | Runs on                                |
| --------------------------- | -------------------------------------- |
| `handlers/fetch.ts`         | An HTTP request                        |
| `handlers/scheduled.ts`     | Each of the node's schedules           |
| `handlers/queue/<queue>.ts` | A message on that queue                |
| `handlers/shared.ts`        | Nothing. Code the other handlers share |

You edit them in [Code](./code-view.md). Each entry has one file. The [Project files API](../api/project-files.md) has the rules for paths and queue names.

Delete a queue's file and deploy again, and the worker is detached from that queue, so its messages are no longer sent to a worker that cannot take them. The deploy says which queue it detached, and the audit log keeps it. This also removes a consumer added to the worker by hand in Cloudflare for a queue the project has no file for. If the queues could not be read or the queue could not be detached, the deploy still succeeds and shows a warning. A token that cannot read queues is skipped without one: remove the consumer in Cloudflare yourself if an earlier token attached it.

With a Trigger node, saving writes the node's own versions of two of them, unless you changed those files. `handlers/fetch.ts` calls the node's HTTP answer:

```typescript
import httpTrigger from '#awaitstep/trigger'
import type { FetchContext } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'

export default async function (context: FetchContext<Env>): Promise<Response> {
  return httpTrigger(context)
}
```

While the node has schedules, `handlers/scheduled.ts` starts a run for each one:

```typescript
import { runTrigger } from '#awaitstep/trigger'
import type { ScheduledContext } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'

export default async function ({ env, params }: ScheduledContext<Env>): Promise<unknown> {
  return runTrigger(env, params)
}
```

Both are plain files, and the node's settings keep applying while they call the node:

- `httpTrigger` answers as the node is set up: the method, the input checks and the status in the table above.
- `readInputs(request)` checks a request against the inputs and returns the values, or the `Response` to send back. Use it to take the inputs and answer yourself.
- `runTrigger(env, params)` checks `params` as a request would be, fills in defaults and starts the run. It works whether HTTP is on or off. Inputs that break the rules throw an error that lists each one.

`#awaitstep/trigger` and the validator it uses, `#awaitstep/inputs`, are generated from the node. They are read-only and rebuilt on every generate.

### Add your own checks

Change `handlers/fetch.ts` and keep calling `httpTrigger`. This one turns away a request without the right token before the node's checks run:

```typescript
import httpTrigger from '#awaitstep/trigger'
import type { FetchContext } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'

export default async function (context: FetchContext<Env>): Promise<Response> {
  const token = context.request.headers.get('Authorization')
  if (token !== `Bearer ${context.env.WEBHOOK_TOKEN}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return httpTrigger(context)
}
```

Keep secrets in [variables](./secrets.md).

### What happens when a handler stops calling the node

A handler of your own is allowed. If `handlers/fetch.ts` does not call the node, it answers instead, and the node's method and input checks do not run. The same goes for `handlers/scheduled.ts` and the schedules' inputs.

- Code shows a note above the file while it has a Trigger node: "The Trigger node answers requests here. Keep calling it so its method and input checks run." changes to "This file doesn’t call the Trigger node, so its method and input checks won’t run."
- **Save** asks "Change how runs start?" the first time a file stops being the node's own, and whenever one stops calling the node.
- The **Problems** list warns about it.
- A project that still has the old annotated `handlers.ts` answers from that file, whatever the node says.

Other saves that change how runs start ask the same question. Autosave never makes these changes for you: while the Trigger node has unsaved edits on a workflow that has versions, press **Save**.

- **Adding the node to a workflow that already has versions.** The dialog names each changed entry file that the node's own would replace. **Save** replaces them, and the old files stay in the previous version. A file that already calls the node is kept.
- **Removing a node that has inputs, schedules or HTTP settings.** HTTP goes back to the default handler, with no input checks, and the schedules stop at the next deploy. A deploy is refused while a changed handler still imports `#awaitstep/trigger`, because the module is only generated while the node is there. The message names the file.
- **Removing the last schedule while you have changed `handlers/scheduled.ts`.** The file stays, and deploys fail until you delete it or add a schedule back.
- **Turning HTTP off while your own `handlers/fetch.ts` does not call the node.** That file still answers requests.
- **Deleting an entry file the node needs.** The save writes it back.

### Packages

The node's checks use `zod` and `re2js`, and a deploy of a workflow with a Trigger node adds both. If the workflow's `package.json` asks for another major version of either, the deploy is refused with a message that says which. Use a `zod` 4 range (and `re2js` 2), or remove the node.

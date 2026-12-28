# Operate a deployed workflow

Everything here changes something outside the graph: a live worker, a running
instance or the workflow itself. Do none of it until the user asks, and report
the response, not what you expected.

Start every task here with `GET /workflows/$WF/full`. Its `liveDeployments`
lists one row per account the workflow is live on: `id` is the connection id
the calls below take, `version` the version that account runs.

## Triggers

A deployed workflow starts in one of three ways.

| Trigger         | Where it is set                                                      |
| --------------- | -------------------------------------------------------------------- |
| An API key      | `POST /run/:workflowId` (`workflows:run`); see the main skill        |
| A cron schedule | the IR's `trigger.schedules` (the Trigger node), below               |
| An HTTP request | the IR's `trigger.http`, or a `handlers/fetch.ts` the project writes |
| A queue         | a handler module (`handlers/queue/<name>.ts`) in the IDE             |

The Trigger node is the IR's `trigger` block (see references/ir.md). Handler
modules are project files; see `awaitstep-ide`
([handlers](https://docs.awaitstep.dev/skills/awaitstep-ide/references/handlers.md)).

### Cron schedules

Set `trigger.schedules` and save a version like any other change:

```json
{ "trigger": { "inputs": [], "http": { "method": "POST" }, "schedules": ["0 */6 * * *"] } }
```

- An entry is a cron expression (UTC) or `{ "cron", "timezone", "params" }`.
  `params` must pass `trigger.inputs`; save refuses one that doesn't. With
  `"paramsFrom": "handler"` instead, `handlers/scheduled.ts` supplies them.
- Removing every schedule: drop `schedules`. A trigger needs `http` or a
  schedule, so with HTTP off remove the whole trigger instead.
- The schedule takes effect on the **next deploy**. Say so. Every deploy
  writes these schedules over the deploy configuration's `cronTriggers`.
- What runs on each tick is `handlers/scheduled.ts` when the project has one
  (its `cron` tells the schedules apart); otherwise each tick starts a run with
  the schedule's `params`.
- To watch a schedule fire before a deploy, start the test session's schedules
  (`verify.md`). A test trigger does not start a workflow whose HTTP entry is off.

### One schedule, a run per item

One run per shop, customer or saved search needs one schedule, not one each.
Two entries with the same cron and timezone are refused on save ("is listed
twice"). `handlers/scheduled.ts` picks the items and starts a run for each:

```ts
import { runTrigger } from '#awaitstep/trigger'
import type { ScheduledContext } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'
import { shops } from '#modules/shops'

export default async function ({ env, scheduledTime }: ScheduledContext<Env>): Promise<unknown> {
  const hour = new Date(scheduledTime).getUTCHours()
  const due = shops.filter((shop) => shop.hourUtc === hour)
  const results = await Promise.allSettled(due.map((shop) => runTrigger(env, { shopId: shop.id })))
  const failed = results.filter((result) => result.status === 'rejected')
  if (failed.length > 0) {
    throw new Error(`${failed.length} of ${due.length} runs did not start: ${failed[0].reason}`)
  }
  return results.map((result) => (result.status === 'fulfilled' ? result.value : null))
}
```

- **Keep the inputs declared.** Declare what one run needs (`shopId`) in
  `trigger.inputs`. `runTrigger` checks each item against them before it starts
  the run, and `Inputs` types the steps.
- **Leave the schedule's `params` to the handler**:
  `{ "cron": "0 * * * *", "paramsFrom": "handler" }`. Without it, save asks the
  schedule for a `shopId`. On the canvas it is the switch "Inputs come from the
  handler". The first save writes a stock `handlers/scheduled.ts`; the check, a
  test session and a deploy refuse the schedule until you replace it with yours.
- **Keep to one schedule with this handler.** It runs for every schedule, so a
  second one due in the same minute starts each item again. With more than one,
  check `cron` first.
- `allSettled` starts the rest when one item is refused. The throw at the end
  puts the failure in the Worker's logs.
- Each run is recorded like any other, with its own retries. A plain
  `env.WORKFLOW.createBatch({ instances: [{ params }, …] })` is recorded too,
  but it skips the check before the start (the run fails in `Check inputs`
  instead) and the deploy's retention settings. It takes 100 at a time and
  doesn't throw for one it could not start: look in the answer's `errors`.
- Cloudflare limits how fast one workflow starts runs (100 a second at the time
  of writing). For a longer list, start them in groups.
- This is for a workflow. In a Function, `runTrigger` runs the whole graph
  inside the tick, once per item.

## Runs

```bash
curl -sS "$AWAITSTEP_API_URL/workflows/$WF/runs$SCOPE" -H "$AUTH"
curl -sS "$AWAITSTEP_API_URL/workflows/$WF/runs/$RUN$SCOPE" -H "$AUTH"
curl -sS "$AWAITSTEP_API_URL/workflows/$WF/runs/$RUN/steps$SCOPE" -H "$AUTH"
curl -sS -N "$AWAITSTEP_API_URL/workflows/$WF/runs/$RUN/stream$SCOPE" -H "$AUTH"
```

These need `runs:read`.

To start the same run again (`workflows:run`, and ask first), send its params
alone to the account it ran on:

```bash
PARAMS=$(curl -sS "$AWAITSTEP_API_URL/workflows/$WF/runs/$RUN/params$SCOPE" -H "$AUTH" | jq -c '.params')
CONN=$(curl -sS "$AWAITSTEP_API_URL/workflows/$WF/runs/$RUN$SCOPE" -H "$AUTH" | jq -r '.connectionId')
# Adds ?account= or &account= after any $SCOPE
curl -sS -X POST "$AWAITSTEP_API_URL/run/$WF${SCOPE:-?}${SCOPE:+&}account=$CONN" -H "$AUTH" \
  -H 'Content-Type: application/json' -d "$PARAMS"
```

Send `.params`, not the `{ "params": … }` wrapper. When it is `null` the input
was not kept: ask the user for it instead of starting a run with none.

### Pause, resume, terminate

```bash
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/runs/$RUN/pause$SCOPE" -H "$AUTH"
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/runs/$RUN/resume$SCOPE" -H "$AUTH"
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/runs/$RUN/terminate$SCOPE" -H "$AUTH"
```

- Each needs `workflows:run` and answers `200 { "ok": true }`.
- `409` means the instance is gone from the provider, so it cannot be paused or
  resumed. A terminate still stands then: the run is recorded as terminated.
  It also means the run's account was taken from the project: nothing changes
  the run there, so tell the user what the error says.
- `501` means the provider has no run control. `400 No connection` means the run
  was never started on an account (a test-session run).
- Terminate cannot be undone. Name the run and ask first.

## Roll back

There are two ways, and they differ:

- **Deploy an older version as it is.** Send its id; the editor's current
  version does not change:

  ```bash
  curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/deploy$SCOPE" -H "$AUTH" \
    -H 'Content-Type: application/json' \
    -d '{"connectionId":"<connection id>","versionId":"<version id>"}'
  ```

- An undeployed workflow usually has **one** version: a save overwrites the
  newest version until it has been deployed. There is nothing earlier to roll
  back to until a deploy freezes one.

- **Make an older version current again.** Revert copies its IR and project
  files into a new version (`workflows:write`), then deploy as usual:

  ```bash
  curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/versions/$VERSION/revert$SCOPE" -H "$AUTH"
  # 201 { "id": "…", "version": 7, …, "graphHash": "…" }
  ```

  Revert has no precondition and replaces the project files. Read `GET /full`
  first, tell the user what the current version holds, and keep the returned
  `graphHash` for the next save. Like a save, it may return `warnings`:
  for a call the reverted version cannot reach, which the deploy then refuses,
  and for a `${…}` that is sent as typed.

Either way, Library modules and custom nodes are **not** pinned: the deploy
takes their latest published version. Say this when a user expects a rollback
to restore library code.

## Cancel a deploy in progress

`POST /deploy-stream` sends a `started` event with the `deploymentId` first.
`GET /workflows/$WF/deployments` (`runs:read`) lists them, with each one's
status; there is no single-deployment read.

```bash
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/deployments/$DEPLOYMENT/cancel$SCOPE" -H "$AUTH"
# 202 { "status": "cancelling" }
```

- Needs `workflows:deploy`. Only when the user asks.
- `202` asks the deploy to stop; find it in the deployments list for how it
  ended.
- `409` means it is too late: the upload has started, it already finished, or
  it was interrupted. The message says which.

## Take down

```bash
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/takedown$SCOPE" -H "$AUTH" \
  -H 'Content-Type: application/json' -d '{"connectionId":"<connection id>"}'
```

- Needs `workflows:deploy`. One account at a time: repeat it for every
  `liveDeployments` row the user wants gone.
- `404` means the workflow was never deployed with that connection. `400`
  means the version live there is locked: tell the user. Only a person can
  unlock it, in the dashboard (a key's `{"locked": false}` answers `403`).
  `500` carries the provider's error; the worker is still live then. `422`
  means the account's saved credentials can't be read: tell the user to add
  its token again, or remove the deployment in the dashboard.
- The workflow, its versions and its deployment history stay.

## Rename, describe, share

```bash
curl -sS -X PATCH "$AWAITSTEP_API_URL/workflows/$WF$SCOPE" -H "$AUTH" \
  -H 'Content-Type: application/json' -d '{"name":"Order follow-up v2","description":"…"}'
```

- `workflows:write`. On Cloudflare the Worker and its Workflow are named by the
  workflow id, so a rename keeps both, and recorded runs keep the name they ran
  under. But the next deploy **exports the workflow's class under the new
  name**, and a Call Workflow node in another workflow still names the old
  class. Before renaming a deployed workflow, tell the user this and find the
  callers (their `sub_workflow` nodes' `workflowName`).
- A rename needs no new save; the next test-session start builds with the new
  name and replaces a live session (`reused: false`).
- Node names are separate and live in the IR.
- The same `PATCH` carries the workflow's variables; see the entry skill's
  [variables reference](https://docs.awaitstep.dev/skills/awaitstep/references/variables.md).
- `PUT /workflows/$WF/share` with `{"shared": true}` (or `false`) lists the
  workflow in the project's shared library for its other workspaces, and
  answers `{ "sharing": … }`. `409` means it moved meanwhile.

## Delete

```bash
curl -sS -X DELETE "$AWAITSTEP_API_URL/workflows/$WF$SCOPE" -H "$AUTH"
# 200 { "ok": true }, with brokenCallers when other workflows call it; 404 when it is already gone
```

- Needs `workflows:delete`. It stops every test session of the workflow.
- `400` while a locked version is live on any account; the sessions keep
  running then. A locked live version also refuses its take down; only the user
  can unlock it, in the dashboard.
- `409` while it is deployed on any account: take down each `liveDeployments`
  row first. A deleted workflow's Worker would keep running with nothing left
  to stop it.
- `brokenCallers` (`{ count, first }`) counts the workflows that call it and
  names the first you can see: their next deploy fails until they stop calling
  it. Tell the user.
- It cannot be undone. Name the workflow and ask first.

A single version is `DELETE /workflows/$WF/versions/$VERSION`. It is refused
with `400` for the current version, a locked one, one of the few newest (kept
for rollback; the message says how many) and one an account still runs. Read
`versions` and `liveDeployments` in `GET /full` before asking.

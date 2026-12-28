---
title: REST API
---

<style>
.api-method {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 0.75rem;
  font-weight: 700;
  font-family: var(--vp-font-family-mono);
  letter-spacing: 0.02em;
  vertical-align: middle;
  margin-right: 6px;
}
.api-method.get { background: #dbeafe; color: #1d4ed8; }
.api-method.post { background: #dcfce7; color: #166534; }
.api-method.patch { background: #fef3c7; color: #92400e; }
.api-method.put { background: #ede9fe; color: #5b21b6; }
.api-method.delete { background: #fee2e2; color: #991b1b; }
.dark .api-method.get { background: #1e3a5f; color: #93c5fd; }
.dark .api-method.post { background: #14532d; color: #86efac; }
.dark .api-method.patch { background: #422006; color: #fcd34d; }
.dark .api-method.put { background: #2e1065; color: #c4b5fd; }
.dark .api-method.delete { background: #450a0a; color: #fca5a5; }
.api-endpoint {
  font-family: var(--vp-font-family-mono);
  font-size: 0.95rem;
  vertical-align: middle;
}
.api-scope {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 0.7rem;
  font-weight: 600;
  background: var(--vp-c-default-soft);
  margin-left: 8px;
  vertical-align: middle;
}
</style>

# REST API

This page lists the endpoints an access key can call. Every path is under `/api`.

Your instance serves it at `<your address>/api`. The examples use `http://localhost:8080/api`.

The dashboard also uses endpoints that keys cannot reach: sign-in, the account, the Inbox, access key management, members and invites, and the data behind each page. They are not part of the public API, can change with the screen, and are not listed here. A key that calls one gets `403` `{ "error": "This endpoint is not available to access keys" }`. A path that exists only for other methods answers `405`. A path nothing answers is `404`.

## Authentication

Send the key as a bearer token. Keys start with `ask_`.

```bash
curl http://localhost:8080/api/workflows \
  -H "Authorization: Bearer ask_your_api_key"
```

Most endpoints take a key or a session cookie. A few take only one of them:

- `POST /run/:workflowId` takes a key only. A session gets `401`.
- Locks, moving a workflow or a project, and the dashboard's own trigger (`POST /workflows/:id/trigger`) take a session only. A key gets `403`. A key starts a run with `POST /run/:workflowId` instead.
- Creating, listing and revoking keys takes a session, and asks for a second step that a script cannot pass.

A key works from any origin (`Access-Control-Allow-Origin: *`). A page that holds a key shows it to everyone who loads the page, so give such a key only the permissions the page needs. A session cookie works only from the dashboard's own origins.

## Access keys

A key is created at one **level** (organization, project or workspace) and carries a set of permissions. A permission is a cell of `resource:action`. Each endpoint below names the cell it needs as <span class="api-scope">resource:action</span>. A key without it gets `403` `Access key lacks permission: resource:action`. The levels, the permission grid, expiry and revoking are on [access keys](./keys).

- Run control is `workflows:run`. Reading runs and deployments is `runs:read`.
- An organization key never reaches a workflow or any workspace route. A project or workspace key gets `403` on every `/projects/:id/...` route, so the project connection endpoints below take an organization key only.
- A project or workspace key may read the connections, nodes and marketplace its workflows deploy with through its own `workflows:read` cell, and resolve variables through `variables:read`.
- A key acts with the standing of whoever created it. It stops working (`401`) when it is revoked or its creator can no longer open its project or workspace. It is revoked for good when its creator leaves or is removed from the organization.

### Addressing

A project-level key reaches a set of projects, and a workspace-level key a set of workspaces. Every request is cut to that set, and a place outside it is `404`.

| Key reaches           | The request names                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| exactly one project   | nothing; the key's project is used                                                                |
| several projects      | `?projectId=<id>` (or `?org=<org slug>&project=<project slug>`); without one the request is `400` |
| exactly one workspace | nothing; the key's workspace is used                                                              |
| several workspaces    | `?workspaceId=<id>`; without one the request is `400`                                             |
| an organization key   | `?org=<slug>` or `?organizationId=<id>` on organization routes                                    |

A session names its project the same way, with `?projectId=` or `?org=` and `?project=`. On a project-level key or a session, `?workspaceId=<id>` (or `?workspace=<slug>`) narrows a request to one workspace of the project. An empty parameter counts as none.

A few endpoints name the workflow by id alone and need no project: `POST /run/:workflowId` and `GET /run/:workflowId`.

## Conventions

- **Errors.** Errors come as `{ "error": "…" }`. Some add `details` or the current state, such as `currentHash` or `currentGraphHash`.
- **Pagination.** Lists that page take `cursor` and `limit` (1 to 100, default 50) and answer `{ "data": [...], "nextCursor": "…" }`. `nextCursor` is `null` on the last page. A malformed cursor answers `422`. Not every list pages.
- **Body size.** A request body is capped at 1 MB. A larger one answers `413`.
- **Rate limits.** Every route has a limit of 200 requests per minute per IP. These routes have lower ones per user, and answer `429` with a `Retry-After` header past them. Workflow create and update, versions, files, and pause, resume and terminate have only the 200 limit.

| Routes                                                                                                                                                                                                                       | Limit         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `POST /run/:workflowId`, takedown, workflow delete, deploy cancel, share, project, workspace, variable and library writes, connection delete, project connection add, remove and defaults, test-session events and terminate | 30 per minute |
| `POST /deploy`, `POST /deploy-stream`, `POST /workflows/:workflowId/test-sessions`                                                                                                                                           | 10 per minute |
| `POST /connections`, `PATCH /connections/:id`, `POST /connections/verify-token`, `POST /projects/:id/connections/new`, `PATCH /projects/:id/connections/:connectionId`                                                       | 10 per minute |
| `POST /marketplace/install`, `update`, `uninstall`                                                                                                                                                                           | 10 per minute |
| `POST /test-sessions/:sessionId/trigger`                                                                                                                                                                                     | 1 per second  |

---

## Workflows

A workflow has `kind: "workflow"` (a durable run with steps, sleeps and events) or `kind: "script"` (a [function](#functions)).

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows</span> <span class="api-scope">workflows:read</span>

List the project's workflows.

| Param                       | In    | Description                     |
| --------------------------- | ----- | ------------------------------- |
| `cursor`, `limit`           | query | Paging                          |
| `kind`                      | query | `workflow` or `script`          |
| `workspace` / `workspaceId` | query | Only this workspace's workflows |

Each row carries `workspaceId`, `deployedVersion`, `deployStatus`, `recentRunStatuses` (the last ten finished runs, newest first), `lastRunStatus`, `lastRunAt` and `sharing`.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:id</span> <span class="api-scope">workflows:read</span>

One workflow.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:id/full</span> <span class="api-scope">workflows:read</span>

A workflow with its current version. The answer has `workflow`, `handlers` (`modules`, `consumedQueues`), `version`, `graphHash`, `versions` (summaries of up to 100 versions) and `liveDeployments` (what is live on each account, newest first). `?version=<versionId>` loads another version.

`graphHash` covers the graph only. Send it back as `baseGraphHash` when you save, so a save made from this load is refused if the workflow changed meanwhile. It is `null` while the workflow has no version.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows</span> <span class="api-scope">workflows:write</span>

Create a workflow or function. Answers `201`.

```json
{
  "name": "My Workflow",
  "description": "",
  "kind": "workflow",
  "workspaceId": "ws_..."
}
```

`name` is 1 to 255 characters and `description` up to 1,000. `kind` is `workflow` (default) or `script`, and cannot change later. `workspaceId` is optional: it falls back to the `workspace` or `workspaceId` query parameter, then to the project's oldest workspace. A workspace outside the project is `404`. `403` when the caller cannot build there.

### <span class="api-method patch">PATCH</span> <span class="api-endpoint">/workflows/:id</span> <span class="api-scope">workflows:write</span>

Update `name`, `description`, `envVars` or `deployConfig`. Changing `deployConfig` also takes `workflows:deploy`, since its route is deployed to accounts with no settings stored; the stored route sent back unchanged is fine.

```json
{
  "name": "Updated name",
  "envVars": [{ "name": "REGION", "value": "eu", "isSecret": false }],
  "envVarsBase": "…"
}
```

- `envVars` replaces the whole list. Names are capital letters, digits and underscores, and appear once. A name starting with `SECRET_` must have `isSecret: true`. A value is up to 10,000 characters.
- Secrets read back as a mask. Send the mask unchanged, as a secret of the same name, to keep the stored value. A mask for any other name answers `400` and saves nothing.
- `envVarsBase` is the `envVars` string exactly as you last read it. If the stored variables differ now, the call answers `409` and saves nothing.
- `triggerCode` and `dependencies` are refused with `422`. Write `handlers/fetch.ts` and `package.json` instead (see [Project files](./project-files)). A workflow that still has older trigger code keeps deploying with it, and is converted first with `POST /workflows/:workflowId/project/convert-handlers`.

### <span class="api-method put">PUT</span> <span class="api-endpoint">/workflows/:id/share</span> <span class="api-scope">workflows:write</span>

Share a workflow or function to its project, or stop. Body `{ "shared": true }`. Answers `{ "sharing": { "sharedAt", "sharedBy": { "id", "name" } } }`, or `{ "sharing": null }` when off. The caller needs the share right in the workflow's workspace: a Viewer gets `403`. `409` when the workflow moved while the request ran.

### <span class="api-method delete">DELETE</span> <span class="api-endpoint">/workflows/:id</span> <span class="api-scope">workflows:delete</span>

Delete a workflow with its versions, deployments and runs. Answers `{ "ok": true }`, with `brokenCallers` when other workflows call it. `409` while it is deployed, or being deployed, on any account: take it down from each first with `POST /workflows/:workflowId/takedown`. `400` while a locked version is live on any of its accounts: a person unlocks it in the dashboard. A refused delete leaves the workflow's test sessions running.

---

## Functions

A function is a workflow with `kind: "script"`. It uses the same routes and versions, and compiles to a fetch-only Worker with no durable instance.

- **No durable nodes.** Validation rejects `sleep`, `sleep_until` and `wait_for_event` in a function.
- **No run lifecycle.** A function has no steps, and `pause`, `resume` and `terminate` do not apply to a call.
- **`kind` is fixed.** Set it when you create the function. `PATCH` with `kind` answers `422`, and saving or reverting to a document of the other kind answers `400 Invalid IR` on `kind`.
- **HTTP entry.** The entry is `handlers/fetch.ts`. A new function has a Trigger node, and its `handlers/fetch.ts` calls the node, which answers `Response.json(graph)`, where `graph` holds the nodes marked **Return this value**. With HTTP off on the node, a function cannot be called.
- **Calling it.** `POST /workflows/:id/trigger` answers `400` for a function: it is called, not triggered. Call it with [`POST /run/:workflowId`](./run) and a key, or send a request to its own URL. Both are recorded as runs; for its own URL, AwaitStep needs a [public address](/installation/environment-variables).

See [Compilation](/concepts/compilation#script-shape-kind-script) for the emitted Worker and [Triggers](./triggers#calling-a-function) for calling one.

---

## Versions

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/versions</span> <span class="api-scope">workflows:read</span>

List versions, newest first. Each has `createdBy` and `createdByName` (`null` when unknown).

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/versions/:versionId</span> <span class="api-scope">workflows:read</span>

One version: `id`, `workflowId`, `version`, `ir`, `locked`, `createdBy`, `createdByName`, `createdAt`. Generated code is never stored; read it with `GET /workflows/:workflowId/source`.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows/:workflowId/versions</span> <span class="api-scope">workflows:write</span>

Save an IR as a version. The IR is validated and stored. It is not compiled. See the [IR schema](./ir-schema) for what validation checks.

```json
{ "ir": {}, "baseGraphHash": "3f2a…" }
```

- While the latest version has never been deployed on any account, a changed IR replaces it in place and answers `200`. Once it has gone out, or while a deploy of it is running, a changed IR becomes the next version and answers `201`. An unchanged IR answers `200` and writes nothing.
- The answer is the version row plus `graphHash`, and `warnings` when there are any.
- With `baseGraphHash`, the save goes through only while the latest version's `graphHash` is the one you sent. Otherwise it answers `409` with `{ error, currentVersionId, currentGraphHash }` and writes nothing. Without it the last writer wins.
- `400` `Invalid IR` with `details` when validation fails. `422` `Invalid project file path` when `runtime.files` holds a path the file rules refuse. `422` `Invalid project files` when a file the save would add goes over the file size, number or total limits.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows/:workflowId/versions/commit</span> <span class="api-scope">workflows:write</span>

Snapshot the live project files into the current version. No body. It follows the same rule as a save: in place while the version never went out (`200`), as the next version once it has (`201`), and a no-op `200` when it already holds them. `404` when the workflow has no version.

### <span class="api-method patch">PATCH</span> <span class="api-endpoint">/workflows/:workflowId/versions/:versionId</span> <span class="api-scope">workflows:write</span>

Lock or unlock a version: `{ "locked": true }`. A locked version cannot be deleted. While it is live on an account it cannot be replaced or taken down there, and the workflow cannot be deleted. An access key can lock a version but not unlock it (`403`): only a person unlocks one, in the dashboard.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows/:workflowId/versions/:versionId/revert</span> <span class="api-scope">workflows:write</span>

Create a new version from an older one's IR. Answers `201` with the version and `graphHash`.

### <span class="api-method delete">DELETE</span> <span class="api-endpoint">/workflows/:workflowId/versions/:versionId</span> <span class="api-scope">workflows:delete</span>

Delete a version. Answers `{ "ok": true }`. It answers `400` for the active version, a version live on any account or being deployed right now, a locked version, and any of the three newest versions. Deployments and runs keep the deleted version's number.

---

## Source and project files

These endpoints read what a workflow generates and manage the files you write. The full rules, headers and examples are in [Project files](./project-files).

| Endpoint                                                                                    | Scope                               | Purpose                                                                                   |
| ------------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------- |
| <span class="api-method get">GET</span> `/workflows/:workflowId/source`                     | `workflows:read` and `library:read` | The generated source for a version, read-only. `?versionId=` picks one                    |
| <span class="api-method get">GET</span> `/workflows/:workflowId/source/modules`             | `workflows:read` and `library:read` | The library modules named in `?slugs=` (up to 100), as the next deploy would resolve them |
| <span class="api-method post">POST</span> `/workflows/:workflowId/source/check`             | `workflows:read`                    | Everything `GET /source` finds, without the source. Read-only, takes candidate files      |
| <span class="api-method get">GET</span> `/workflows/:workflowId/project`                    | `workflows:read`                    | The project's files, conventions and limits                                               |
| <span class="api-method get">GET</span> `/workflows/:workflowId/files/*`                    | `workflows:read`                    | Read one file, with an `ETag`                                                             |
| <span class="api-method put">PUT</span> `/workflows/:workflowId/files/*`                    | `workflows:write`                   | Create or replace one file (`If-None-Match: *` creates, `If-Match` replaces)              |
| <span class="api-method delete">DELETE</span> `/workflows/:workflowId/files/*`              | `workflows:delete`                  | Delete one file                                                                           |
| <span class="api-method get">GET</span> `/workflows/:workflowId/project/convert-handlers`   | `workflows:read`                    | Dry run of converting the legacy `handlers.ts` into `handlers/` modules                   |
| <span class="api-method post">POST</span> `/workflows/:workflowId/project/convert-handlers` | `workflows:write`                   | Convert the legacy `handlers.ts`                                                          |
| <span class="api-method get">GET</span> `/workflows/:workflowId/custom-nodes`               | `workflows:read` and `library:read` | The library custom nodes the workflow can place                                           |
| <span class="api-method get">GET</span> `/workflows/:workflowId/custom-nodes/templates`     | `workflows:read` and `library:read` | Templates of the custom nodes named in `?types=` (up to 100)                              |

`GET /source` carries the Library code the workflow uses, so a workspace key is refused with `403` when the version uses a module or custom node from the project.

---

## Deployments

### <span class="api-method get">GET</span> <span class="api-endpoint">/deployments</span> <span class="api-scope">runs:read</span>

Recent deployments across the project's workflows. Takes `cursor` and `limit`.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/deployments</span> <span class="api-scope">runs:read</span>

A workflow's deployments, newest first. Takes `cursor` and `limit`. `status` is `success`, `failed`, `taken_down`, `deploying`, `cancelling`, `uploading` or `cancelled`. What is live on an account is its newest `success` row.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/deploy-connections</span> <span class="api-scope">workflows:read</span>

The accounts Deploy offers this workflow, the one already chosen (`defaultId`), and `deployedWith`: what is live on each account, with its version and who deployed it.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/deploy-config/:connectionId</span> <span class="api-scope">workflows:read</span>

The deployment settings for one workflow on one account: `config` (what is stored, else the workflow's legacy `deployConfig` route, on the provider's defaults; saved by `PUT` below or by a deploy sent with `saveConfig: true`), `defaults`, `provider`, `preview` and `uiSchema`. A workflow's defaults turn `workersDev` and `previewUrls` off. A function's keep them on.

### <span class="api-method put">PUT</span> <span class="api-endpoint">/workflows/:workflowId/deploy-config/:connectionId</span> <span class="api-scope">workflows:deploy</span>

Update the settings. The body is merged over what is stored, and `bindings` merge separately, so saving one mapping keeps routes and other mappings. A setting sent as `null` is removed, which hands it back to the default. Cron triggers are not set here: every deploy writes them from the Trigger node's schedules, over anything stored.

```json
{ "config": { "bindings": { "KV_USERS": { "kind": "kv", "resourceId": "namespace-id" } } } }
```

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows/:workflowId/deploy-config-preview</span> <span class="api-scope">workflows:read</span>

Preview the provider config a deploy would write with these settings, resolved as the deploy resolves them: laid over the ones stored for that account, with the Trigger node's schedules of `versionId` (default: the current version). Body `{ "connectionId", "config", "versionId"? }`. Writes nothing.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows/:workflowId/deploy</span> <span class="api-scope">workflows:deploy</span>

Deploy a version to an account.

```json
{
  "connectionId": "con_1",
  "versionId": "ver_5",
  "config": { "workersDev": true },
  "saveConfig": false
}
```

`connectionId` is required. What goes out is always the files a version holds, so the version a deployment names is the code that went live. With no `versionId` the newest version goes out. Project file changes made since it was saved are saved into a version first, as `POST /workflows/:workflowId/versions/commit` does. They go into the newest version if it never went out, else into the next one, which is then deployed (`warnings` says so). They stay saved when the deploy is then refused or fails. Saving them takes `workflows:write` as well: a key with `workflows:deploy` alone gets the newest version as it was saved, and `warnings` says when files changed since. With a `versionId`, that version goes out as it was saved, entry files included. When it is the newest and files changed since, `warnings` says they are not in it.

`config` is optional and overrides the settings stored for that account, for this deploy only. A setting it names is replaced, and one it leaves out keeps its stored value. `null` sends a setting back to the default, and `bindings` merge by name. The stored settings stay as they were unless `saveConfig` is `true`. Then a successful deploy stores the settings it went out with, as the dashboard's Deploy page does. An invalid `config` answers `422` `{ "error": "Invalid deployment config" }` before anything deploys.

| Status | Body                                                     | When                                                                                                             |
| ------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `200`  | `{ "success": true, "deploymentId", "id", "warnings"? }` | Deployed. `id` is the deployment's id                                                                            |
| `422`  | `{ "success": false, "refused": true, "error" }`         | The provider will not take what was asked                                                                        |
| `429`  | `{ "busy": true }`                                       | The provider has no room right now. Try the same deploy again                                                    |
| `409`  | `{ "cancelled": true, "error": "Deploy cancelled" }`     | It was cancelled before the upload                                                                               |
| `409`  | `{ "error" }`                                            | The version was saved again, locked or deleted while the deploy was starting: nothing was deployed. Deploy again |
| `500`  | `{ "success": false, "error" }`                          | It failed                                                                                                        |

`403` when the account is not one of the workflow's project's.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows/:workflowId/deploy-stream</span> <span class="api-scope">workflows:deploy</span>

Deploy with progress as Server-Sent Events. Same body as `/deploy`. The first event is `started` with `{ "deploymentId" }`. `progress` events follow, then a final `result` event with the deploy's answer. The stages are `INITIALIZING`, `GENERATING_CODE`, `CODE_READY`, `DETECTING_BINDINGS`, `BINDINGS_READY`, `CREATING_WORKER`, `DEPLOYING`, `UPLOADING`, `WORKER_DEPLOYED`, `UPDATING_WORKFLOW`, `COMPLETED`, and `FAILED` or `CANCELLED` on the way out. After `UPLOADING` a deploy can no longer be cancelled. Closing the stream does not stop the deploy. See [Deploy pipeline](/concepts/deploy-pipeline).

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows/:workflowId/deployments/:deploymentId/cancel</span> <span class="api-scope">workflows:deploy</span>

Ask a running deploy to stop. No body. Answers `202` `{ "status": "cancelling" }`. `409` when the upload has started or the deploy already finished, `404` when there is no such deployment of this workflow.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows/:workflowId/takedown</span> <span class="api-scope">workflows:deploy</span>

Take a workflow down from one account: `{ "connectionId": "con_1" }`. Its deployments there stay listed as `taken_down`. `404` when the workflow is not deployed to that account. `400` when the version live on that account is locked: a person unlocks it in the dashboard. `422` when the account's saved credentials can't be read: add its token again, or remove the deployment in the dashboard. Other accounts are not affected.

---

## Runs

Run statuses are `queued`, `running`, `waiting`, `paused`, `complete`, `errored`, `terminated` and `lost`. See [Run lifecycle](/concepts/run-lifecycle) for what each means. A run's status and steps are read from AwaitStep's own database, never from Cloudflare on request.

### <span class="api-method post">POST</span> <span class="api-endpoint">/run/:workflowId</span> <span class="api-scope">workflows:run</span>

Start a workflow, call a function, or send an event to a waiting run. This is the endpoint for keys. It takes a project or workspace key and no `?projectId=`: the workflow is named by its id.

- **Start a workflow.** The JSON body is the run's params (up to 100 KB). Answers `201` `{ "runId", "instanceId", "status": "queued" }`.
- **Call a function.** The answer is the function's own status, `Content-Type` and body, with the run's id in `X-AwaitStep-Run-Id`.
- **Send an event.** Send `{ "action": "send-event", "instanceId", "type", "payload" }`. Answers `200` `{ "ok": true }`.

It is served at `<your address>/api/run/<workflow-id>`. `?account=<connectionId>` picks the account. Without it, the newest live deploy on one of the project's accounts is used. The full request, every answer and the error statuses are on [Run endpoint](./run). A polling example is in [Triggers](./triggers).

### <span class="api-method get">GET</span> <span class="api-endpoint">/run/:workflowId</span> <span class="api-scope">workflows:run</span>

Ask whether the key may run this workflow, without starting anything. Answers the workflow's `kind`, `organizationId`, `projectId`, the key's `id`, `expiresAt` and `readsRuns`, and `live` (the account of the newest live deploy, or `null`).

### <span class="api-method get">GET</span> <span class="api-endpoint">/runs</span> <span class="api-scope">runs:read</span>

The project's recent runs. Takes `cursor` and `limit`. With a workspace named (`?workspaceId=`), it lists that workspace's runs with `workflowName`, `kind` and `counts`, and also takes `result` (`succeeded`, `failed`, `running`), `period` (`24h`, `7d`, `30d`), `search` and `workflowId`. Those four answer `400` without a workspace.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/runs</span> <span class="api-scope">runs:read</span>

A workflow's runs, newest first. Takes `cursor` and `limit`. `?result=failed` lists only runs that errored or were terminated.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/runs/:runId</span> <span class="api-scope">runs:read</span>

One run, as saved:

```json
{
  "id": "run_1",
  "workflowId": "wf_1",
  "versionId": "ver_5",
  "versionNumber": 5,
  "connectionId": "con_1",
  "instanceId": "inst_1",
  "status": "running",
  "output": null,
  "error": null,
  "trigger": "api",
  "hasParams": true,
  "responseStatus": null,
  "durationMs": null,
  "createdAt": "2026-11-11T10:00:00.000Z",
  "updatedAt": "2026-11-11T10:00:02.000Z"
}
```

`trigger` is `dashboard` or `api`. Poll with the `id`, not the `instanceId`. A run of another workflow is `404`.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/runs/:runId/params</span> <span class="api-scope">runs:read</span>

The payload the run started with: `{ "params": { … } }`, or `{ "params": null }`.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/runs/:runId/steps</span> <span class="api-scope">runs:read</span>

The run's steps as its deployed code reported them: `{ "data": [...] }`, empty until a step is reported.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/runs/:runId/steps/:stepId</span> <span class="api-scope">runs:read</span>

One step's `output` and `attempts` (its last 10 tries). An output over 64 KB of JSON is cut: `output` is `null`, `outputTruncated` is `true` and `outputPreview` holds the first 64 KB.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workflows/:workflowId/runs/:runId/stream</span> <span class="api-scope">runs:read</span>

Live run events as Server-Sent Events: `run` (status changed), `step` (a step moved), `done` (the run ended), `timeout` (reconnect after 10 minutes), `error` and `ended`. `429` when too many run streams are open.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workflows/:workflowId/runs/:runId/pause</span> <span class="api-scope">workflows:run</span>

Pause a run. `…/resume` resumes a paused run and `…/terminate` stops one. All three answer `{ "ok": true }`.

| Status | When                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------- |
| `404`  | The run is not found                                                                                |
| `409`  | The run has already ended, the provider no longer has it, or its account was taken from the project |
| `400`  | The run has no account                                                                              |
| `502`  | The provider refused the call or cannot be reached                                                  |
| `501`  | The provider has no run control                                                                     |

---

## Test sessions

A test session runs a workflow before you deploy it, in a disposable worker. Nothing is deployed and test runs are never recorded as runs. Sessions belong to the user who started one (for a key, its creator). Another user gets `404`. A session that timed out answers `410`. Where sessions are off, a start answers `503`, and where they are not available at all, every endpoint answers `501`.

| Endpoint                                                                                              | Scope            | Purpose                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| <span class="api-method post">POST</span> `/workflows/:workflowId/test-sessions`                      | `workflows:run`  | Start a session, or get the one you have (`200`, `reused: true`). A new one is `201`. Editors and Admins only. A key cannot pass `stopOthers` |
| <span class="api-method get">GET</span> `/workflows/:workflowId/test-sessions`                        | `workflows:read` | Your live session for the workflow, or `{ "session": null }`                                                                                  |
| <span class="api-method post">POST</span> `/test-sessions/:sessionId/trigger`                         | `workflows:run`  | Invoke the session's `fetch` handler with `{ "payload": {} }` (under 100 KB). Answers `{ status, body }`                                      |
| <span class="api-method get">GET</span> `/test-sessions/:sessionId/instances/:instanceId`             | `workflows:read` | One run as JSON: `{ instance, settled }`, its status and steps, and whether it has settled. `404` for a run the session did not start         |
| <span class="api-method get">GET</span> `/test-sessions/:sessionId/logs`                              | `workflows:read` | The session's logs after `after` as JSON: `{ entries, cursor }`. Read before a trigger, the cursor starts that run's logs                     |
| <span class="api-method post">POST</span> `/test-sessions/:sessionId/schedules`                       | `workflows:run`  | Start schedule: the session fires the Trigger node's schedules at their cron times until stopped. No body. Answers `{ session }`              |
| <span class="api-method delete">DELETE</span> `/test-sessions/:sessionId/schedules`                   | `workflows:run`  | Stop schedule. The session stays up. Stopping when nothing runs is not an error                                                               |
| <span class="api-method get">GET</span> `/test-sessions/:sessionId/stream`                            | `workflows:read` | Server-Sent Events: `logs`, `instance`, `closed`. `?after=` continues from a cursor, `?instanceId=` also streams that run                     |
| <span class="api-method post">POST</span> `/test-sessions/:sessionId/instances/:instanceId/events`    | `workflows:run`  | Send `{ "type", "payload" }` to a run the session started                                                                                     |
| <span class="api-method post">POST</span> `/test-sessions/:sessionId/instances/:instanceId/terminate` | `workflows:run`  | End one run. The session stays up                                                                                                             |
| <span class="api-method delete">DELETE</span> `/test-sessions/:sessionId`                             | `workflows:run`  | Stop the session                                                                                                                              |

A session reports `schedules`: `null` when its code has no Trigger node schedules, otherwise `{ running, upcoming }`, whether Start schedule is on and the next fires (ISO, at most ten). Its `capabilities` include `schedules`, which is `false` when the runner cannot fire them. Start schedule answers `409` when the session's code has no schedules or none fires while a session can live, and `501` when the runner cannot run them. A new session starts with schedules off. See [Schedules](../deploying/schedules.md#try-schedules-in-a-test-session).

---

## Projects

Project routes take an organization key (`?org=`). A project or workspace key gets `403`.

### <span class="api-method get">GET</span> <span class="api-endpoint">/projects</span> <span class="api-scope">projects:read</span>

The projects in the organization the caller can open, each with its workspaces, `health`, `lock`, `viewerRole` and `viewerCan`. Takes `cursor` and `limit`.

### <span class="api-method post">POST</span> <span class="api-endpoint">/projects</span> <span class="api-scope">projects:write</span>

Create a project with its `Default` workspace.

```json
{ "name": "My Project", "slug": "my-project", "description": "" }
```

`name` is 1 to 255 characters and `description` up to 1,000. A slug that another project uses answers `409`, and one a dashboard page already uses answers `422`.

### <span class="api-method patch">PATCH</span> <span class="api-endpoint">/projects/:id</span> <span class="api-scope">projects:write</span>

Update `name`, `slug` or `description`.

### <span class="api-method delete">DELETE</span> <span class="api-endpoint">/projects/:id</span> <span class="api-scope">projects:delete</span>

Delete a project with its workspaces and workflows. `409`, with nothing deleted, while the project or one of its workspaces has its deletion lock on, or while anything in it is still deployed. Turning a lock off takes a session.

---

## Workspaces

Workspace routes take a project key or a session. An organization key gets `403`, and a workspace key holds no `workspaces` cell.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workspaces</span> <span class="api-scope">workspaces:read</span>

The project's workspaces the caller can open, oldest first, each with `counts`, `lock`, `viewerRole` and `viewerCan`.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workspaces/:id</span> <span class="api-scope">workspaces:read</span>

One workspace.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workspaces</span> <span class="api-scope">workspaces:write</span>

Create a workspace.

```json
{ "name": "Sales", "slug": "sales", "description": "", "colour": "blue" }
```

`slug` defaults to the slugified name. `colour` is `green`, `blue`, `amber`, `purple` or `rose`. `members` (up to 100, `{ userId, role }`) is refused from a key with `403`. `409` for a slug a sibling uses, `422` for a reserved one.

### <span class="api-method patch">PATCH</span> <span class="api-endpoint">/workspaces/:id</span> <span class="api-scope">workspaces:write</span>

Rename, re-slug, describe or recolour. `409` for a slug a sibling uses.

### <span class="api-method delete">DELETE</span> <span class="api-endpoint">/workspaces/:id</span> <span class="api-scope">workspaces:delete</span>

Delete a workspace with its workflows. `409` when the workspace or its project is locked, when anything in it is still deployed (take it down first), or when it is the project's last workspace.

### <span class="api-method post">POST</span> <span class="api-endpoint">/workspaces/:id/move-workflows</span> <span class="api-scope">workspaces:write</span>

Move workflows to another workspace of the same project.

```json
{ "workflowIds": ["wf_..."], "targetWorkspaceId": "ws_..." }
```

Answers `{ "moved": ["wf_..."] }`, listing the ids that moved.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workspaces/:id/shared</span> <span class="api-scope">workflows:read</span>

What the project's other workspaces shared, newest first. The workspace's own items are not listed.

### <span class="api-method get">GET</span> <span class="api-endpoint">/workspaces/:id/members</span> <span class="api-scope">members:read</span>

Everyone who can open the workspace, with `role`, `inherited`, `projectRole`, `orgRole` and `lastActiveAt`. A project key only.

### <span class="api-method get">GET</span> <span class="api-endpoint">/members</span> <span class="api-scope">members:read</span>

With `?org=`, the organization's people, each with `role`, `joinedAt` and `places`. With `&project=<slug>`, the project's members in two groups: `wholeProject` and `workspacesOnly`. An organization key reads the organization, a project key its project.

---

## Library

The library holds reusable **modules** (imported as `#modules/<slug>`) and **custom nodes**. An item belongs to a workspace, or to the project itself. A workspace sees its own items and the project's. Saving writes an item's working copy. Publishing snapshots it as an immutable version, and the next deploy of every consumer uses the latest published version. At most three versions are kept.

Library routes take a project or workspace key with the `library` cell. A workspace key reaches only its own workspaces' items. Address them like a workflow list: the project, plus `?workspaceId=` for a workspace's view.

| Endpoint                                                                                 | Scope            | Purpose                                                                                                                                                     |
| ---------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <span class="api-method get">GET</span> `/library/summary`                               | `library:read`   | The Library page's rows: own items, the project's, installed marketplace nodes, counts                                                                      |
| <span class="api-method get">GET</span> `/library/tree`                                  | `library:read`   | Every item the place owns, with its files                                                                                                                   |
| <span class="api-method post">POST</span> `/library/items`                               | `library:write`  | Create and scaffold an item: `{ "kind": "module" or "node", "name", "slug"?, "description"? }`. Answers `201`. `409` for a taken slug, `422` past 200 items |
| <span class="api-method get">GET</span> `/library/items/:id`                             | `library:read`   | One item, with `importPath` or `nodeType`                                                                                                                   |
| <span class="api-method patch">PATCH</span> `/library/items/:id`                         | `library:write`  | Change `name`, `description` or `slug`. `409` for a taken slug, or a module slug something uses                                                             |
| <span class="api-method delete">DELETE</span> `/library/items/:id`                       | `library:delete` | Delete an item. `204`. `409` with `consumers` while anything uses it                                                                                        |
| <span class="api-method post">POST</span> `/library/items/:id/duplicate`                 | `library:write`  | Copy an item, unpublished at `1.0.0`: `{ "name", "slug"?, "to"? }`. `201`                                                                                   |
| <span class="api-method post">POST</span> `/library/items/:id/move`                      | `library:write`  | Move a workspace's item to the project's library: `{ "to": "project" }`. Not for a workspace key                                                            |
| <span class="api-method get">GET</span> `/library/items/:id/project`                     | `library:read`   | The item's file tree, conventions and limits                                                                                                                |
| <span class="api-method get">GET</span> `/library/items/:id/files/*`                     | `library:read`   | One file with its `source`                                                                                                                                  |
| <span class="api-method put">PUT</span> `/library/items/:id/files/*`                     | `library:write`  | Create (`201`) or replace (`200`) a working-copy file: `{ "source" }`. `409` inside a published version, `422` for a bad path                               |
| <span class="api-method delete">DELETE</span> `/library/items/:id/files/*`               | `library:delete` | Delete a working-copy file. `204`                                                                                                                           |
| <span class="api-method post">POST</span> `/library/items/:id/check`                     | `library:read`   | What a publish would do, without writing: `{ version, bumpedFrom, problems }`                                                                               |
| <span class="api-method post">POST</span> `/library/items/:id/versions`                  | `library:write`  | Publish. `201` `{ version, seq, publishedAt, bumpedFrom, pruned }`. `422` when check reports problems, `409` on a concurrent publish                        |
| <span class="api-method get">GET</span> `/library/items/:id/versions`                    | `library:read`   | Published versions, newest first, at most 3                                                                                                                 |
| <span class="api-method get">GET</span> `/library/items/:id/versions/:version`           | `library:read`   | One version with its files. `404` once pruned                                                                                                               |
| <span class="api-method post">POST</span> `/library/items/:id/versions/:version/restore` | `library:write`  | Copy a version's code into the working copy as the next patch                                                                                               |
| <span class="api-method get">GET</span> `/library/items/:id/usages`                      | `library:read`   | What the item imports and what uses it                                                                                                                      |
| <span class="api-method get">GET</span> `/library/items/:id/icon`                        | `library:read`   | A custom node's `icon.svg` as an image                                                                                                                      |

---

## Connections

A connection is a Cloudflare account the organization deploys to. Its credentials are encrypted and never returned. Any member reads the list. Creating, changing and deleting connections takes an organization owner or admin: a key acts with its creator's standing. Project and workspace keys can read the list through `workflows:read` because a deploy needs its connection.

### <span class="api-method get">GET</span> <span class="api-endpoint">/connections</span> <span class="api-scope">connections:read</span>

The organization's connections, newest first. Project and workspace keys need `workflows:read`. Takes `cursor`, `limit`, and `projectId` or `project` to list only those serving one project. Each row has `id`, `provider`, `name`, `createdByName`, `accountSuffix`, `authKind`, `canDeploy`, `allProjects`, `projects`, `hiddenProjects`, `tokenStatus` (`active`, `invalid`, `unchecked`), `tokenExpiresAt`, `tokenCheckedAt`, `deployments` and timestamps.

### <span class="api-method get">GET</span> <span class="api-endpoint">/connections/accounts</span> <span class="api-scope">connections:read</span>

The organization's accounts with only what an accounts list shows: `id`, `name`, `accountSuffix`, `authKind`, `canDeploy`, `tokenStatus`. Takes `cursor` and `limit`. Project and workspace keys need `workflows:read`.

### <span class="api-method post">POST</span> <span class="api-endpoint">/connections</span> <span class="api-scope">connections:write</span>

Check the token with Cloudflare, then create the connection. Answers `201`.

```json
{
  "provider": "cloudflare",
  "credentials": { "apiToken": "...", "accountId": "..." },
  "name": "My Connection",
  "allProjects": false,
  "projectIds": ["prj_1"]
}
```

`accountId` is 32 hex digits. `projectIds` alone narrows the connection to those projects. A token Cloudflare refuses is `400` with `field: "token"`. Cloudflare unreachable is `502` and stores nothing. On an instance that takes OAuth only, a pasted token answers `403`.

### <span class="api-method post">POST</span> <span class="api-endpoint">/connections/verify-token</span> <span class="api-scope">connections:read</span>

Ask Cloudflare whether a token works and which accounts it reaches. Project and workspace keys need `workflows:read`.

```json
{ "provider": "cloudflare", "credentials": { "apiToken": "..." } }
```

Answers `{ "valid": true, "accounts": [{ "id", "name" }], "expiresAt": "…" }`. A token Cloudflare refuses answers `200` `{ "valid": false, "accounts": [], "expiresAt": null }`. After three failed checks in an hour the endpoint locks for 30 seconds, doubling per failure up to 5 minutes, and answers `429` with `Retry-After`.

### <span class="api-method patch">PATCH</span> <span class="api-endpoint">/connections/:id</span> <span class="api-scope">connections:write</span>

Change `name`, `allProjects` or `projectIds`, or replace `credentials` (checked with Cloudflare first; `{ "apiToken" }` alone keeps the account). When the saved credentials can't be read, send `accountId` with the new token: a token alone answers `400` naming the `accountId` field.

### <span class="api-method delete">DELETE</span> <span class="api-endpoint">/connections/:id</span> <span class="api-scope">connections:delete</span>

Delete a connection. `409` while a workflow or function is still deployed with it (an access key is told how many, a person up to three by name): take them down first. A person in the dashboard can delete it anyway, leaving their Workers on the account; an access key can't.

### Project connections

The accounts one project deploys to. These routes are under `/projects/:id`, so they take an organization key with the `connections` cells. Adding, connecting, removing and choosing defaults need a project admin or an organization owner or admin.

| Endpoint                                                                                   | Scope                | Purpose                                                                                                  |
| ------------------------------------------------------------------------------------------ | -------------------- | -------------------------------------------------------------------------------------------------------- |
| <span class="api-method get">GET</span> `/projects/:id/connections`                        | `connections:read`   | The project's accounts and where each workspace deploys                                                  |
| <span class="api-method get">GET</span> `/projects/:id/connections/available`              | `connections:read`   | The organization's accounts as Add account lists them: added, available and restricted                   |
| <span class="api-method get">GET</span> `/projects/:id/connections/summary`                | `connections:read`   | A summary of the project's accounts. `?workspaceId=` summarizes one workspace                            |
| <span class="api-method post">POST</span> `/projects/:id/connections`                      | `connections:write`  | Add organization accounts: `{ "connectionIds": ["con_1"] }`. `201`. `400` when none could be added       |
| <span class="api-method post">POST</span> `/projects/:id/connections/new`                  | `connections:write`  | Connect a new account the project owns: `{ name, accountId, token, makeDefault? }`. `201`                |
| <span class="api-method patch">PATCH</span> `/projects/:id/connections/:connectionId`      | `connections:write`  | Rename an owned account, or replace its token                                                            |
| <span class="api-method delete">DELETE</span> `/projects/:id/connections/:connectionId`    | `connections:delete` | Take an account off the project. An owned account is deleted. `409` while a workflow is deployed with it |
| <span class="api-method put">PUT</span> `/projects/:id/default-connection`                 | `connections:write`  | `{ "connectionId" }`: the project's default. `400` if it is not one of the project's                     |
| <span class="api-method put">PUT</span> `/projects/:id/workspaces/:workspaceId/connection` | `connections:write`  | `{ "connectionId" }` sets the workspace's own account, `null` returns it to the default                  |

---

## Variables

A variable is set at one of three levels: the organization, a project, or one workspace. A workflow's references to global variables resolve against its workspace, then its project, then the organization, and the closest level wins. A call is addressed at a level in the query:

| Address                                    | Level                  |
| ------------------------------------------ | ---------------------- |
| `?org=<slug>`                              | the organization's own |
| `?projectId=<id>` or `?project=<slug>`     | a project's own        |
| `?workspaceId=<id>` or `?workspace=<slug>` | a workspace's own      |

For a project key the address is its project, and `?workspaceId=` names one of its workspaces. A workspace key's calls land at its workspace. A body that names a project or workspace is refused.

An organization key needs `resources:*`, and a project or workspace key needs `variables:*`. Setting, editing and deleting is for whoever manages the level: organization owners and admins, project admins, workspace admins. Names match `^[A-Z][A-Z0-9_]*$`, up to 255 characters, with values of 1 to 10,000 characters. One name can exist once per level (`409`). Secret values read back as a mask.

### <span class="api-method get">GET</span> <span class="api-endpoint">/env-vars</span> <span class="api-scope">resources:read</span>

The addressed level's own variables, newest first. Takes `cursor` and `limit`. Project and workspace keys need `variables:read`.

### <span class="api-method get">GET</span> <span class="api-endpoint">/env-vars/resolved</span> <span class="api-scope">resources:read</span>

The resolved view for a project or workspace: each name once, the closest level winning. Not paged. Addressed at the organization alone, it answers `400`. Project and workspace keys need `variables:read`.

### <span class="api-method post">POST</span> <span class="api-endpoint">/env-vars</span> <span class="api-scope">resources:write</span>

Set a variable at the addressed level. Answers `201` with the variable and `skipped`. Project and workspace keys need `variables:write`.

```json
{ "name": "MY_VAR", "value": "my-value", "isSecret": false, "reach": { "ids": ["ws_..."] } }
```

`reach` is optional and sets where the value is delivered: `{ "all": true }` or `{ "ids": [...] }` (1 to 50 workspace ids at a project, project ids at the organization). It is not accepted at a workspace. Reach only widens. `skipped` names listed places that set their own value of the same name.

### <span class="api-method patch">PATCH</span> <span class="api-endpoint">/env-vars/:id</span> <span class="api-scope">resources:write</span>

Update a variable's name, value, secret flag or reach. Making a secret non-secret needs a new `value` in the same request (`422` otherwise). The variable must sit at the addressed level, else `404`. Project and workspace keys need `variables:write`.

### <span class="api-method delete">DELETE</span> <span class="api-endpoint">/env-vars/:id</span> <span class="api-scope">resources:delete</span>

Delete a variable at the addressed level. Answers `{ "ok": true }`. Project and workspace keys need `variables:delete`.

---

## Nodes and marketplace

Node lists merge the organization's installed marketplace nodes into the registry. Organization keys need `resources:read`. Project and workspace keys need `workflows:read`.

### <span class="api-method get">GET</span> <span class="api-endpoint">/nodes</span> <span class="api-scope">resources:read</span>

All available node definitions.

### <span class="api-method get">GET</span> <span class="api-endpoint">/nodes/templates</span> <span class="api-scope">resources:read</span>

Template resolver data for the nodes.

### <span class="api-method get">GET</span> <span class="api-endpoint">/nodes/:nodeId</span> <span class="api-scope">resources:read</span>

One node definition.

### <span class="api-method get">GET</span> <span class="api-endpoint">/marketplace</span> <span class="api-scope">resources:read</span>

The marketplace catalog, each entry with `installed`, `installedVersion` and `usage`. `503` when the instance has no node registry configured.

### <span class="api-method get">GET</span> <span class="api-endpoint">/marketplace/:nodeId</span> <span class="api-scope">resources:read</span>

One marketplace node with its versions and install status.

### <span class="api-method get">GET</span> <span class="api-endpoint">/marketplace/installed</span> <span class="api-scope">resources:read</span>

The organization's installed nodes. Takes `cursor` and `limit`.

### <span class="api-method post">POST</span> <span class="api-endpoint">/marketplace/install</span> <span class="api-scope">resources:write</span>

Install a node: `{ "nodeId": "stripe", "version": "1.0.0" }`. `version` is optional and defaults to the latest. Only organization owners and admins change installed nodes, and a key acts as its creator. Organization keys only.

`POST /marketplace/update` (`resources:write`, the same body) moves an installed node to another version. `POST /marketplace/uninstall` (`resources:delete`, body `{ "nodeId" }`) removes it.

---

## Assistant providers

The model providers the organization's [Assistant](../agents/assistant) can use. These endpoints need an organization key made by an organization owner or admin, because a key acts as its creator. You connect, edit and remove providers in the dashboard.

### <span class="api-method get">GET</span> <span class="api-endpoint">/assistant-providers</span> <span class="api-scope">resources:read</span>

The connected providers, each with `id`, `name`, `provider`, `models` and `off`. The same provider can be there more than once, each under its own `name`. Nothing about their keys is returned.

### <span class="api-method patch">PATCH</span> <span class="api-endpoint">/assistant-providers/:id</span> <span class="api-scope">resources:write</span>

Turn a provider off or on: `{ "off": true }`. Its key and models are kept.

---

## Audit log

### <span class="api-method get">GET</span> <span class="api-endpoint">/audit-events</span> <span class="api-scope">audit:read</span>

Who changed what in the organization, newest first, kept for 90 days. Organization keys only, addressed with `?org=` or `?organizationId=`. Organization owners and admins only: a key reads it as its creator.

| Param             | Description                                                |
| ----------------- | ---------------------------------------------------------- |
| `level`           | `organization`, `project` or `workspace`                   |
| `period`          | `24h`, `7d` (default), `30d` or `90d`                      |
| `search`          | Up to 200 characters. Matches the actor, action and target |
| `cursor`, `limit` | Paging                                                     |

The answer is `{ "data": [...], "nextCursor", "total" }`. Each event has `id`, `at`, `kind`, `event`, `actor`, `actorType`, `actorId`, `actorEmail`, `action`, `target`, `detail`, `ip` (cut to its /24 or /48) and `scope`. Variable values, credentials and key secrets are never recorded.

# API reference

All endpoints require authentication via access key (`Authorization: Bearer ask_...`) or session cookie.

An access key is minted at one **level** and carries a **grid** of permissions — the resources it may touch and the actions it may take on them — from the catalog of that level (the Create key dialog shows the same grid):

| Level        | Reaches                                                                       | Resources (actions)                                                                                                                                                                                                      |
| ------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| organization | the organization's settings, never a workflow                                 | `projects` (read, write, delete) · `members` (read) · `connections` (read, write, delete) · `resources` (read, write, delete: nodes, the marketplace, org-wide variables and the Assistant's providers) · `audit` (read) |
| project      | everything in one project, every workspace of it, ones created later included | `workspaces` (read, write, delete) · `workflows` (read, write, delete, deploy, run) · `runs` (read) · `variables` (read, write, delete) · `library` (read, write, delete) · `members` (read)                             |
| workspace    | one workspace of a project                                                    | `workflows` (read, write, delete, deploy, run) · `runs` (read) · `variables` (read, write, delete) · `library` (read, write, delete)                                                                                     |

Every endpoint below names the cell it needs as **Permission:** `resource:action`; a key without it answers `403 Access key lacks permission: resource:action`. A key of a level the resource is not offered at is refused for its level (`403`): an organization key never reaches a project route, a project or workspace key never manages organization resources. Project and workspace keys may still read the connections and nodes their workflows deploy with through their own `workflows:read` cell, and what their workflows resolve against through `GET /env-vars/resolved` with `variables:read`. A project- or workspace-level key reaches a **set** of places: a project-level key one or more projects, a workspace-level key one or more workspaces of a single project. Every request is cut to that set — a project or workspace outside it is not found, exactly like one the creator cannot open.

A key acts with the standing of whoever minted it. A key minted by a Viewer cannot edit workflows, and one minted by someone who does not manage a level cannot set its variables, whatever its grid. A key stops working (`401`) while its creator can no longer open its project or workspace. It is revoked for good when its creator leaves or is removed from the organization. Keys never manage keys: listing, minting and revoking them take a session (see the end of this document).

Base URL: `http://localhost:8080/api` (adjust to match your instance URL)

## Calling from a browser

How a request signs in decides which pages may call it:

| Signed in with           | From                                            | CORS answer                                                |
| ------------------------ | ----------------------------------------------- | ---------------------------------------------------------- |
| An access key (`Bearer`) | any origin                                      | `Access-Control-Allow-Origin: *`, no credentials           |
| A session cookie         | only the instance's own origins (`CORS_ORIGIN`) | that origin, with `Access-Control-Allow-Credentials: true` |

- A page on any site can call the API with a key. It can read `X-Request-Id` and `Retry-After`
  off the answer. Use a key with only the permissions the page needs: anyone who loads the
  page can read a key in its code.
- A session only works from the dashboard. A write (`POST`, `PUT`, `PATCH`, `DELETE`) that
  carries the session cookie from any other page is `403`
  `{ "error": "Cross-origin request refused" }`, whatever its content type. Clients that aren't
  browsers send neither `Origin` nor `Sec-Fetch-Site` and aren't affected.
- Sign-in (`/api/auth/*`) and uploaded images (`/api/images/*`) answer no other origin. Images
  still show in an `<img>` on any page.
- `CORS_ORIGIN` takes one origin or a comma-separated list. The first one is the dashboard's,
  and links in emails are built on it.

## Addressing scope

Project-scoped routes take the project as `?projectId=<id>`, or as the slugs the dashboard's URLs carry: `?org=<org slug>&project=<project slug>`. Either way the project and your membership are resolved in one read; a project you are not a member of answers `404`, exactly like one that does not exist. Organization-scoped routes take `?organizationId=<id>` or `?org=<slug>`.

A workspace can be named on any project-scoped route with `?workspaceId=<id>` or `?workspace=<slug>`. It must be the project's; otherwise `404`. A project-level key names which of its projects a request addresses with `?projectId=<id>` (or the slugs); when it reaches exactly one, naming none defaults to it, and when it reaches several, a request that names none is `400`. A project outside its set is `404`. A workspace-level key names one of its workspaces with `?workspaceId=<id>` (or defaults to it when it reaches one); a workspace outside its set is `404`. An empty parameter counts as none.

### Access keys on the wrong route

These answers are for access keys; a session gets the router's own `404`.

- A route keys may not use: `403` `{ "error": "This endpoint is not available to access keys" }`.
- A path that exists only for other methods: `405`, with an `Allow` header and `{ "error": "Method not allowed. Use POST." }`.
- A path no route answers: `404` `{ "error": "Not found" }`.

## Rate limits

| Scope                   | Limit               |
| ----------------------- | ------------------- |
| Global                  | 200 req/min per IP  |
| Some writes¹            | 30 req/min per user |
| Deploy operations       | 10 req/min per user |
| Credential verification | 10 req/min per user |
| Image uploads           | 10 req/min per user |
| Serving images          | 600 req/min per IP  |

¹ Projects, workspaces, members, invitations, access requests, connections, variables, Library items, sharing, starting and calling runs (`/trigger`, `/call`, `/run/:id`, run again), cancel, takedown and deleting a workflow. Creating and editing workflows, and versions and files, fall under the global limit only.

Request bodies are capped at **1 MB** across all API routes. A larger one is
rejected with `413` and `{ "error": "Request body exceeds 1048576 bytes" }`
before the endpoint's own limits are considered.

---

## MCP

### `POST /mcp`

The [Model Context Protocol](https://modelcontextprotocol.io) endpoint agent
apps (Claude Code, Cursor) connect to. It takes only an agent app's OAuth
access token, issued when a person approves the app in the dashboard; an API
key gets `401`. Each tool calls this API as that approval, so the same
permission and role checks apply.

A refused request (no token, an expired or revoked approval) answers `401`
with a `WWW-Authenticate: Bearer resource_metadata="…"` header naming the
discovery document, from which the app starts signing the person in again.

Tokens are plain bearer tokens: tokens bound to an app's key (DPoP) aren't
offered, and asking for one is refused. The endpoint keeps no session, so
`GET` and `DELETE` answer `405` with `Allow: POST`.

| Path                                               | What it is                                     |
| -------------------------------------------------- | ---------------------------------------------- |
| `/.well-known/oauth-protected-resource/api/mcp`    | Where the endpoint's tokens come from          |
| `/.well-known/oauth-authorization-server/api/auth` | The sign-in server: authorize, token, register |

Tools, and the route each one calls as the app's approval:

| Tool                      | Calls                                                                                                                                                                                                             | Marked           |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `whoami`                  | — (the approval's own level, ids and permissions)                                                                                                                                                                 | read only        |
| `list_places`             | — (the approval's projects and workspaces, by name; an organization approval gets none and a note)                                                                                                                | read only        |
| `list_workspaces`         | `GET /workspaces`                                                                                                                                                                                                 | read only        |
| `list_skills`             | — (each skill's name and what it is for)                                                                                                                                                                          | read only        |
| `read_skill`              | — (a skill of the agent skills pack)                                                                                                                                                                              | read only        |
| `read_skill_file`         | — (one reference or example file of a skill)                                                                                                                                                                      | read only        |
| `list_nodes`              | `GET /node-catalog`                                                                                                                                                                                               | read only        |
| `get_node`                | `GET /nodes/:nodeId`                                                                                                                                                                                              | read only        |
| `list_workflows`          | `GET /workflows`                                                                                                                                                                                                  | read only        |
| `get_workflow`            | `GET /workflows/:id` (its own variables by name only)                                                                                                                                                             | read only        |
| `get_workflow_graph`      | `GET /workflows/:id/graph`                                                                                                                                                                                        | read only        |
| `create_workflow`         | `POST /workflows`                                                                                                                                                                                                 | writes           |
| `save_workflow`           | `POST /workflows/:workflowId/versions`                                                                                                                                                                            | writes, replaces |
| `list_project_files`      | `GET /workflows/:workflowId/project` (the files with their hashes, and the rules for writing one)                                                                                                                 | read only        |
| `read_project_file`       | `GET /workflows/:workflowId/files/*`                                                                                                                                                                              | read only        |
| `write_project_file`      | `PUT /workflows/:workflowId/files/*` with `If-Match` of the hash read (or `If-None-Match: *` for a new file)                                                                                                      | writes, replaces |
| `delete_project_file`     | `DELETE /workflows/:workflowId/files/*` with `If-Match`                                                                                                                                                           | writes, replaces |
| `commit_project_files`    | `POST /workflows/:workflowId/versions/commit`                                                                                                                                                                     | writes, replaces |
| `check_workflow`          | `POST /workflows/:workflowId/source/check`                                                                                                                                                                        | read only        |
| `test_workflow`           | `POST /workflows/:workflowId/test-sessions`, `POST /test-sessions/:sessionId/trigger`, then `GET /test-sessions/:sessionId/instances/:instanceId` until the run settles (at most 60 s)                            | acts outside     |
| `get_test_run`            | `GET /test-sessions/:sessionId/instances/:instanceId`                                                                                                                                                             | read only        |
| `test_schedules`          | `POST` or `DELETE /test-sessions/:sessionId/schedules`                                                                                                                                                            | acts outside     |
| `stop_test`               | `DELETE /test-sessions/:sessionId`                                                                                                                                                                                | writes           |
| `list_variables`          | `GET /env-vars` (id, name, secrecy and level; no values)                                                                                                                                                          | read only        |
| `list_workflow_variables` | `GET /workflows/:id`, then `GET /env-vars/resolved` at its workspace (names, secrecy and level; its own variables by name only)                                                                                   | read only        |
| `use_shared_variables`    | `GET /workflows/:id` and `GET /env-vars/resolved`, then `PATCH /workflows/:id` with `envVarsBase`, adding `{{global.env.NAME}}` references for shared names it lacks; a secret only when also listed in `secrets` | writes, replaces |
| `set_variable`            | `POST /env-vars`; on `409`, `PATCH /env-vars/:id` of that name                                                                                                                                                    | writes, replaces |
| `delete_variable`         | `DELETE /env-vars/:id`                                                                                                                                                                                            | writes, replaces |
| `list_library`            | `GET /library/tree`                                                                                                                                                                                               | read only        |
| `get_library_item`        | `GET /library/items/:id`, `/project` and `/versions`                                                                                                                                                              | read only        |
| `read_library_file`       | `GET /library/items/:id/files/*`                                                                                                                                                                                  | read only        |
| `check_library_item`      | `POST /library/items/:id/check`                                                                                                                                                                                   | read only        |
| `create_library_item`     | `POST /library/items`                                                                                                                                                                                             | writes           |
| `write_library_file`      | `PUT /library/items/:id/files/*` with `If-Match` of the hash read (or `If-None-Match: *` for a new file)                                                                                                          | writes, replaces |
| `publish_library_item`    | `POST /library/items/:id/versions`                                                                                                                                                                                | writes           |
| `delete_library_file`     | `DELETE /library/items/:id/files/*` with `If-Match`                                                                                                                                                               | writes, replaces |
| `delete_library_item`     | `DELETE /library/items/:id`                                                                                                                                                                                       | writes, replaces |
| `list_deploy_targets`     | `GET /workflows/:workflowId/deploy-connections`                                                                                                                                                                   | read only        |
| `get_deploy_preview`      | `GET /workflows/:workflowId/deploy-config/:connectionId` (without `uiSchema`, the settings form's layout)                                                                                                         | read only        |
| `map_binding`             | `PUT /workflows/:workflowId/deploy-config/:connectionId` with one binding's mapping, `{ "config": { "bindings": { "<NAME>": { "kind", "resourceId" or "resourceName" } } } }`; no other deploy setting            | writes, replaces |
| `deploy_workflow`         | `POST /workflows/:workflowId/deploy`                                                                                                                                                                              | acts outside     |
| `run_workflow`            | `POST /run/:workflowId`                                                                                                                                                                                           | acts outside     |
| `list_runs`               | `GET /workflows/:workflowId/runs`                                                                                                                                                                                 | read only        |
| `get_run`                 | `GET /workflows/:workflowId/runs/:runId`                                                                                                                                                                          | read only        |
| `get_run_steps`           | `GET /workflows/:workflowId/runs/:runId/steps`                                                                                                                                                                    | read only        |
| `get_run_step`            | `GET /workflows/:workflowId/runs/:runId/steps/:stepId`                                                                                                                                                            | read only        |
| `take_down_workflow`      | `POST /workflows/:workflowId/takedown`                                                                                                                                                                            | acts outside     |
| `delete_workflow`         | `DELETE /workflows/:id`                                                                                                                                                                                           | writes, replaces |

"Read only" tools carry `readOnlyHint`; "acts outside" ones `destructiveHint`
and `openWorldHint`, and "replaces" ones `destructiveHint`, so apps ask before
each call. An id of `.` or `..` is refused before any call. No tool shows a
secret variable's value: the API masks it in every answer. A project file is
changed or deleted only against the hash it was read with, and written without
one only where no file is there yet; never with `If-Match: *`. The change needs
no save: the next check and test of the workflow's newest version use it, and
`commit_project_files` (or a save) is what puts it in that version, for history
and a rollback. `deploy_workflow` with no `versionId` does the same first, so a
deployed version holds the files that went out; with a `versionId` it deploys
that version as it was saved. No tool changes a deploy setting other than a binding's
mapping. No tool locks or
unlocks a version, and an agent app's `{ "locked": false }` answers `403`: only
a person unlocks one.

On connecting, the server's instructions list the agent skills (name and
description), say how their REST calls map to these tools, and ask the agent
to read the matching skill before building. `read_skill` repeats the REST-to-tool
map at the top of every skill, for apps that don't pass instructions on.

Each connection may make 120 requests a minute (`429` past that), and the
calls its tools make count against the app's own address like any request.
A JSON-RPC batch answers `400`: send one message per request. When the
instance turns **Agent apps** off, the endpoint and the discovery documents
answer `404`, and tokens already issued get `401` everywhere.

---

## Instance

### `GET /instance`

**Permission:** none — no key or session needed.

What this instance turns on and off, for clients to show or hide features.

```json
{
  "features": [],
  "disabled": [],
  "signInMethods": { "github": false, "google": false, "emailLink": true }
}
```

`signInMethods` names the ways in the sign-in page offers, as the API's auth
setup registered them: `github` and `google` when that provider's client ID is
set, `emailLink` when a sign-in link can reach someone (a Resend key, a mail server, or links
written to the log: `LOG_EMAIL_LINKS=1`, and by default under `pnpm dev`).

`features` lists the ids of the extensions the instance was started with; a
self-hosted instance lists `instance` (its [Instance settings](#instance-settings-self-hosted)). `disabled` lists the open-source features the
instance switches off, from a fixed set: `playground` (the API playground),
`connections.ui` (the dashboard's Connections pages; the connections and the
endpoints below stay), `connections.apiTokens` (connecting with a pasted
token, see [Connections](#connections)), `connections.ownAccounts` (connecting
a Cloudflare account of your own, by OAuth or pasted token, see
[Connections](#connections)), `docs` (the dashboard's Docs
link) and `landing` (the landing page at `/`, which then opens the dashboard,
or sign-in when signed out). A self-hosted instance switches none
off at startup; its owners can switch `playground`, `connections.apiTokens`,
`docs` and `landing` off in [Instance settings](#instance-settings-self-hosted),
and those show here too. `connections.ownAccounts` comes from the install's
configuration, never from that page.

An extension can state facts of its own, under `ext.<id>`; only those that do
appear there. `registryUrl` is present when a node registry was chosen while
running (the web Worker's image policy follows it). `strictCalls: true` is
present when the instance holds calls to what it deploys itself: a Call
Workflow or Call Function node then picks its target on AwaitStep, and the
editor offers no Cloudflare side. A self-hosted instance
answers its rules, which sign-in and the dashboard read:

```json
{
  "features": ["instance"],
  "disabled": [],
  "signInMethods": { "github": false, "google": false, "emailLink": true },
  "ext": {
    "instance": {
      "signups": "open",
      "orgCreation": "anyone",
      "requireSecondStep": false,
      "setupDone": true,
      "auditLog": true
    }
  }
}
```

`signups` is `open` or `invited`, `orgCreation` is `anyone` or `owners`,
`setupDone` says whether an owner has been through first-run setup, and
`auditLog: false` that an owner stopped recording audit events. A hosted
instance has no `ext.instance` and no `/ext/instance` routes. An extension's routes live under
`/ext/<id>` and take a session: an access key there is `403`
`{ "error": "This endpoint is not available to access keys" }`.

---

## Pagination

All list endpoints support cursor-based pagination via query parameters:

| Param    | Type    | Default | Description                                          |
| -------- | ------- | ------- | ---------------------------------------------------- |
| `cursor` | string  | —       | Cursor from a previous response's `nextCursor` field |
| `limit`  | integer | 50      | Number of items per page (1–100)                     |

Paginated responses return:

```json
{
  "data": [...],
  "nextCursor": "abc123_2026-03-29T10:00:00.000Z"
}
```

When `nextCursor` is `null`, there are no more pages. Pass the `nextCursor` value as the `cursor` query parameter to fetch the next page.

---

## Workflows

### `GET /workflows`

List all workflows in the active project.

| Param                       | In    | Required | Description            |
| --------------------------- | ----- | -------- | ---------------------- |
| `workspace` / `workspaceId` | query | no       | Only this workspace's  |
| `kind`                      | query | no       | `workflow` or `script` |

Each row carries `workspaceId`, `deployedVersion` (the version number of the
newest deployment still live on an account, or null once it is live nowhere),
`deployStatus` (`success` while live on any account, else the newest deployment's
status, or null), `recentRunStatuses` (the last ten
finished runs, newest first) and `sharing` (`{ sharedAt, sharedBy: { id, name } }`
while it is shared to the project, else null). Workflow rows, here and on
`GET /workflows/:id`, also carry the raw `sharedBy` (a user id) and `sharedAt`
columns.

**Permission:** `workflows:read`

| Param    | In    | Required | Description                        |
| -------- | ----- | -------- | ---------------------------------- |
| `cursor` | query | no       | Pagination cursor                  |
| `limit`  | query | no       | Items per page (1–100, default 50) |

A `cursor` is the `nextCursor` of the previous page; anything else (or one
naming an impossible time) answers `422` on every paginated list.

### `GET /workflows/:id`

Get a single workflow by ID.

**Permission:** `workflows:read`

| Param | In   | Required | Description |
| ----- | ---- | -------- | ----------- |
| `id`  | path | yes      | Workflow ID |

### `GET /workflows/:id/full`

Get a workflow with its current version, all version summaries, and `liveDeployments`: what is live on each account, newest first (the same entries as `deployedWith` below). `handlers` reports the project's handler modules (`modules`, `consumedQueues`); while a project still has the legacy `handlers.ts` file, `workflow.triggerCode` carries its contents, and once it uses modules `triggerCode` is `null` (see [Project files](#project-files)).

`version` is the highest-numbered version (or the one `?version=` names) and `graphHash` is its save precondition: send it back as `baseGraphHash` on `POST /versions` so a save made from this load is refused if the workflow changed meanwhile. `graphHash` is `null` while the workflow has no version. It covers the graph only — nodes, edges, node code and settings, `runtime.env`/`resources` — not `metadata` or the project-file snapshot, so saving project files does not move it.

**Permission:** `workflows:read`

| Param     | In    | Required | Description                 |
| --------- | ----- | -------- | --------------------------- |
| `id`      | path  | yes      | Workflow ID                 |
| `version` | query | no       | Specific version ID to load |

### `GET /workflows/:id/graph`

The newest version's graph and the hash a save checks: what an agent reads
before it changes a workflow. `ir` is the parsed document, migrated to the
current IR version as a save reads it; `version`, `ir` and `graphHash` are null
before the first save, and `ir` alone is null for a stored version that can't
be read.

**Permission:** `workflows:read`

```json
{
  "workflow": {
    "id": "wf_1",
    "name": "Order follow-up",
    "kind": "workflow",
    "workspaceId": "ws_1"
  },
  "version": { "id": "v_1", "number": 1, "createdAt": "2026-12-19T00:00:00.000Z" },
  "ir": { "irVersion": 4, "entryNodeId": "fetch_order", "nodes": [], "edges": [] },
  "graphHash": "9f2c…"
}
```

### `POST /workflows`

Create a new workflow or script.

**Permission:** `workflows:write`

```json
{
  "name": "My Workflow",
  "description": "",
  "kind": "workflow",
  "workspaceId": "ws_..."
}
```

`workspaceId` is optional: else the `workspace`/`workspaceId` query
parameter, else the project's oldest workspace. One that is not the
project's answers `404`.

| Field         | Required | Description                                                                                                                                                                                                                                                                                                                                                              |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`        | yes      | Display name                                                                                                                                                                                                                                                                                                                                                             |
| `description` | no       | Optional description                                                                                                                                                                                                                                                                                                                                                     |
| `kind`        | no       | `"workflow"` (default) or `"script"` (a Function). A Function runs its whole graph in one invocation, with no durable runtime or instance lifecycle; each call is recorded as a run. Set at create (or import) only: `PATCH` refuses it, and a version whose document is of the other kind is refused. See [Scripts](#scripts) for constraints and invocation semantics. |

### `PATCH /workflows/:id`

Update a workflow's name, description, environment variables, or deploy config.

**Permission:** `workflows:write`

| Param | In   | Required | Description |
| ----- | ---- | -------- | ----------- |
| `id`  | path | yes      | Workflow ID |

```json
{
  "name": "Updated Name",
  "description": "optional",
  "envVars": [{ "name": "KEY", "value": "val", "isSecret": false }],
  "deployConfig": {
    "route": {
      "pattern": "api.example.com/my-workflow/*",
      "zoneName": "example.com"
    }
  }
}
```

`kind` cannot be sent: it is set when the workflow or function is created and never changes. A body with `kind`, whatever its value, answers `422` (`Validation failed`, on `kind`) and saves nothing.

`triggerCode` and `dependencies` are refused the same way: code and packages are project files. Write the HTTP entry to `handlers/fetch.ts` and packages to `package.json` with [`PUT /workflows/:workflowId/files/:path`](#put-workflowsworkflowidfilespath). A workflow that still has these older settings keeps deploying with them. Its trigger code must be converted with [`POST /workflows/:workflowId/project/convert-handlers`](#post-workflowsworkflowidprojectconvert-handlers) before a file under `handlers/` can be written.

`envVars` replaces the whole list. A name is capital letters, digits and underscores and can appear once; a name starting with `SECRET_` must have `isSecret: true`. Secrets are read back as `••••••••`: send that mask unchanged, as a secret of the same name, to keep the stored value. A mask for any other name, or sent as a plain value, answers `400` and saves nothing.

To avoid overwriting someone else's change, also send `envVarsBase`: the `envVars` string exactly as you last read it. If the stored variables are different now, the call answers `409` and saves nothing.

`deployConfig.route` is deployed to every account that has no deployment settings stored, so changing it takes `workflows:deploy` as well. A key without it may send the stored route back unchanged (the rest of the update saves); any other route, or none, answers `403` and saves nothing.

### `PUT /workflows/:id/share`

Share a workflow or function to its project, or stop. A shared item is
listed to everyone in the project — `GET /projects/:id/shared` and the
other workspaces' `GET /workspaces/:id/shared` — and is what a Call
Workflow step will pick from. Sharing shows **what it is, not the item**:
its name, kind, deployed version, workspace and who shared it. Someone
who cannot open its workspace still cannot read its graph, code, variables
or runs (`GET /workflows/:id` stays `404` for them).

The caller needs `share` in the workflow's own workspace (its admins and
editors; a viewer answers `403` "Only Editors can share"). Sharing one
already shared keeps who shared it and when; unsharing one that isn't is a
no-op. Moving it to another workspace in the project keeps the share. The
write holds to the workspace the caller was judged on: if the workflow moves
while the request is in flight it answers `409` "Something changed meanwhile.
Reload and try again" and changes nothing.

**Permission:** `workflows:write`

| Param | In   | Required | Description |
| ----- | ---- | -------- | ----------- |
| `id`  | path | yes      | Workflow ID |

```json
{ "shared": true }
```

Response: `{ "sharing": { "sharedAt": "2026-10-29T10:00:00.000Z", "sharedBy": { "id": "usr_...", "name": "Ama Mensah" } } }`,
or `{ "sharing": null }` when off.

A workflow or function records what it calls whenever its latest version is
saved. Unsharing it does not break a caller in another workspace right away: it
keeps what is deployed until it is deployed again, and that deploy can no
longer resolve a target it cannot reach. So an unshare whose response carries
`brokenCallers` (`{ "count": 3, "first": ["Order Flow", "Billing"] }`) answers
the callers in other workspaces that the next deploy will break. The warning
does not block it: the call still unshares. `count` takes in every caller;
`first` names at most two, and only callers in workspaces the key (or its
creator) can open, so a workspace key sees the rest as a count alone.

### `DELETE /workflows/:id`

Delete a workflow.

**Permission:** `workflows:delete`

| Param | In   | Required | Description |
| ----- | ---- | -------- | ----------- |
| `id`  | path | yes      | Workflow ID |

Response: `{ "ok": true }`, or `{ "ok": true, "brokenCallers": { "count": 3, "first": ["Order Flow", "Billing"] } }`
when other workflows call it, named as for an unshare above. Deleting it is
still allowed: the callers keep what is deployed until they are deployed again,
and that deploy can no longer resolve the target.

Refused with `400` `{ "error": "A live version is locked. Unlock it in the dashboard before deleting." }`
while a locked version is live on any of the workflow's accounts, and with `409`
`{ "error": "It is still deployed. Take it down from every account first." }` while it
is deployed, or being deployed, on any account: deleted then, its Worker would go on
running on Cloudflare with nothing left to take it down. Its test sessions keep
running, and the refusal is recorded in the audit log as `workflow.delete.blocked`.

---

## Scripts

Scripts share the workflow record (same routes, same versioning) but compile to a **fetch-only** Cloudflare Worker instead of a `WorkflowEntrypoint`. They are designed for stateless transform-and-forward use cases — webhooks, HTTP proxies, simple request handlers.

A script is just a workflow with `kind: "script"`. Set at create time:

```json
POST /workflows
{ "name": "Webhook Forwarder", "kind": "script" }
```

The `kind` field is immutable after creation: `PATCH /workflows/:id` answers `422` to a body with `kind`, and `POST /versions` or a revert answers `400 Invalid IR` to a document of the other kind. The dashboard's Import asks which kind a file is and refuses a file of the other kind.

### Constraints

Scripts run inside an `async fetch(request, env)` handler with no durable runtime, so the IR has tighter rules than a workflow:

| Constraint                 | Detail                                                                                                                                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One invocation per run     | A script runs on an HTTP request (its Worker URL, or `POST /run/:id`) or a Trigger node's schedule. Each one is recorded as a run.                                                                              |
| No durable-runtime nodes   | `sleep`, `sleep_until`, and `wait_for_event` are rejected at validation time. They require a durable instance the script doesn't have. Use a workflow if you need any of these.                                 |
| No `WORKFLOW` self-binding | The generated Worker has no Workflow binding to itself (it isn't a Workflow). Sub-workflow bindings (calls into other deployed workflows) and resource bindings (KV/D1/R2/etc.) are still detected and emitted. |
| No instance lifecycle      | No pause/resume/terminate. `POST /workflows/:id/trigger` returns 400 for scripts. Each HTTP request is a fresh invocation, recorded as a run.                                                                   |

### Steps in a function

A function's steps are steps: every `step` node — top level or inside a branch, try, loop or parallel arm — is a module, `steps/<id>.ts`, exactly the file a workflow's step gets, and `runGraph` runs it through the AwaitStep step primitive. The call goes through `stepArgs`, a pass-through, so a module may type its parameter with only what it reads:

```ts
import { createInlineHost, createWorkflowContext, stepArgs } from "#awaitstep/runtime";
import $fetch_user from "#app/steps/k3j9x_a1b2c3.js";

export async function runGraph(env: Env, event: { payload: any }) {
  const flow = createWorkflowContext({
    env,
    event: {
      payload: event.payload,
      timestamp: new Date(),
      instanceId: globalThis.crypto.randomUUID(),
    },
    host: createInlineHost(),
  });
  const fetch_user = await flow.step("k3j9x_a1b2c3", (ctx) =>
    $fetch_user(stepArgs({ env, event, inputs: {}, ctx })),
  );
  …
}
```

The host is the in-request one: a step's body runs right there, in the request, with `ctx.attempt`, the node's retries (`retryLimit` counts retries after the first attempt, as on Cloudflare; delay and backoff between them) and its per-attempt timeout — but nothing is persisted. A step retries by default as in a workflow (2 retries, 5 seconds apart, exponential) unless the node sets `retryLimit` (`0` disables retries), and times out only when the node sets `timeout`. The host caps what a node can ask for: at most 10 attempts, and at most 30 seconds for any one backoff pause or attempt timeout. A timed-out attempt is abandoned, not aborted: with retries, the next attempt may run while it still does, so a body that is not idempotent should not combine the two. The body's `return` is the step's value; a later step that names it receives it as an input, and the node's **Return this value** switch (`data.export`) puts it in the response (below). A step's code is handed no `step` object, in a function as in a workflow: it already runs inside a step, and a step does not start another (Cloudflare's rules of Workflows: avoid nested steps). Code that calls `step.do`, `step.sleep`, `step.sleepUntil` or `step.waitForEvent`, as a module or inline, is refused on save (`400 Invalid IR`, on the step) and on deploy or test start, with ``\`step.do\` can’t be called from a step’s code: a step does not start another step. Move it into its own node.`` A module saved with the older `({ env, event, inputs, step, ctx })` signature still runs (its `step` is `undefined`) and loses the parameter on its next save. The names the generated body binds or uses — `flow`, `step`, `env`, `event`, `ctx`, `inputs`, `runGraph`, `workflow`, `_results`, `_round`, `err`, the runtime's own exports — and the runtime's globals (`fetch`, `console`, `crypto`, `Date`, `Response`, `JSON`, `URL`, …) are reserved: a node called one of them gets a `_node` suffix in generated code. A step marked `inline` is the exception: its code is pasted raw into `runGraph`, owns the surrounding scope, and has no retries or timeout. A `return` in it (outside a function it defines) leaves the function it lands in, so it is allowed only where nothing runs after it: the last step of the run, which gives the output, or the last of a parallel's path. Anywhere else, and straight in a loop's body (a parallel's path inside a loop is still a path), a save answers `400 Invalid IR` naming the step, Check lists it and a deploy answers `400`, with `Inline step "<name>" returns while more is still to run: …`. In a Function it may not return the response while any node has **Return this value** on. An inline step's `break` or `continue` (with no loop or `switch` of its own) must reach a loop around it: outside a loop, in a parallel's path, or after a branch's or wait's paths join (those nodes run in a function the paths call), it is refused the same way with ``Inline step "<name>" uses `break` or `continue` where no loop is around it…``; use an Exit node to leave a loop.

`GET /source` therefore lists a function's `steps/*.ts` modules and `awaitstep/runtime.ts` beside `worker.ts`, and its `manifest.steps` names each top-level node and each step inside a container, with `filePath` for every step module. Other node kinds (`http_request`, `sub_script`, custom nodes, containers) run in a function without a step boundary, as before.

### A step is a module

A step's `data.code` is the module the worker imports, verbatim:

```ts
export default async function sample_step({ env, event, inputs, ctx }) {
  // Write your business logic here

  return { result: 'ok' }
}
```

- **The function is named after the step**, as code reads the step's name: the display name as a lowercase identifier (`Sample Step` → `sample_step`; one word such as `fetchOrder` stays as typed), a reserved name suffixed `_node` (`class` → `class_node`), a repeat suffixed `_2`. A module whose default export is a function of another name, or no function, is refused: `POST /versions` answers `400 { "error": "Invalid IR", "details": [{ "nodeId", "path": "nodes.<id>.data.code", "message": "The function must be named `sample_step`, …" }] }`, and the canvas says the same under the editor. Renaming a step on the canvas renames the function when it still carried the old name. The document's `nameStyle` decides the case: `lowercase`, or `typed` to keep the case of the name (`Sample Step` → `Sample_Step`). A save without it keeps what the latest version does, and a first version gets `lowercase`. A stored document without the field is `typed`.
- **Earlier steps are read from `inputs`**: `inputs.fetch_user.id`, `inputs?.x`, `inputs["x"]`, `const { fetch_user } = inputs;`, or a parameter `{ inputs: { fetch_user } }`. The worker passes exactly the upstream values the module reads and the call site can bind — every earlier step in the same arm or an enclosing one, and a step inside another arm only when a function returns it (it is hoisted); a join of two arms and a `then` continuation run at the top level. A module that uses `inputs` whole (`...inputs`, `helper(inputs)`, a rest element, a renamed parameter) receives every value in scope. A bare upstream name is not in scope. A `{{ step.path }}` expression inside a step's code resolves to `inputs.<var>.path`.
- **A container binds through `inputs` too**: a loop body step reads `inputs.<itemVar>` and `inputs.index`; a catch arm step reads `inputs.error`. A container's binding wins over an earlier step of the same name. A loop's value is a list with one entry per round: the value of the last node in the body that gave one back that round, wherever it sits (a branch's arm and a try/catch included), and `null` for a round where none did; the round that hit a Break counts too. So `return inputs.item.match ? inputs.item : undefined` gives a list with the match in each matching round and `null` in the others. A loop with nothing in its body that gives a value has no value.
- **A container's result is bound**: a function's parallel results (the `allSettled` array) and a yielding loop's list are kept in a `const` in `runGraph` even when no later code names them, so the generated graph shows the result on the node's variable rather than an `await` with no handle. A later step that reads that variable receives it through `inputs`; an unused plain step's value is still dropped from the generated code.
- **A loop's item name is a plain identifier**: `itemVar` must be an identifier that is not a keyword, does not start with `$`, and is not one of the names a loop body's generated code uses (`env`, `event`, `inputs`, `step`, `ctx`, `flow`, `stepArgs`, `waitForEventOrTimeout`, `_loop_i`, `_loop_turns`, `_loop_exit`, `_results`, `_round`, `err`, `index`, `Promise`) (it is a binding in generated code and the key a body step reads from `inputs`); `POST /versions` answers `400 Invalid IR` otherwise, naming `nodes.<id>.data.itemVar`. Nor may it be the name a node inside that loop has in code when that node's variable holds a value (it would hide the item): a save answers `400 Invalid IR`, Check lists it on the loop and a deploy answers `400`, with ``Loop "<name>" item name `<item>` is also step "<step>" inside this loop. Rename one.`` A step's code is capped at 250,000 characters.
- **A step is not named after a global.** The function would shadow it inside its own body (`function fetch() { await fetch() }` calls itself), so a step called `fetch`, `Response`, `console`, `JSON`, `URL` and the other runtime globals gets `_node` (`fetch_node`), as a keyword does.
- **A body is still accepted.** Code without `export default` (an older version, an older client, an agent writing statements) is wrapped into the module on save and on load — imports to the top, `const { … } = inputs;` for the earlier steps and the container bindings (`item`, `index: _loop_i`, `error: err`) it named bare — so the version is stored in module form from its next save and generates as it always did. A body that declares one of the module's own parameter names (`const ctx = …`) runs nested inside the function, so the declaration cannot clash. Re-posting an old body-shaped document unchanged is still a no-op save.
- **Inline is the exception**: `inline: true` keeps raw statements pasted into the surrounding scope, no signature, no module; an inline step holding a module is refused. Because it shares that scope, an inline step may not declare or import at its top level a name the generated code binds beside it (`env`, `event`, `flow`, `step`, `stepArgs`, `waitForEventOrTimeout`, `createWorkflowContext`, `createInlineHost`, `createAwaitstepPlatform`, `platform`; inside a loop also `_loop_i`, `_loop_turns`, `_loop_exit`, `_results` and `_round`, and inside a catch block `err`; nor another node's `$<name>`, a step module's import, or a sub-workflow's `<name>__instance`): a save answers `400 Invalid IR`, Check lists it on the step and a deploy answers `400`, with ``Inline step "<name>" declares `step`, which generated code uses. Rename it.`` (or ``… imports `stepArgs` from "<module>", which generated code uses. Rename it with `as`.``). A declaration inside a block or a nested function, or in a comment or string, doesn't count. Importing a runtime name from `#awaitstep/runtime` under its own name is fine: imports of one module are merged into one statement in the generated file, and a name bound to two different modules is refused (two type-only imports are let through; they are erased at build).
- **A node runs where it is connected**: the generated code runs a node that a container's chain stops at (a join, or a node after a fan-out) after the outermost container. So a node reached from inside a loop's body, or one that not every way through that container reaches, is refused: a branch with no else path counts the run no path matches, and a try/catch counts its catch path. A save answers `400 Invalid IR`, Check lists it on the node and a deploy answers `400`, with `"<node>" is connected inside "<container>" (after "<previous>"), but would run after it instead. Connect it to one node inside "<container>", or to the "then" connection of the container whose paths it joins.` The join of a top-level Parallel's or try/catch's paths, a node after the merge of a branch with an else path, and a path joining its container's `then` node are fine.
- **Containers nest at most 50 deep**: a branch, loop, parallel, try/catch or wait inside 50 others is refused, as the code generator recurses once per level. The nodes after a branch's or wait's paths rejoin run inside it, so each rejoin in a row counts as a level. `POST /versions` and a revert answer `400 Invalid IR` with the message below; Check lists it on that container and a deploy answers `400` with `"<container>" sits inside 50 other containers (each place paths rejoin before it counts as one), the most there can be. Flatten them, or move the inner part into a sub-workflow.`
- **Rejoining paths are written once**: when a branch's paths (or a wait's) rejoin, or a wait's two selectors name one node, the nodes from there on are one function each path calls, so rejoins in a row do not grow the code. A node another path also leads to (an outer branch's arm, or the branch's `then` when a run can skip its arms) is no rejoin of these paths: it runs after the outer container, and is accepted only when every path through that container reaches it. A node where every way through a block meets (a branch, a wait, a try/catch's try and catch, a parallel's paths) runs right after that block, in the arm or loop body the block sits in.
- `event.payload` is the request body and `ctx.attempt` the attempt number. There is no `step`.

### The HTTP entry: `handlers/fetch.ts`

A function's bundle has three parts: the generated graph module `awaitstep/function.ts` (its `Env`, `runGraph(env, event)` and the classes it calls), the step modules at `steps/<id>.ts`, and the Cloudflare bootstrap `worker.ts`, which imports the graph module and the handler modules and is imported by nothing. The HTTP entry is a project file, `handlers/fetch.ts`, seeded on the function's first save (a workflow gets one too) when the document brings no handler file and no legacy trigger code — written against AwaitStep's handler contract, never Cloudflare's:

```ts
import { runGraph } from '#awaitstep/function'
import type { FetchContext } from '#awaitstep/runtime'

export default async function ({ request, env }: FetchContext<Env>): Promise<Response> {
  try {
    if (request.method !== 'POST') {
      return new Response(null, { status: 200 })
    }
    const params = await request.json().catch(() => undefined)
    const graph = await runGraph(env, { payload: params })
    return Response.json(graph)
  } catch (error) {
    return Response.json({ message: error.message }, { status: 500 })
  }
}
```

`FetchContext` is `{ request, env, execution }` — `execution.waitUntil(promise)` keeps work alive after the response. A workflow's entry imports `startWorkflow(env, params)` and `workflowStatus(env, instanceId)` from `#awaitstep/workflow` instead. A version saved with no handler file still generates, with this same logic inline in `worker.ts`:

```js
try {
  if (request.method !== 'POST') {
    return new Response(null, { status: 200 })
  }
  const params = await request.json().catch(() => undefined)
  const event = { payload: params }

  const graph = await runGraph(env, event)

  return Response.json(graph)
} catch (error) {
  return Response.json({ message: error.message }, { status: 500 })
}
```

Override it by writing your own `handlers/fetch.ts` (`PUT /workflows/:id/files/handlers/fetch.ts`); a function saved for the first time already has one to edit.

`event.payload` mirrors the workflow runtime convention so node code referencing `event.payload.X` works unchanged whether deployed as a workflow or a script.

### Returning values from a function

A step and an HTTP request are in the response only when their node says so; a sub-workflow and a sub-script are returned unless theirs says otherwise. `runGraph` returns `{}` when nothing is returned:

| Node data                                           | Response      | Notes                                                                                                                                      |
| --------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `{ code: "…" }`                                     | not returned  | The value still reaches later steps that name it; a step nothing names runs as a bare `await …;`.                                          |
| `{ code: "…", export: true }`                       | `graph.<var>` | `<var>` is the node's variable name — its display name as a lowercase identifier (`Fetch User` → `fetch_user`).                            |
| `{ code: "…", export: true, exportAs: "user" }`     | `graph.user`  | An identifier (`/^[A-Za-z_$][A-Za-z0-9_$]*$/`); anything else falls back to `<var>`. Two nodes asking for one key get `user` and `user_2`. |
| a returned step inside a `branch`/`try_catch`/… arm | `graph.<key>` | The value is hoisted out of the block (`let <var>;` at the top) and is in scope for the steps after the container.                         |
| `http_request` with `export: true`                  | `graph.<key>` | Off by default, like a step. An inline HTTP node (`inline: true`) still binds its response, so it can be returned.                         |
| `sub_workflow` / `sub_script` with `export` unset   | `graph.<key>` | Returned by default — their handle or output is usually needed later. `export: false` takes one out.                                       |

On the canvas the switch is **Return this value** on a step, an HTTP request, a sub-workflow and a sub-script, with the key beside it and a **Response key** field when on; the Code view's step inspector shows **Returned as** `<key>`. A step and an HTTP request start with the switch off; a sub-workflow and a sub-script start with it on. The step manifest (`GET /workflows/:id/source` → `manifest.steps[].exportKey`) carries the key actually used, for the top-level nodes it lists (a returned child inside a container arm is hoisted and returned, but has no manifest entry of its own). A switched-on step whose body has no `return` is not returned — the canvas says so.

The legacy form — a display name starting with `EXPORT_` — still returns the node (the prefix is stripped from the variable name and key) and the canvas shows such a node's switch as on and locked; rename the node to change it. An `inline` step has no return value to return; it surfaces a value by declaring `const <var> = …` itself, where `<var>` is the node's variable name.

**What a step body can read.** `inputs.<var>` for the earlier steps that hold a value (the canvas lists them under the editor): every earlier step in the same arm or an enclosing one, and a step inside another arm only when it is returned, since that hoists it; `event.payload` (the request body); and `ctx.attempt`. A plain child of another arm is scoped to that arm, as is a sibling arm's. When a branch's arms — or both of a wait's paths — fall into the same node, that node runs on each path: the merge is emitted inside every arm, so each copy sees what its own path created. Its value is scoped to those paths, so a node after the container cannot read it. A `then` continuation runs once, after the container, at the top level. The same rule binds a workflow's step inputs, except that a workflow hoists nothing.

### Invocation

Once deployed, call it through the API with a key —
[`POST /run/:workflowId`](#post-runworkflowid), or invoke the Worker directly
via HTTP. Both are [recorded as runs](#post-workflowsworkflowidcall):

```
POST https://<your-worker-url>
Content-Type: application/json

{ "anything": "here" }
```

The body is parsed and exposed to nodes as `event.payload`. The response is `Response.json(graph)` by default (or whatever your `handlers/fetch.ts` returns). `POST /workflows/:id/trigger` is **not** valid for scripts.

---

## Projects

Project mutations (create, rename, delete) are organization-level: a
project-scoped access key answers `403`.

Every project has at least one workspace. `POST /projects` creates the
project together with its `Default` workspace (both or neither) and returns
it as `defaultWorkspace`. Listed projects carry what the dashboard shows:
`workspaces` (id, slug, name, colour; oldest first), `health` (workflow,
deployed and failing counts, last run), `lock`, `members` (sessions only; a
key gets an empty list) and the caller's `viewerRole` and `viewerCan`.

Who sees a project: the organization's owners and admins, its project
members, and anyone with a role in one of its workspaces. Everyone else gets
`404` on it, and its counts and lists leave it out. Renaming (`PATCH`, which
also takes `slug`) and deleting a project is for its admins (org owners and
admins, or a `project_members` row with `admin`); any member may create one,
and becomes its admin unless they run the organization. A key acts with the
standing of whoever minted it, so a member's key is refused too. Item routes
(`/projects/:id`, `/projects/:id/move`) need no `org` parameter: the project
carries its organization.

Slugs are lowercase letters, digits and inner hyphens, up to 100 characters,
and may not be a page the dashboard already serves at that level
(`settings`, `account`, `items`, `projects`, `resources`, `audit`, `inbox`,
`whats-new`). Such a slug answers `422`.

### `GET /key/reach`

**Permission:** `projects:read` for a key or signed-in app on the whole organization; `workflows:read` for one on projects or workspaces.

What the calling key or app reaches, by name and slug: its organization first, then each project and workspace of its own scope. A tool that keeps workflows in folders (`<organization>/<project>/<workspace>`) reads this for the names of the folders. A project key reaches every workspace of its projects, and those are not listed here: read them with `GET /workspaces`. Nothing outside the key's scope is listed, and the rows come in no fixed order.

```json
{
  "level": "project",
  "places": [
    {
      "kind": "organization",
      "id": "org_1",
      "name": "Acme",
      "slug": "acme",
      "projectId": null,
      "projectSlug": null
    },
    {
      "kind": "project",
      "id": "prj_1",
      "name": "Billing",
      "slug": "billing",
      "projectId": "prj_1",
      "projectSlug": "billing"
    }
  ]
}
```

A workspace row carries the id and slug of the project it is in. An organization key gets its organization only: workflow work happens at a project or a workspace. A session gets `400` `{ "error": "This read is for access keys and signed-in apps" }`.

### `GET /projects`

The projects in the organization the caller can open, each with the
workspaces, health and people the caller may see. `viewerRole` is `admin`,
`member`, or `null` for someone who reaches the project through a workspace
grant alone.

**Permission:** `projects:read`

### `POST /projects`

Create a new project.

**Permission:** `projects:write`

```json
{
  "name": "My Project",
  "slug": "my-project",
  "description": ""
}
```

### `PATCH /projects/:id`

Update a project.

**Permission:** `projects:write`

| Param | In   | Required | Description |
| ----- | ---- | -------- | ----------- |
| `id`  | path | yes      | Project ID  |

```json
{
  "name": "Updated Name",
  "description": "optional"
}
```

Answers the project as saved: `{ id, organizationId, slug, name, description,
createdAt, updatedAt }`.

### `DELETE /projects/:id`

Delete a project with its workspaces and workflows. Refused with `409` and
nothing deleted while the project is locked ("Turn off the deletion lock
first"), while a workspace in it is locked on its own ("Sales is locked";
"2 workspaces in it are locked"), or while a workflow or function in it is
still deployed ("1 workflow or function in it is still deployed. Take it down
first.").

**Permission:** `projects:delete`

| Param | In   | Required | Description |
| ----- | ---- | -------- | ----------- |
| `id`  | path | yes      | Project ID  |

### `PUT /projects/:id/lock`

Session only (an access key answers `403`, whatever it holds): a key that may
delete must not be able to lift the lock first. Turns the project's
deletion lock on or off (project admins: org owners and admins, or a
`project_members` row with `admin`). While it is on, the project cannot be
deleted or moved to another organization, and none of its workspaces can be
deleted. Turning on a lock that is already on keeps who set it and when;
turning off one that is off is a no-op. The lock guards the project and its
workspaces themselves, not what is in them: workflows, versions, keys and
variables inside are still edited and deleted as their own permissions allow.

```json
{ "locked": true }
```

Response: `{ "lock": { "setBy": { "id": "usr_...", "name": "Ama Mensah" }, "setAt": "2026-10-29T10:00:00.000Z" } }`,
or `{ "lock": null }` when off.

### `GET /projects/:id/shared`

Session only (an access key answers `403`). The project's Workflows & functions page:
every workflow and function shared to the project, newest share first.
Anyone who can open the project reads it, including items whose workspace
they cannot open — the item's name and its workspace's name and colour are
published to the project; nothing else about that workspace is.

| Param    | In    | Required | Description                        |
| -------- | ----- | -------- | ---------------------------------- |
| `id`     | path  | yes      | Project ID                         |
| `kind`   | query | no       | `workflow` or `script`             |
| `cursor` | query | no       | Pagination cursor                  |
| `limit`  | query | no       | Items per page (1–100, default 50) |

Each item:

```json
{
  "id": "wf_...",
  "name": "Provision account",
  "kind": "workflow",
  "version": 7,
  "sharedAt": "2026-10-29T10:00:00.000Z",
  "sharedBy": { "id": "usr_...", "name": "Lena Vogel" },
  "from": { "id": "ws_...", "slug": "it", "name": "IT", "colour": "blue" },
  "usedBy": [],
  "canOpen": false,
  "unshare": { "allowed": false, "reason": "Only people in IT can unshare it" }
}
```

`version` is the deployed version (null for a draft). `canOpen` is whether
the caller can open `from` (and so the item). `unshare` is whether they may
unshare it with `PUT /workflows/:id/share`: they need `share` in `from`.
`usedBy` (the workspaces that call it) is not filled in yet: callers are
recorded on every save, and Delete and Unshare warn about them, but this list
does not carry them. Callers never block unsharing.

### `POST /projects/:id/move`

Session only. Move the project to another organization the caller also runs
(owner or admin of both: `403` otherwise), as one unit. Its workspaces,
workflows, keys and variables (its own and its workspaces') go with it. People who are not in the target
organization lose their rows in it; the rest keep theirs; open invitations
lose their places in it. Moving a project to the organization it is in
answers `400`; a slug another project in the target already uses answers
`409` and moves nothing; so does a locked project ("Turn off the deletion lock
first") — a move takes it out of the organization. A workspace's own lock
does not hold the project. A project with a workflow or function still
deployed also answers `409` and stays: a deployed Worker reports its runs, and
is taken down, in the organization it was deployed in. Take them down, move
the project, then deploy again.

```json
{ "organizationId": "org_..." }
```

---

## Workspaces

A workspace is a room inside a project: workflows and functions live in
exactly one. Workspace routes take a project key or a session; an
organization-level key answers `403`.

**Who sees a workspace.** Org owners and admins and the project's admins and
members open every workspace in the project; anyone else opens only the
workspaces they hold a role in. A workspace the caller may not open is `404`
on every route, and never appears in a list or a count: nothing says it
exists.

**Roles.** In a workspace the caller is an `admin`, an `editor` or a
`viewer`: org owners/admins and project admins are admins everywhere, a
project member is an editor everywhere (a workspace grant can raise that to
admin), and a workspace grant alone gives its own role. A viewer reads and
runs; building, deploying and sharing need an editor; managing the
workspace, its members, keys and variables needs an admin. Every refusal is
`403` with the same reason the dashboard shows on the disabled action. A key
acts with the standing of whoever minted it (its creator's roles in the
project and workspace), needs the matching scope as well, and stops working
(`401`) once its creator can no longer open the project.

### `GET /workspaces`

The project's workspaces the caller can open, oldest first, each with
`counts` (workflows, deployed, functions, `sharedOut` — shared to the
project, runs in the last 24 hours, failing, last run), `createdBy`, `lock`, `inheritedLock`, `members` (sessions only; a
key gets an empty list), `viewerRole` and `viewerCan`. Each member carries
their effective `role`, `inherited` (it comes from the project or org, not a
grant here), `projectRole` (what the project alone gives), `orgRole` for
owners and admins, and `lastActiveAt`.

**Permission:** `workspaces:read`

| Param       | In    | Required | Description                    |
| ----------- | ----- | -------- | ------------------------------ |
| `projectId` | query | session  | or the `org` + `project` slugs |

### `POST /workspaces`

Create a workspace (project admins). `slug` defaults to the name, slugified;
`colour` is one of `green`, `blue`, `amber`, `purple`, `rose`. `members`
("who can get in") gives people already in the organization a role here,
written with the workspace as one unit; someone outside the organization
answers `409` and nothing is written; a row that counts no higher than what
the project already gives the person is skipped. A key creates the
workspace but not its roster (`members` from a key → `403`). A slug another
workspace in the project uses answers `409`; a reserved one (`workspaces`,
`shared`, `members`, `connections`, `api-keys`, `variables`, `settings`: the project's own
pages) `422`.

**Permission:** `workspaces:write`

```json
{
  "name": "Sales",
  "slug": "sales",
  "description": "",
  "colour": "blue",
  "members": [{ "userId": "usr_...", "role": "editor" }]
}
```

### `GET /workspaces/:id`

One workspace, as stored.

**Permission:** `workspaces:read`

### `PATCH /workspaces/:id`

Rename, re-slug, describe or recolour (workspace admins). A slug a sibling
uses answers `409`. A workspace whose slug is still `default` takes a new slug
from its new name when `name` is sent without `slug` (`Sales` → `sales`); if a
sibling already has that slug, or the name has no letters or digits, the rename
goes through and the slug stays `default`. Any other workspace keeps its slug
on rename.

**Permission:** `workspaces:write`

```json
{
  "name": "Sales",
  "slug": "sales",
  "description": null,
  "colour": "amber"
}
```

Answers the workspace as saved, in the shape of `GET /workspaces/:id`:
`{ id, projectId, slug, name, description, colour, createdBy, createdAt,
updatedAt }`.

### `DELETE /workspaces/:id`

Delete the workspace with the workflows in it (workspace admins). Refused
with `409` and nothing deleted when the workspace is locked ("Turn off the
deletion lock first"), its project is locked ("Locked by Project 101"), it is
the project's last workspace, or a workflow or function in it is still
deployed ("2 workflows or functions in it are still deployed. Take them down
first."): their Workers would go on running on Cloudflare with nothing left to
take them down.

**Permission:** `workspaces:delete`

### `PUT /workspaces/:id/lock`

Session only (an access key answers `403`). Turns the workspace's own deletion
lock on or off (its admins and editors; a viewer answers `403`). While the
project is locked its lock covers every workspace in it and this answers
`409` "Locked by Project 101", on and off. Same body and response as
`PUT /projects/:id/lock`.

### `GET /workspaces/:id/shared`

What the project's **other** workspaces shared ("Shared with Sales"),
newest share first; the workspace's own shared items are not listed. Same
items, query and pagination as `GET /projects/:id/shared`, except `unshare`
is always `{ "allowed": false, "reason": "Unshare it from its own workspace" }`:
the list is read-only here. A workspace key gets `canOpen: false` on every
row: it opens only its own workspace, which this list leaves out. Project
and workspace keys with `workflows:read` read this metadata of other
workspaces' items by design: it is what the project publishes.

**Permission:** `workflows:read`

### `POST /workspaces/:id/move-workflows`

Move workflows from this workspace to another one in the same project
(workspace admins). A target that is not this project's, or that the caller
cannot open, answers `404`; one the caller cannot build in (a Viewer there)
answers `403`; workflow ids that are not in this workspace move nothing, and
`moved` lists the ids that did.

**Permission:** `workspaces:write`

```json
{
  "workflowIds": ["wf_..."],
  "targetWorkspaceId": "ws_..."
}
```

Response: `{ "moved": ["wf_..."] }`

### `GET /scope`

Session only. What the dashboard URL `/{org}/{project}/{workspace}` names:
`{ found: true, org, project?, workspace? }`, each level with its id, slug,
name, lock (a workspace its colour, an org its logo), the caller's role there
and `viewerCan`; or `{ found: false, notFound: {
kind, slug, parent } }` naming the first level that did not match. A slug the
caller may not open reads as not found. It carries no people, counts or runs:
each page section reads its own.

| Param       | In    | Required | Description                      |
| ----------- | ----- | -------- | -------------------------------- |
| `org`       | query | yes      | Organization slug                |
| `project`   | query | no       | Project slug                     |
| `workspace` | query | no       | Workspace slug (needs `project`) |

### Page summaries

One request per page section, shaped to what it renders. They are dashboard
reads: no whole rows, no emails outside the audience `/scope` and
`/members` define, and no secret or credential.

- `GET /orgs/:slug/home-summary` — `{ projects, deployed, failing: { count, first }, activity[≤5] }`
  for the org home; `first` is the most recent failure's workflow, project,
  workspace and run, or `null`. `activity` is Recent activity, newest first:
  each successful deploy, each workflow's latest failed run and each share to
  the project, in workspaces the viewer can open — `{ id, kind:
"deployed"|"failed"|"shared", workflow: { name, kind }, version, project: {
slug, name }, workspace: { slug, name, colour }, at }`, `version` set on a
  deploy only.
- `GET /projects/:id/summary?org=` — `{ admins: { count, people[≤5] },
projectKeys, variables: { total, own, inherited, first[≤2] }, shared: {
count, first[≤2] } }` for the workspaces page's Project-wide cards.
- `GET /workspaces/:id/overview` — `{ description, firstInProject, counts,
people, runsByHour, needsAttention, recent[≤4], shared: { out, in } }` for a
  workspace's Overview; an empty workspace asks for nothing else.
  `runsByHour` is its runs in each of the 24 hours up to now, oldest first, as
  `{ runs, complete, failed }`.
- `GET /projects/:id/page/…` and `GET /workspaces/:id/page/…` — a project's and
  a workspace's own pages, one endpoint per section (session only; the shapes
  follow the page). Project: `general`, `general/removal` (read when Delete
  opens), `welcome`, `new-workspace`, `workspaces` (its cards), and what its
  switcher, menus and dialogs draw: `workspace-switcher`, `menu`,
  `workspace-options`, `workspace-slug?name=`, `new-workspace/people`,
  `add-people`, `move-orgs`. Its settings lists, a page at a time (`?cursor=`):
  `accounts` (with `accounts/:connectionId/removal`, read when Remove opens), `workspace-accounts`,
  `keys/own`, `keys/reaching`, `keys/workspaces`, `members/whole`,
  `members/workspaces`; and what its account pickers draw: `account-options`,
  `default-account-options`, `addable-accounts`, `default-account`.
  Workspace: `general`, `welcome`, `items?kind=&filter=` (a page of rows, with
  each filter's count on the first), `shared` (what the project's other
  workspaces shared, a page at a time), `add-people`, `account` (its Deploys
  to), `keys/own`, `keys/shared`, `keys/project`, `members/own`,
  `members/inherited`, `members/leaving`, and, read when Move opens, `move`
  and `move/items`.
- `GET /org-page/…?org=` — an organization's dialogs and pickers, the same way:
  `home-projects?search=&recent=&cursor=` (the org home's cards, 24 a page, the
  first of `recent` leading), `project-options`, `project-switcher`, `invite-places`, `people-options`,
  `admins`, `landing-project?recent=`, `project-slug?name=`; Settings' lists, a
  page at a time: `accounts`, `keys`, `members`, `invitations`; and
  Resources › Nodes: `marketplace/filters` (the Show pills' and categories'
  counts and the chosen registry) and
  `marketplace/nodes?section=installed|available&category=&q=&cursor=` (24
  cards a page, by name).
- `GET /orgs/switcher` — the org switcher's rows.
- `GET /workspaces/:id/settings-counts` — `{ members, keys, variables }` for
  Workspace Settings' tab pills; a tab's list loads when it opens.
- `GET /projects/:id/connections/summary` — `{ default }` for Project Settings'
  Cloudflare account; with `?workspaceId=`, `{ workspace }` for Workspace
  Settings' Deploys to. The account lists load when the picker opens.
- `GET /workflows/:id/summary` — `{ currentVersion, versionCount,
lastSuccessfulDeploy, latestDeploy, deployCount, runs: { counts, total,
byHour }, libraryUpdates }`. `libraryUpdates` lists
  each library item an account's live deployment bundled at an older version
  than the latest published one, one entry per item and account:
  `{ itemId, name, kind, latest, runs, accountId, accountName }`. The next
  deploy to that account bundles `latest`.
- `GET /workflows/:id/page/…` — a workflow or function's own page, one
  endpoint per section (session only; the shapes follow the page): `head` (its name, counts
  and what is live), `overview`, `versions`, `runs` (`?result=failed`),
  `run-statuses?ids=` (1–100, for the rows still going), `deployments`, and, read when
  they open, `deployments/:deploymentId` (a row's details), `live` (Take down),
  `removal` (Delete) and `unshare-impact` (who else calls it, as Unshare is pressed).
  `test-start` answers `{ blocked }`: why a test session can't start for the
  workflow as saved, or `null`. `bindings` lists in `testDatabases.set` which
  bindings have a test database, never the database itself, and in
  `testDatabases.elsewhere` the ones only project files or Library code use.
- `GET /resources/counts?org=` — `{ installedNodes, variables }` for
  Resources' two tab pills.
- `GET /connections/accounts?org=` — `{ data: [{ id, name, accountSuffix,
authKind, canDeploy, tokenStatus }], nextCursor }` for an accounts page that
  shows the organization's own accounts and nothing else of them.

`GET /scope` no longer carries `org.members`: the roster is `/members?org=`'s
answer, and only an org owner or admin sees other people's addresses.

### `GET /orgs`

Session only. The organizations the session is a member of, with the
caller's `role`, `projectCount`, `memberCount` and `viewerCan`, plus what
`/dashboard`'s org cards show:

- `grants`: the caller's own roles there as a card names them —
  `first: [{ kind: "workspace"|"project", name, role }]`, at most two (single
  workspaces first, each oldest first), and `more`, how many others there
  are. None for owners and admins, whose role covers everything.
- `health`: `{ failing, lastRunAt }` over the workflows in workspaces the
  caller can open — workflows whose latest run failed, and the last run's
  time (`null` with no runs).

### `PUT /orgs/:orgId/logo` · `DELETE /orgs/:orgId/logo`

Session only. Sets or clears the organization's logo; the organization's
owners and admins only (`403` with the reason otherwise, `404` for an
organization the caller is not in). Recorded as `organization.update`.

`PUT` takes the image itself as the body — `Content-Type: image/png` (or
`image/jpeg`, `image/webp`, `image/gif`), no JSON or base64 around it:

```bash
curl -X PUT "$API/api/orgs/$ORG_ID/logo" -H 'Content-Type: image/png' \
  --data-binary @logo.png -b "$COOKIE"
```

```json
{ "logo": "/api/images/img_3f9c…" }
```

The bytes decide: the file signature must be PNG, JPEG, WebP or GIF and
match the `Content-Type`, at most 200 KB and 4096 px on a side. Anything else
— an SVG, HTML, a body whose signature isn't the type it was sent as, an
empty body — is `400` with `{ "error", "field": "logo" }`, and nothing is
stored. A body over 200 KB is `413` before it is read. What is stored is the
image without its metadata: from a well-formed file, EXIF (with any GPS
location), XMP, comments and text chunks are dropped. The pixels, the colour
profile, a GIF's looping and the EXIF orientation (so a rotated photo still
shows upright) are kept. A file that is damaged once stripped is `400`. An
SVG logo is drawn to a PNG by the dashboard before it is sent. The previous
logo's path answers `404` from then on. `409` means another upload or removal of the
same logo landed first; nothing changed, so send it again. `DELETE` answers
`{ "logo": null }`.

### `GET /images/:id`

No session. An uploaded photo or logo, at the path its owner's `image` or
`logo` holds. The id is 128 random bits, new for every upload. Served with
the type detected at upload, `X-Content-Type-Options: nosniff`,
`Cache-Control: private, max-age=86400` (a day, in the browser only, so a
removed image stops showing within it),
`Content-Security-Policy: default-src 'none'; sandbox` and
`Cross-Origin-Resource-Policy: same-site`. An image that was replaced or
cleared, or whose owner was deleted, is `404`.

---

## Members and access

Who can work where, below the organization. Every answer here names people,
so the writes are session only; the two lists are open to a key holding
`members:read` at its own level. Org owners and admins run the access editor
and remove people; a project's admins add people to it, and a workspace's
admins manage its own grants — both may invite new addresses into their own
place only, as org Members. A grant at or
below what the project already gives someone is refused (`409`), since it
would do nothing now and quietly keep them in later.

### `GET /members`

**Permission:** `members:read` — an organization key reads the organization's people (`?org=`), a project key its project's; a workspace key holds no `members` cell.

With `?org=`: everyone in the organization, each with `role`, `joinedAt` and
`places` (where a plain member can work: a project-wide role, or a role in
one workspace, in projects the caller can open — naming and counting only
the workspaces the caller can open, and never a workspace in a project the
person holds project-wide; empty for owners and admins).
With `&project=<slug>`: the project's members in two groups, `wholeProject`
(owners, org admins, project admins and members, with how they reach every
workspace) and `workspacesOnly` (people with grants in workspaces the caller
can open, with those workspaces and roles).

### `GET /members/:userId/access`

The access editor's data (org owners and admins): the person, `orgRole`,
every project in the organization with its workspaces, and their
`projectRoles` and `workspaceRoles` keyed by id. `?add=<project slug>` also
answers that project's id as `addToProjectId` (null when the organization has
no such project).

### `PUT /members/:userId/access`

Save the editor: the org role and every project and workspace row of theirs
in the organization, replaced as one unit. Owners alone make or change
owners (`403`); the organization always keeps one owner (`409`, and then
nothing changes); an id outside the organization answers `404` and writes
nothing. A project or workspace named twice counts once, its last role
winning; a workspace row that counts no higher than what the project gives
the person is skipped. An org-wide role (`owner`, `admin`) drops the rows.

```json
{
  "orgRole": "member",
  "projects": [{ "projectId": "proj_...", "role": "member" }],
  "workspaces": [{ "workspaceId": "ws_...", "role": "admin" }]
}
```

### `DELETE /members/:userId`

Remove from the organization, with every row of theirs in it. The keys and
agent apps they made there are revoked in the same step, and an invite back
does not bring them back. Owners alone
remove an owner (`403`); the only owner cannot be removed (`409`).

### `GET /workspaces/:id/members`

Everyone who can open the workspace, with their effective `role`,
`inherited`, `projectRole`, `orgRole` and `lastActiveAt`.

**Permission:** `members:read` (project keys; a workspace key holds no `members` cell, an organization key no workspace)

### `POST /workspaces/:id/members`

Give someone in the organization a role here (`admin`, `editor` or
`viewer`). `409` with the reason when they are not in the organization, are
already in, or the role is at or below what the project gives them.

```json
{ "userId": "usr_...", "role": "editor" }
```

### `PATCH /workspaces/:id/members/:userId`

Change their grant's role; `409` when the new role would not count.

### `DELETE /workspaces/:id/members/:userId`

Remove their grant here. What the project gives them stays.

### `POST /workspaces/:id/invitations`

The workspace's admins invite people new to the organization (21b): one
invitation per address (up to twenty), each emailed, joining as an org
`member` with this workspace alone, at `role`. The same checks and limits as
`POST /invitations`: `409` naming an address already in the organization,
`422` for a malformed one, `429` past the email budget. An address the
organization has already invited answers `409` for an org owner or admin; for
anyone else (who can't see the org's invitations) it is skipped as if sent —
no second invitation, no email — so the answer never tells them who was
invited. The email budget counts every address sent either way. The
`invitation.create` audit row sits at this workspace. `201` with
`{ data: [{ id, email, expiresAt }] }` (the invitations created) for an org
owner or admin; anyone else gets `{ data: [{ email }] }`, one per address
sent, the same whether it was new or already invited.

```json
{ "emails": ["sam@newco.test"], "role": "editor" }
```

### `POST /projects/:id/members`

The project's admins (and org owners and admins) add someone already in the
organization (21a), either to the whole project or with one role in some of
its workspaces. One statement. Naming a workspace that isn't this project's
answers `404` and writes nothing; a workspace where they already hold a grant,
or where the project already gives them that much, is skipped. `201` with
what was written: `{ userId, scope: "project", role }` or
`{ userId, scope: "workspaces", role, workspaces: [{ id, name }] }`. `409`
with the reason when nothing was: not in the organization, an org owner or
admin (who reach every project), already in the project, already working in
some of its workspaces (the whole project is refused then: change their
access from the access editor), or the role would not count in any of the
workspaces named.

```json
{ "userId": "usr_...", "access": { "scope": "project", "role": "member" } }
```

```json
{
  "userId": "usr_...",
  "access": { "scope": "workspaces", "workspaceIds": ["ws_..."], "role": "editor" }
}
```

### `POST /projects/:id/invitations`

The project's admins invite people new to the organization (21a), as org
`member`s with the same `access` as `POST /projects/:id/members` — the whole
project, or the workspaces named, which must all be this project's (`404`
otherwise). Otherwise as `POST /workspaces/:id/invitations`.

```json
{ "emails": ["sam@newco.test"], "access": { "scope": "project", "role": "member" } }
```

### `GET /workspaces/:id/access-request`

The caller's open "Ask for edit access" request in this workspace, or
`null`.

### `POST /workspaces/:id/access-requests`

A Viewer asks for edit access. Addressed to the workspace's first admin by
name (`201`), who is told in their Inbox and by email; asking again answers
the open request (`200`) and puts it back in the admin's Inbox if its row is
gone (emailed again only then); an editor has nothing to ask for (`400`); a
workspace nobody else runs answers `409`.

### `POST /access-requests/:id/approve` · `POST /access-requests/:id/decline`

Answer a request (anyone who may manage the workspace's members; a request
in a workspace the caller cannot open is not found, before its state is
told). Approving makes the asker an editor in the same unit — only while
they are still a Viewer there, so someone raised to Admin meanwhile keeps
it — or records `alreadyEditing` when they were raised meanwhile; `409` when
the request was already answered (including by another answer sent at the
same moment) or the asker has since lost the workspace. The asker is told in
their Inbox.

---

## Invitations

Invitations into an organization. Session only. The collection is addressed
by `?org=` and is for owners and admins; an invitation is addressed by its
id, which is the token in the emailed link, and answered by the session
whose email it names. An invitation expires 7 days after it is sent or
resent. better-auth's own member and invitation endpoints are closed: this
is the one path.

### `GET /invitations`

Owners and admins (`?org=`; an invitation's id is its link): open, unexpired
invitations, newest first, with `places`, `sentAt`, `expiresAt`, `invitedBy` and `askedForNewAt`.

### `POST /invitations`

Invite people: one invitation per address (up to twenty a request), each
emailed. `places` apply to `member` invites only: a project-wide place takes
a project role, a workspace place a workspace role, no place twice, and no
workspace place a project-wide place in the body already covers at that
level or above (`422` otherwise). An address already in the organization,
or already invited, answers `409` naming it. A person may send a hundred
invitation emails an hour, resends included (`429` past that). `201` with
`{ data: [{ id, email, expiresAt }] }`.

```json
{
  "emails": ["sam@example.com"],
  "role": "member",
  "places": [{ "projectId": "proj_...", "workspaceId": "ws_...", "role": "editor" }]
}
```

### `GET /invitations/:id`

The invite page's state for the session that opened it: `open`,
`declined`, `wrong-account` (another address is signed in, or the session's
address is not verified: the card without its place, the inviter's address
or any action), `expired` (with `askedForNew`), or `gone` (accepted,
cancelled or unknown).

### `POST /invitations/:id/accept`

Join the organization with the invite's role and places, as one unit;
answers where to land (`{ org, project?, workspace? }` slugs). `403` for
the wrong account, `410` once expired, `409` while declined. The inviter is
told in their Inbox.

### `POST /invitations/:id/decline` · `POST /invitations/:id/undo-decline`

Decline, and take it back while the invite has not expired. A decline is
in the inviter's Inbox until it is undone.

### `POST /invitations/:id/ask-again`

After it expired: ask the inviter for a new one, once. The inviter gets an
email and an Inbox row that waits on them until they resend or cancel the
invite; `asked` says whether this call was the first.

### `POST /invitations/:id/resend` · `DELETE /invitations/:id`

Owners and admins (`?org=`): a fresh week and the email again — once per
ten minutes per invitation (`429` sooner) — or cancel. Cancelling an open or
declined invitation makes its link stop working; one already accepted or
cancelled answers `409`, one not in the organization `404`. Someone removed
from the organization, or no longer an owner or admin of it, has the
invitations they sent cancelled.

### `GET /me/invitations`

The open invitations waiting for the session's address, for `/dashboard`'s
"Waiting for you" — none for a session whose address is not verified. Each
has `token`, `org` (`name`, `slug`, `logo`), `invitedBy` (a name), `orgRole`,
`expiresAt` and `place`: where it leads first, as the invite page names it
(`{ kind: 'workspace', name, projectName, role }` or
`{ kind: 'project', name, role }`; `null` for an owner or admin invite).

---

## Versions

### `GET /workflows/:workflowId/versions`

List all versions for a workflow, newest first. Each has `createdBy` (the user
who saved it last — an undeployed version saved over in place takes its new
saver, and its `createdAt` moves to that save) and `createdByName`; both are
`null` on versions saved before authors were kept, and the name is `null` once
that person is removed. Saved with an access key, the user is the key's creator.

**Permission:** `workflows:read`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |

### `GET /workflows/:workflowId/versions/:versionId`

Get a specific version including its IR. Generated code is not stored or returned.

**Permission:** `workflows:read`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `versionId`  | path | yes      | Version ID  |

### `POST /workflows/:workflowId/versions`

Create a new version by submitting a workflow IR. The IR is validated and stored; code is generated at deploy.
While the latest version has never been deployed on any account, a save replaces it in place
(`200`); once it has gone out anywhere — live there now or since taken down — the save is a
new version (`201`).

A step's `data.code` is a module whose default-exported function is named after the step (see [A step is a module](#a-step-is-a-module)); a body (statements) is accepted and wrapped into the module before it is stored, and a module with a function of another name, or an inline step holding a module, fails validation with a 400 that names the node.

Node ids (and edge `source`/`target`) must be non-empty and free of control characters (U+0000-U+001F, U+007F-U+009F, U+2028, U+2029); any other text is accepted. A violation fails validation with a 400.

The same rule applies to an IR that is already stored: reading its source (`GET /workflows/:workflowId/source`), saving a version of it and deploying it all fail with a 400 until the id is renamed. The dashboard canvas still opens such a version, so the id can be fixed there.

A node whose type is not installed in the organization is stored all the same, and `POST /workflows/:workflowId/source/check` names it afterwards. Send `"requireInstalledNodes": true` in the body to have the save refuse it instead: nothing is stored and the answer is `422 { "error": "Install these nodes in the organization first", "details": [{ "source": "node", "nodeId", "message" }] }`, one entry per node.

**Permission:** `workflows:write`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |

```json
{
  "ir": {},
  "baseGraphHash": "3f2a…"
}
```

| Field            | Required | Description                                                                                                                                              |
| ---------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ir`             | yes      | The workflow IR document                                                                                                                                 |
| `baseGraphHash`  | no       | The `graphHash` the client loaded (`GET /full`, `GET /project`, or the previous save's answer), or `null` when the workflow had no version. See below.   |
| `replaceEntries` | no       | When this save adds a Trigger node, also replace these changed entry files (`handlers/fetch.ts`, `handlers/scheduled.ts`) that don't call it. See below. |

The current version is saved over in place while it has never gone out on any account (`200`); once it has — live there now, since taken down, or on its way out in a deploy still running — a changed IR becomes the next version (`201`). An unchanged IR answers `200` with the current version and writes nothing. The response is the version row plus `graphHash`, the precondition for the next save.

It may also carry `warnings`, a list of `{ nodeId, nodeName, message }`. The version is saved all the same. One names a workflow or function a call node can't reach, which a deploy refuses; the other a `${…}` typed in a text field, which is sent as typed. A revert answers with the same list.

With `baseGraphHash`, the save only goes through while the latest version's `graphHash` is the one sent; otherwise it answers `409` with `{ error, currentVersionId, currentGraphHash }` and writes nothing (`currentVersionId` and `currentGraphHash` are `null` while the workflow has no version). Send `null` to save only while the workflow still has no version. The check and the write are one statement, so two clients saving from the same base get one `2xx` and one `409`. An unchanged IR is accepted whatever the base, so a save retried after a lost response does not conflict with its own result. Without `baseGraphHash` the last writer wins, as before.

A document's `runtime.files` seeds the project-file table only on a workflow's first version and only while the table is empty (an import); every path it would create is held to the path, handler and manifest rules a `PUT /files` write meets, so a generated path, one under `steps/`, a handler look-alike (`handlers/Fetch.ts`) or an invalid `package.json` answers `422` `{ error: "Invalid project file path", details: [{ path, message }] }` (or `400` where the IR schema catches it first) and nothing is saved. A file the save would add, one made from inline `runtime.triggerCode` / `runtime.dependencies` or a Trigger node's entry included, also meets the file limits (size, number and total): over one, it answers `422` `{ error: "Invalid project files", details: [{ path, message }] }` and nothing is saved. Inline `runtime.triggerCode` / `runtime.dependencies` are honoured on a workflow's first version and, after that, only while the latest stored version itself carries that setting (see [Project files](#project-files)); the same holds for a `runtime.files` snapshot. A field the latest stored version does not carry — one it dropped when the file that owns it was created, one deleted since, or one the workflow never had — is ignored, and a document that differs from the current version only by such a field is an unchanged save (`200`, nothing written). To add trigger code, a dependency or a file to an existing workflow, write `handlers/…`, `package.json` or the file with `PUT /files`.

The document's `kind` must be the workflow's: a `"script"` document on a workflow, or a `"workflow"` document on a function, answers `400` with `{ "error": "Invalid IR", "details": [{ "path": "kind", "message": "This is a function. A workflow can’t become a function, or a function a workflow. Create a new one." }] }` and writes nothing.

How big a workflow or function may be is checked first:

- **At most 300 nodes and 1,000 connections**, whatever the node limit: past either, `400 Invalid IR` with `details: [{ "path": "nodes", "message": "A workflow can have at most 300 nodes; this one has 301. Move part of it into a sub-workflow." }]` (or `"path": "edges"` and `…at most 1,000 connections…`). Branch conditions are capped at 1,000 across the document too (`…at most 1,000 branch conditions…`). Check and a deploy refuse the same. These ceilings are fixed.
- **The node limit**: each organization's own, at or under the ceiling: 100 unless the install sets `WORKFLOW_NODE_LIMIT` or an instance owner sets one in Instance settings (50 to 300). Over it, `422 { "error": "Too many nodes", "details": [{ "path": "nodes", "message": "This workflow has 101 nodes, and the limit is 100. Remove 1 node, or move part of it into a sub-workflow." }] }`. A workflow already over a limit lowered since still saves while it has no more nodes than its latest version, and keeps deploying.
- **Nesting**: containers nested more than 50 deep (each rejoin in a row counts as a level) are `400 Invalid IR` with the message in [A step is a module](#a-step-is-a-module).
- **Names inline steps declare**: at most 500 at one inline step's top level (`details: [{ "path": "nodes.<id>.data.code", "nodeId": "<id>", "message": "Inline step \"<name>\" declares 501 names at its top level, more than the 500 an inline step may. Turn off “Inline, no step” to make it a step of its own, whose names stay its own." }]`), and 5,000 across a workflow's inline steps (`"path": ""`, `This workflow's inline steps declare 5001 names at their top level, more than the 5000 a workflow may. …`). Both are `400 Invalid IR` on save, and Check and a deploy refuse the same.
- **Generated code**: generation stops once one node's code (what runs inside it included) passes 5 MB, or the code written passes 25 MB in all: deep nesting writes its children again at every level, and each template node writes its own module with the template's whole body. Check, a deploy and a test start answer `422` with `Bundle validation failed: This workflow generates too much code (over 5 MB for one node, or 25 MB in all). Move part of it into a module step or a sub-workflow.`, the same line as a diagnostic.

A Trigger node must start runs some way: with HTTP off and no schedules the save is `400` (`details[0].path` is `trigger`). A workflow that needs neither drops the node.

What the generated code could not run as drawn is refused on save as well as on deploy and test start, with `400 Invalid IR` and one entry in `details` per problem (`nodeId`, `path`, `message`): an inline step that declares a name the generated code uses or `return`s while more is still to run, a loop item named like a step inside the loop, a node connected inside a container that would run after it, and a graph past the generator's limits (see [A step is a module](#a-step-is-a-module)). At most 200 problems are listed, 100 of them about names; fixing those and saving again lists the rest. The dashboard's Save refuses the same graphs with the same messages. A version stored before a save asked is still refused at deploy.

Cloudflare's rules of Workflows are checked on save, and again on deploy and test start. Each refusal is `400 Invalid IR`, with the node's id in `details[].nodeId` and the field in `details[].path`:

- **A condition or a loop's collection may not change when the run is replayed.** A branch condition (`nodes.<id>.data.branches.<i>.condition`), a while loop's condition or a loop's collection (`nodes.<id>.data.condition`, `nodes.<id>.data.collection`) and a Break's condition that calls `Date.now()`, `new Date()` (no argument), `Math.random()` or `crypto.randomUUID()` is refused with `<name>: the condition uses Date.now(), which changes when the run is replayed. Compute it in a step first and use its result.` `new Date(inputs.date)` reads its argument and is allowed, and the calls are not looked for inside strings or comments.
- **A condition or a loop's collection may only name what is in scope where its node runs.** A bare name in a branch, while or Break condition or a loop's collection that the generated code doesn't have there is refused, at the field's path: a value set later, inside a try or a parallel's path the node is outside, or on another branch's path (``Branch "<name>" reads `<x>` in its "<label>" condition, which isn't in scope there: …``), a node that returns nothing (`…, a node that holds no value …`), or a name not defined where it runs (`…, which isn't defined where it runs.`). That includes `inputs` (a condition reads a value by its node's name: `fetch_order.total`, not `inputs.fetch_order.total`), `step`, and `err` outside a catch path; `error` in a catch path adds ``In a catch path the error is `err`.`` In scope are earlier values on the node's path (a value set on only some paths into a join is let through and is `undefined` on the others), what its blocks bind (a loop's item, a catch path's `err`), what inline steps declare before it, import or declare with `var`, a Function's returned values (declared at its top, so readable after their block), `env`, `event` and the Worker's globals. A step module's `inputs.<name>` is held to the same scope: ``Step "<name>" reads `inputs.<x>`, which isn't in scope where it runs: …``. Save, Check and a deploy refuse the same.
- **A step's timeout is 30 minutes or less.** `config.timeout`, and the `data.timeout` a Step, a durable HTTP request and a Call Function read when the node has no `config`, are refused over 30 minutes with `<name>: the step timeout is over 30 minutes. To wait longer, use Wait for Event, or check in a loop with a Sleep.` A Sleep, a Wait for Event's timeout and a Call Workflow's wait for its child are not capped. A custom node definition's `runtime.defaultTimeout` follows the same rule.
- **Every duration is written the way the canvas writes it**: a whole number, a space and `second`, `minute`, `hour` or `day` in lower case, with or without an `s` (`30 seconds`, `1 minute`), or a whole number of milliseconds. That covers a workflow step's `timeout` and `retryDelay` (`data.timeout`, `data.retryDelay`, `config.timeout`, `config.retries.delay`), a Sleep's `duration`, a Wait for Event's `timeout` and a Call Workflow's `timeout` while it waits. Anything else (`5 min`, `30s`, `10 Minutes`, an expression) is refused with `<name>: the step timeout can’t be read: write a number, a space and seconds, minutes, hours or days in lower case, like 30 seconds.` (`the retry delay` for a delay; `Sleep "<name>": Duration …`, `Wait for Event "<name>": Timeout …` and `Call Workflow "<name>": Give up after …` for the others, each also refused over 365 days). A custom node's fields marked `format: "duration"` follow the same rule on Check, deploy and test start (`<name>: <field label> can’t be read: …`). A Function's step settings are read by its own runtime and are not held to it.
- **Race was removed.** A stored `race` node is refused with ``<name>: Race was removed: put the arms' work in one step and use `Promise.race` in its code.``

A save that changes how runs start says so in `triggerNotices`, a list beside the version (absent when there is nothing to say). The dashboard asks about the same things before it saves:

| `kind`                | When                                                                                                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trigger-added`       | A Trigger node is added to a workflow that has versions. `replaces` lists changed entry files the node's would replace; `deploySchedules` is `true` while deploy settings still hold schedules, which the node's replace at the next deploy.                                                                              |
| `trigger-removed`     | A node with inputs, schedules or HTTP settings is removed. HTTP goes back to the default handler; `schedules` stop at the next deploy. `stillImporting` lists changed entry files that still import `#awaitstep/trigger`, and `unscheduled` a changed `handlers/scheduled.ts` left with no schedule; deploys refuse both. |
| `entry-edited`        | An entry file stops being the node's own, or stops calling it (`callsTrigger: false`): the node's method and input checks no longer run.                                                                                                                                                                                  |
| `entry-restored`      | An entry file the node needs was deleted; the save (or a commit) writes it back.                                                                                                                                                                                                                                          |
| `schedule-entry-idle` | The last schedule went, but a changed `handlers/scheduled.ts` stays: deploys refuse it until it is deleted or a schedule comes back.                                                                                                                                                                                      |
| `http-off-bypassed`   | HTTP was turned off, but a changed `handlers/fetch.ts` that doesn't call the node still answers requests.                                                                                                                                                                                                                 |

Adding a Trigger node swaps entry files that still hold the stock text and keeps changed ones. With `replaceEntries: ["handlers/fetch.ts"]` (the paths a `trigger-added` notice's `replaces` named) it also replaces those changed files (`handlers/scheduled.ts` only while the node has schedules) that don't call the node; the old file stays in the previous version. A file that already calls the node is kept either way.

### `POST /workflows/:workflowId/versions/commit`

Snapshot the live project files into the current version, under the same rule as a save: in place while the version never went out on any account (`200`), as the next version once it has or while a deploy of it is running (`201`), and a no-op `200` when the version already holds them. A deploy with no `versionId` does this first. The graph is left as it is, so `graphHash` does not move. No body, no precondition. A workflow with no version answers `404` (`No version to commit into`).

**Permission:** `workflows:write`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |

### `PATCH /workflows/:workflowId/versions/:versionId`

Lock or unlock a version. Locked versions cannot be deployed or deleted, and a locked version
live on an account can't be replaced there.

Only a person signed in to the dashboard can unlock: `{ "locked": false }` from an access key or
an agent app answers `403` `{ "error": "Only a person can unlock a version. Unlock it in the dashboard." }`.
Keys can still lock.

**Permission:** `workflows:write`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `versionId`  | path | yes      | Version ID  |

```json
{
  "locked": true
}
```

Response: the version as written, without its IR:
`{ id, workflowId, version, locked, createdAt }`, where `locked` is `1` or `0`.
A version that is not this workflow's answers `404`.

### `POST /workflows/:workflowId/versions/:versionId/revert`

Revert to a previous version. Creates a new version with the target version's IR and sets it as the current version.

A revert is judged as a save of that IR: a version whose document is of the other kind (stored before kinds were locked) answers `400 Invalid IR` on `kind`; past the size ceilings it answers `400 Invalid IR`, and with more nodes than both the node limit and the current latest version `422 Too many nodes`, with the same `details` as [`POST /versions`](#post-workflowsworkflowidversions). Nothing is written then.

**Permission:** `workflows:write`

| Param        | In   | Required | Description             |
| ------------ | ---- | -------- | ----------------------- |
| `workflowId` | path | yes      | Workflow ID             |
| `versionId`  | path | yes      | Version ID to revert to |

### `DELETE /workflows/:workflowId/versions/:versionId`

Delete a version. You can’t delete the current version, a version live on any account (that account's newest successful deploy) or being deployed right now, a locked version, or any of the 3 newest versions (kept so a bad deploy can be rolled back). Deployments and runs keep the deleted version's number (`version` / `versionNumber`); their `versionId` becomes `null`.

**Permission:** `workflows:delete`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `versionId`  | path | yes      | Version ID  |

---

## Source

The IR is the only source of truth. A version's deployable code is generated
from it on demand — the canvas owns `worker.ts`, `nodes/**`, `awaitstep/**` and `wrangler.*`,
and nothing stores a copy you could edit in their place. What you write lives
in project files (below), which are folded into every generation, and the
whole bundle is readable here at any time. Library modules the workflow
reaches are folded in as `modules/<slug>/…` at their latest published
version (see [Library](#library)); those files carry no `hash`, since they
are not the workflow's to write.

### `GET /workflows/:workflowId/source`

Generate the provider-neutral presentation source for a version and return it
read-only; nothing is persisted. It is the portable graph, its modules and the
project files, without the provider entry or platform adapters, so it can omit
`#awaitstep/cloudflare`, the workflow helper exports and provider-derived
`requirements` that the deploy bundle has; its import diagnostics can therefore
differ from `POST /source/check`, which checks the deployable bundle. Env vars
only need to be declared, not set: a workflow whose secrets are
still missing can be viewed and edited, and the deploy is what refuses
until they resolve. A read does attempt the resolution and reports what it
could not satisfy as an `env` diagnostic — names only, never values — so
the problem is visible before the deploy finds it.

**Permission:** `workflows:read` and `library:read`

The answer carries Library code the workflow uses: the modules it imports under
`modules/<slug>/` and the custom-node code written into its step files. The
whole read needs both cells, including for a workflow with no saved version. A
workspace key reaches only its own workspace's Library items: when the
version uses a module or custom node from the project, the read is refused
with `403` naming how many project items it uses, rather than answered with
their code left out — the code cannot be removed, because a custom node's
template is generated into the workflow's own files. A project item counts
even when none of its code would ship (unpublished, or failing to build), and
the refusal comes before any Library diagnostic or generation error, since
those describe the item too.

| Param        | In    | Required | Description                           |
| ------------ | ----- | -------- | ------------------------------------- |
| `workflowId` | path  | yes      | Workflow ID                           |
| `versionId`  | query | no       | Version to read (defaults to current) |

A read never refuses because the workflow is broken: a workspace has to open
before anyone can fix what is wrong with it. An IR that fails validation, a
node this provider cannot deploy, and code that does not parse all still
return `200`, with what was found listed in `diagnostics`:

```json
{
  "diagnostics": [
    {
      "source": "ir",
      "nodeId": "call",
      "message": "Call Script node \"call\" has no worker selected"
    },
    {
      "source": "compile",
      "path": "nodes/fetch_data.ts",
      "nodeId": "k3j9x_a1b2c3",
      "message": "Unexpected token, expected \";\" (16:21)"
    }
  ]
}
```

`source` is one of:

|            |                                                                                                                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ir`       | the workflow itself — fix it on the canvas                                                                                                                                                            |
| `provider` | the node cannot deploy here                                                                                                                                                                           |
| `compile`  | the file does not parse; `path` names it, and `nodeId` the step when it is a step's generated module                                                                                                  |
| `import`   | an `#app/` or `#awaitstep/` specifier with no file behind it; `path` names the importing file                                                                                                         |
| `env`      | a variable with no value to resolve at deploy; names only, never values                                                                                                                               |
| `library`  | a library module or custom node the bundle cannot use as it is (see [Library in a deploy](#library-in-a-deploy))                                                                                      |
| `node`     | a marketplace node the organization hasn't installed; `nodeId` names it. The read answers `422` until it is installed (`POST /marketplace/install`, an organization-level key with `resources:write`) |

The array is empty for a healthy workflow and always present. Only a
failure that leaves no source to return — generation itself throwing — is
still an error response, and it carries the diagnostics collected before it.

Returns `{ versionId, entry, primary, files, requirements, manifest, library, diagnostics }`.

`library` lists the Library modules folded in under `modules/<slug>/`, each
at the published version this bundle carries:
`[{ itemId, slug, owner: "workspace" | "project", version }]`. Their
files carry no `hash`: they are read-only here and changed in the Library.
A module that is imported but not published is not listed; check reports it.

`primary` is the file to open first — a workflow bundle's portable
definition (`awaitstep/workflow.ts`) rather than the provider bootstrap at
`entry`. `requirements` lists what the workflow needs beyond pure
orchestration: a `provider` requirement (`{ "kind": "provider", "id":
"cloudflare" }`) means a provider-scoped primitive import, and a `binding`
requirement names a resource the target provider must supply. The deploy
refuses a target that cannot satisfy them.

**A workflow with no saved version** (no `versionId` query and nothing saved yet) still
answers `200`: there is no graph to generate from, so
`{ "versionId": null, "entry": null, "primary": null, "files": [...], "manifest": null, "library": [], "requirements": [], "diagnostics": [] }`
where `files` are the project files only, each with its `hash`, and no generated
file appears. `diagnostics` still judges those files (a file that does not parse, a
`package.json` the write rules would refuse, an import that leaves the project), and is empty
when they are fine. Nothing is persisted. Once a first version is saved the same call returns
the generated files too. Deploy, test sessions and local dev refuse a workflow with no version
(`400`, "No saved version. Save a version first."); there is no version to run until the first
save because the step files (`nodes/**`) are generated from it.

An empty `versionId` query (`?versionId=`) counts as none asked for.

### `GET /workflows/:workflowId/source/modules`

The Library modules the workflow's code imports, saved or not, resolved from the workflow's place
exactly as its next deploy would resolve them (see [Library in a deploy](#library-in-a-deploy)). The
Code view calls it while unsaved code imports a module the saved code does not, so the import
resolves and type-checks before the save that brings the module into the bundle. Name every slug the
code imports: one slug meaning two modules, and the bundle limits, are judged across all of them.
Nothing is stored or recorded.

**Permission:** `workflows:read` and `library:read`

| Param        | In    | Required | Description                                                      |
| ------------ | ----- | -------- | ---------------------------------------------------------------- |
| `workflowId` | path  | yes      | Workflow ID                                                      |
| `slugs`      | query | yes      | Comma-separated slugs, as written after `#modules/`; at most 100 |

```json
{
  "modules": [{ "itemId": "li_7f…", "slug": "solo", "owner": "workspace", "version": "1.2.0" }],
  "files": [
    { "path": "modules/solo/index.ts", "source": "export const a = 1\n", "role": "module" }
  ],
  "diagnostics": []
}
```

- `modules` is every module the slugs reach, those modules' own imports included, each at its latest
  published version; `files` are their files under `modules/<slug>/`, without `package.json`, as the
  bundle carries them.
- A slug that would not resolve or ship is still `200`, with the deploy's own message in
  `diagnostics` (`source: "library"`): no module of that name in this workspace or the project, a
  module never published (none of its code is sent), one slug meaning two modules (neither is sent),
  an import library code may not make, or more library code than one bundle may reach (nothing is
  sent). The modules that do resolve are still returned.
- Unlike a deploy it judges only the modules: not the workflow's own files under `modules/`, nor its
  custom nodes.
- A workspace-level key reaches its workspace's own modules only, as on every Library route: a
  project module's slug answers "Can’t resolve" for it, and none of its code is sent.
- No slugs, more than 100, or one that cannot name a module (uppercase, a leading or trailing `-`, a
  `/`, over 64 characters) returns `400`.

### `POST /workflows/:workflowId/source/check`

Everything `GET /source` finds, without the source. Built for the question
an agent asks after every edit — _did that work?_ — where fetching the whole
bundle to read a verdict is the wrong trade.

**Permission:** `workflows:read`

The findings can name the Library items the workflow uses, project items included, with their
versions, imports, packages and bindings. They also say whether a module that a candidate file
imports exists. A key needs no `library:read` for this. The answer doesn't include an item's files,
but a finding can quote text from its code that reads like an import.

| Param        | In    | Required | Description                                       |
| ------------ | ----- | -------- | ------------------------------------------------- |
| `workflowId` | path  | yes      | Workflow ID                                       |
| `versionId`  | query | no       | Version to check (defaults to current)            |
| `files`      | body  | no       | Candidate files, `[{ path, source }]` (see below) |

A workflow with no saved version has nothing generated to judge, and a deploy would refuse it, so
with no `files` it answers `200` with `ok: false`: `versionId` is `null`, `checked` is
`["compile", "import"]` (the checks that need no version), and `diagnostics` starts with
`{ "source": "ir", "message": "No saved version. Save a version first." }` followed by any
findings about the project's own files, the same ones `GET /source` returns. With candidate
`files` it answers `400` ("Save a version before checking candidate files"). An empty
`versionId` query counts as none asked for.

The body is optional — no body at all checks what is stored:

```bash
curl -X POST "$API/workflows/$WF/source/check" -H "Authorization: Bearer $KEY"
```

```json
{
  "ok": false,
  "versionId": "v_2b…",
  "checked": ["ir", "library", "provider", "env", "compile", "import"],
  "diagnostics": [
    {
      "source": "import",
      "path": "lib/orders.ts",
      "message": "Can’t resolve \"#app/lib/retry\": no project file matches it"
    }
  ]
}
```

`checked` lists what actually ran, in order. It never contains a type
check — there isn't one yet, and an agent should not have to guess that.
`diagnostics` uses the same shape and the same `source` values as
`GET /source` (table above). `requirements` includes the provider's own
requirements as well as the shared ones, so it can name bindings declared in
the provider profile or accessors that the `GET /source` presentation bundle
does not list; it tells an agent the workflow needs Cloudflare before trying a
deploy.

**A broken workflow is an answer, not an error.** A cycle, a file that will
not parse, a missing secret: all `200` with `ok: false`. Non-2xx is reserved
for "the check could not run" — unknown workflow or version (`404`), no
version at all (`400`), or candidates that were refused (below).

#### Candidate files

`files` overlays files the check should judge **instead of** what is stored.
Nothing is written, and nothing is kept:

```json
{
  "files": [
    { "path": "lib/retry.ts", "source": "export const retry = 3" },
    { "path": "lib/old.ts", "source": null }
  ]
}
```

`source: null` asks what deleting a file would break — the edit most likely
to orphan an import. The set is judged as a unit, so two files that are only
valid together pass together.

Candidates are judged by the rules the matching write path applies, so a
check cannot bless what a save would refuse:

| Version           | Candidates merge into | Judged by                                                       |
| ----------------- | --------------------- | --------------------------------------------------------------- |
| the current one   | the project-file set  | `validateProjectFiles` plus the per-file write rules            |
| any older version | — refused with `400`  | nothing to overlay: older versions deploy their frozen snapshot |

A refused candidate returns `422` with the reason (and `details` when the
rule reports more than one) — or `400` for an older version, which no write
could reach either. A **locked** version is not refused: a lock pins what is
deployed, while project files belong to the workflow rather than to a
version, so `PUT`/`DELETE /files` never consult it and neither does this. A problem the project **already** has
in storage is not a refusal: it comes back as a diagnostic in the `200`, so a
file that predates a rule cannot block every check that follows.

The caps are the storage caps — at most 100 files, 512 KB each, the project
total — under the same 1 MB request-body limit as every other route.

---

## Project files

For the conventions in prose — the `#app/` import model, handler modules, the
ETag rules and a worked end-to-end pass — see the
[Project files guide](https://docs.awaitstep.dev/api/project-files). This
section is the per-endpoint reference.

A workflow is a small project: beside the code the canvas generates
(`worker.ts`, `nodes/**`, `awaitstep/**`, `wrangler.*`) and the library modules a deploy bundles (`modules/**`), a workflow owns any files you create — code in
any folder (`config/env.ts`, `services/stripe/client.ts`), data and docs
(`data/countries.json`, `README.md`), and the standard root config files
(`package.json`, `tsconfig.json`). Folders exist implicitly through file
paths. Nothing touches a disk until deploy, when every file is written beside
the generated code.

**Step code is not a project file.** The Code view shows every step node's
module as `steps/<node id>.ts`, editable, but that is a view of the node's
`data.code` in the IR: it is never stored in the file table, never listed by
`GET /project` or `GET /source`, and never written with `PUT /files`. Editing
it saves a version (`POST /versions`), exactly as the canvas does. The
`steps/` folder is therefore reserved: a write there, by any spelling of the
folder and at any depth, is refused with `422` (`is step code; edit the step
under steps/ or on the canvas`). A version stored before the folder was
reserved keeps whatever it holds there (read and deployed as before; writes
to it still refuse).

**Adding a step from Code.** A step is created by the Steps list, never by
writing a file: a row's menu places a new step after it (one entry per
outgoing connection when it branches — "into try", "before Send mail"), and
the header's `+` appends after the last step (or makes the first step when
the version has none). The create is one `POST /versions` carrying the loaded
document with the new `step` node, its edges and its module code, on the
`baseGraphHash` the workspace loaded — the same save a canvas edit makes, so
a graph that moved meanwhile is the usual `409` and nothing is written. The
display name becomes the function name by the rules in [A step is a
module](#a-step-is-a-module) (`Charge card` → `charge_card`, a repeat →
`charge_card_2`, a reserved word → `fetch_node`), and the node id is the
12-character lowercase id the canvas uses, so the path is `steps/<id>.ts`.

**An agent adds a step the same way, by posting a version.** There is no
step endpoint. Read the current document and its `graphHash` (`GET
/workflows/:workflowId/full`), add the new `step` node and its edges to the
graph, and post it as above:

```json
POST /workflows/:workflowId/versions
{
  "baseGraphHash": "<graphHash from /full>",
  "ir": { "…": "the loaded document with the node and edges added" }
}
```

The placement rules are the canvas's: into `X → Y`, the edges become
`X → new` (keeping the old edge's label, if any) and `new → Y`; after a node
with no outgoing edge, `X → new`; no nodes yet is the exceptional empty
document, where the new node is `entryNodeId` (a saved version needs at least
one node, so a real graph always takes one of the first two). The node's
`data.code` is the module whose default export is named after the step; a
body is wrapped, but a module whose function is named differently is refused
with `400` and nothing is written. A `409` means the graph moved: re-read
`/full` and apply the change to the newer document. Strip `runtime.files` from
the document you post (the web client's `withoutFileSnapshot` does): a stale
snapshot can re-seed deleted project files on a save the server treats as an
import.

**Imports.** Use plain relative paths, or the `#app/` alias for the project
root from anywhere: `import { region } from '#app/config/env'` reaches
`config/env.ts` from the entry, a generated step module, or another project
file. Omit the extension for `.ts`/`.js` files; name data and
explicit-extension files in full (`#app/data/countries.json`,
`#app/legacy.mjs`, `#app/legacy.mts`). The deployed `package.json` carries
the matching `imports` map (one pattern per extension), so wrangler
(esbuild) and `wrangler dev` resolve it natively, and `#app/` is a valid Node
subpath-import prefix, so the same code runs under Node tooling too.

**Handler modules.** The entry handlers are plain ES modules under
`handlers/`, each with a default export, and the filename is the only fact
the deploy reads from them:

| File                        | Export (types from `#awaitstep/runtime`)                                                       | Declares                                                                                                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handlers/fetch.ts`         | `({ request, env, execution }: FetchContext<Env>) => Promise<Response>`                        | the HTTP entry. With a Trigger node, saving writes one that calls the node (`httpTrigger`); without one, the first save seeds the default                                       |
| `handlers/queue/<queue>.ts` | `({ batch, env, execution }: QueueContext<Env>) => Promise<void>`                              | a consumer of `<queue>` (lowercase letters, digits, `-`)                                                                                                                        |
| `handlers/scheduled.ts`     | `({ cron, scheduledTime, params, env, execution }: ScheduledContext<Env>) => Promise<unknown>` | the handler for every schedule on the Trigger node. While the node has schedules, saving writes one that returns `runTrigger`. What it returns shows in a test session's Output |

The contract is AwaitStep's, so a handler deploys unchanged to any provider: every context carries `execution`, whose `waitUntil(promise)` keeps work alive after the handler returns; a queue batch is `{ queue, messages: [{ id, body }] }` and a handler that throws has the batch retried; a schedule is `{ cron, scheduledTime }`. Converting an annotated `handlers.ts` keeps the names its bodies were written against: an `@fetch` declared as `(req, env, context)` gets `const req = request; const context = execution;`, a body using `ctx` gets `const ctx = execution;`, a scheduled body using `controller` gets `const controller = { cron, scheduledTime };` — each only when used. The generated `worker.ts` imports whichever modules exist and adapts what the Cloudflare runtime hands it into these contexts. A handler imports what the graph exports from the generated graph module — `runGraph` from `#awaitstep/function` in a function; `AWAITSTEP_RETENTION`, `startWorkflow` and `workflowStatus` from `#awaitstep/workflow` in a workflow — which imports nothing of the project, so no import cycle forms. `worker.ts` exports nothing but its handlers; a file still importing `#app/worker` no longer resolves and must import from the graph module. Nothing is parsed out of
code: the queue binding, cron expressions and per-queue settings
(`deploymentConfig.queueConsumers`) stay declared. Cron expressions are the
version's `trigger.schedules` (the Trigger node): every deploy writes them over
`deploymentConfig.cronTriggers`, and a version with no trigger deploys none. Each entry is
a cron expression, read in UTC, or `{ "cron", "timezone", "params" }`: an IANA
timezone the expression is read in (default UTC) and the JSON each run it
starts is given (at most 100 KB). `params` must pass the trigger's inputs. An
entry with `"paramsFrom": "handler"` carries no `params`: `handlers/scheduled.ts`
gives each run its inputs, checked by `runTrigger`. Check reports, and a
deploy and a test start refuse with `422`, such an entry while that file is
missing, or still the one saving wrote while the trigger has a required input. Expressions are Cloudflare's five fields:
weekdays are `1` (Sunday) to `7` or names (`MON-FRI`), with `L`, `W` and `#`
as Cron Triggers read them. On the two days a year a timezone's clock changes
a schedule still fires once: a time the clock jumps over fires at the jump,
and a time that comes round twice fires the first time. A schedule in UTC is
its own Cron Trigger; one in another timezone deploys the UTC triggers its
times can fall on (`0 9 * * *` in America/New_York is `0 13,14 * * *`), and
the Worker checks its own clock when they fire. The schedules outside UTC add
at most one trigger between them: when theirs would add more, they share one
made of all their times. The triggers follow the zone's rules at deploy; a
later rule change needs a redeploy (the Worker logs an error until then). Without a
`handlers/scheduled.ts` a schedule starts the workflow with its `params` as
the payload, or calls the function with them as the JSON body; with one, the
module is handed `{ cron, scheduledTime, params }` of the schedule that is
due. A `handlers/scheduled.ts` without a schedule fails the deploy, as does
an entry that cannot be read, names an unknown timezone or is listed twice. Helpers may live under `handlers/` too,
and `handlers/shared.ts` is special: the generated entry re-exports it, so
anything the runtime must find on the Worker (a Durable Object class, say)
belongs there. Writes are refused (`422`) for a path that merely looks like
an entry (`handlers/Fetch.ts`, a queue file whose name is not a valid queue
name), since it would silently never run, and for a second file naming an
entry another file already provides. Those are write-time rules only:
versions stored before the convention keep validating and deploying.
`GET /workflows/:id/full` reports
`handlers.modules` and `handlers.consumedQueues`. The Code view and the
canvas's bindings panel create consumer modules; the annotation file below
and the folder never coexist (`422` on either write).

**handlers.ts (legacy).** The entry handlers — `@fetch`, `@queue` and `@scheduled`
functions in the annotation syntax the trigger-code setting uses — as a
project file. When it exists it _is_ the trigger code: deploys, queue/cron
detection, the generated `worker.ts` and the canvas all read it, and the
legacy `triggerCode` setting is ignored (the `full` workflow response
returns the file's contents as `triggerCode` so existing clients keep
working). It is compiled into the entry and never shipped as a module, so
it may not `import` other files; put shared code in a module and reach it
from a generated step instead. The Code view offers it (seeded from
the setting) until it is saved for the first time; the canvas never writes
trigger code itself, it only mirrors this file.

**package.json.** Write it like any Node package. The deploy honours `name`,
`version`, `description`, `license`, `engines`, your own `#`-prefixed
`imports` entries and `dependencies` (registry ranges only — the same rule
the dependencies setting follows; when a project manifest exists it replaces
that setting entirely). It always forces `private`, `"type": "module"`, the
`#app/` map, and merges dependencies required by installed nodes; `scripts`,
`workspaces`, `overrides` and similar are dropped, and installs run with
`--ignore-scripts`. A root `tsconfig.json`/`jsconfig.json` is kept for the
editor's type program and is never written to the deploy directory: the
Code view honours its strictness switches (`strict`, `noImplicitAny`,
`strictNullChecks`, `noUnusedLocals`, `noUnusedParameters`,
`noImplicitReturns`, `checkJs` and the like), while `paths`, `lib`,
`types`, `module` and resolution settings are fixed by the workspace.

**Versions.** The project-file table is the source of truth: writes land
immediately, every `POST /versions` snapshots the current set into the
version's IR (`runtime.files`), an IR that arrives with files before the
table has any (an import) seeds it, inline `runtime.triggerCode` /
`runtime.dependencies` seed `handlers.ts` / `package.json` on a workflow's
first version and are dropped from the stored IR once those files exist;
after that a save honours them, and a `runtime.files` snapshot, only while
the latest stored version itself carries that field — one it does not carry
(loaded before the file was deleted, or never had) is ignored, so it neither
re-seeds the file nor rides into the version — and a revert replaces
the table with the reverted version's snapshot. `GET /source` marks each
project-owned file with its `hash`, the ETag a conditional write needs. A
deploy of the current version uses the live set, and older versions deploy
exactly what they snapshotted.

**Limits.** 100 files, 512 KB per file, 2 MB in total — but every API
request body is capped at **1 MB** (see [Rate limits](#rate-limits)), and a
larger one is rejected with `413` before any of these apply. So the 2 MB
project total is reached across several requests, never in one, and a single
file near 512 KB has to be sent on its own. Paths use
`[A-Za-z0-9._-]` segments (no dotfiles, no `..`), may not be generated paths
(`worker.*`, `nodes/**`, `awaitstep/**`, `modules/**`, `wrangler.*`, in any case; `modules/**` answers "is reserved for library modules"), the step-code
folder (`steps/**`, in any case), lockfiles or
`node_modules`, may hold `package.json`/`tsconfig.json`/`jsconfig.json` only
at the root, must not collide with another file after compile or on a
case-insensitive disk (`a.ts` vs `a.js`, `Env.ts` vs `env.ts`), and end in a
code (`ts js mts cts mjs cjs`) or asset (`json md txt toml yaml yml css html
sql`) extension. Code is transpiled and bundled; assets are written as-is.

### `GET /workflows/:workflowId/project`

The file tree with content hashes plus the conventions above — poll this to
know whether anything changed before reading or writing.

**Permission:** `workflows:read`

Returns `{ importPrefix: "#app/", generated: ["worker.*", "nodes/**", "awaitstep/**", "modules/**", "wrangler.*"], rootConfigFiles, extensions, library: { importPrefix: "#modules/", bundleDir: "modules/" }, limits: { maxFiles, maxFileBytes, maxTotalBytes }, files: [{ path, hash, size, updatedAt }], version: { id, graphHash } | null }`. `version` is the latest version's identity (see `GET /workflows/:id/full`), so one poll also notices a save made elsewhere; it is `null` while the workflow has no version.

### `GET /workflows/:workflowId/files/:path`

**Permission:** `workflows:read`

| Param  | In   | Required | Description                            |
| ------ | ---- | -------- | -------------------------------------- |
| `path` | path | yes      | Project-relative, e.g. `config/env.ts` |

Returns `{ path, hash, size, updatedAt, source }` with an `ETag` header equal to
`"<hash>"`.

### `PUT /workflows/:workflowId/files/:path`

Create or replace a file (folders are created implicitly). Send
`If-Match: "<hash>"` from a previous read to make the write conditional (`*`
means "must already exist"), or `If-None-Match: *` to create only (the write
fails if the path is taken); on a failed precondition the response is `409`
with `{ error, currentHash }` and nothing is written. Sending both headers is
a `400`. A `package.json` is checked against the contract above before it is
stored.

**Permission:** `workflows:write`

| Param    | In   | Required | Description              |
| -------- | ---- | -------- | ------------------------ |
| `path`   | path | yes      | Project-relative path    |
| `source` | body | yes      | File contents (≤ 512 KB) |

Returns `201` (created) or `200` (replaced) with `{ path, hash, size, updatedAt }`
and the new `ETag`; `422` (with `details` for a manifest) for invalid paths
(generated paths, the reserved `steps/` folder, handler look-alikes),
compile collisions, invalid `package.json` or exceeded limits.

### `GET /workflows/:workflowId/project/convert-handlers`

A dry run of the conversion below: `{ source, paths, declarations }` where
`source` is `"file"` (a stored `handlers.ts`), `"setting"` (the legacy
trigger-code setting) or `"version"` (trigger code carried inline in the
current version's IR), and `declarations` is what the annotations declared
that modules cannot carry (for Cloudflare: `crons`, `queueConfigs`,
`queueNames`). `404` when there is nothing to convert.

**Permission:** `workflows:read`

### `POST /workflows/:workflowId/project/convert-handlers`

Splits the annotated `handlers.ts` — or, when the project has no such
file, the legacy `triggerCode` setting or the current version's inline
`runtime.triggerCode` — into handler modules, in one request and one write:
the folded deployment settings, the modules and the removal of the file land
together, and only while the file still holds the hash read (optional
`If-Match` against it). Module-level code the handlers shared becomes
`handlers/shared.ts`. The legacy setting is left as it is: versions saved
before the conversion still deploy from it, while the current version uses
the modules. Deleting every handler module later puts that setting back in use. The `@crons` / `@config` facts the annotations carried are
folded by the provider into the workflow's deployment settings on each
account — those stored, and, for an account the workflow is live on with
none stored, what it deploys with now (for Cloudflare: `cronTriggers`,
`queueConsumers`; overrides keyed by a handler's old JS name are renamed to
its queue; declared settings win). Should `handlers.ts` change meanwhile,
nothing is written and the response is `409` — the project never holds both
models. Returns `{ source, files, declarations, deploymentConfigUpdated }`;
`deploymentConfigUpdated` is false when there was nothing to fold into (no
settings stored and the workflow live nowhere), in which case declare the
facts before deploying. `409` when the hash does
not match, or when the project already uses handler modules; `422` when the annotations do not parse or
the resulting set breaks a project rule.

**Permission:** `workflows:write`

### `DELETE /workflows/:workflowId/files/:path`

Optional `If-Match` as above. Returns `204`; `404` when the file does not
exist; `409` when the precondition fails; `422` for a path no stored file
could have (an unsafe segment, `node_modules`, an extension project files
never take). A file stored before its folder was reserved (`steps/`,
`awaitstep/`, `modules/`) can still be deleted: that is what a deploy that
refuses it asks for.
Deleting `handlers.ts` or `package.json` also clears the legacy setting it
stood in for (`triggerCode` / `dependencies`), so the file does not
reappear as a seed and the next deploy uses the default handlers / no
project dependencies.

**Permission:** `workflows:delete`

---

## Library

Reusable code for a project: **modules** (`package.json` + `index.ts`, imported as `#modules/<slug>`) and **custom nodes** (registry-shaped: `<version>/node.json` and `<version>/template.ts` per version, `icon.svg` at the root). An item belongs to a workspace, or to the project itself (no `workspaceId`). A workspace uses its own items and the project's; it never sees another workspace's.

- **Save** writes the item's working copy, which no consumer ever sees. **Publish** snapshots it as an immutable version. Every consumer's next deploy uses the latest published version; there are no pins. At most 3 versions are kept: publishing a 4th removes the oldest.
- **Who may do what** follows your role where the item lives. For a workspace's item that is your workspace role; for the project's own, project admins act as Admins and members as Editors. Viewers read. Editors and Admins save, publish, restore, rename and delete.
- **Project items.** Anyone who can open the project, through any of its workspaces, reads the project's items and can import them, but only project members change them (`403 From the project’s library. Only project members change it`). Another workspace's item is `404`.
- **Keys.** Project and workspace keys use the `library` cell. Publish and restore need `library:write`; check needs `library:read`. A workspace key reaches only the items its own workspaces own; the project's items reach it in the summary. Organization keys are refused.
- **Resolving `#modules/<slug>`.** A workspace's import resolves to its own module first, then to the project's. A project item's import resolves only to the project's modules.

### `GET /library/summary`

The Library page in one request. Address it like a workflow list: the project (`?projectId=` or slugs), plus `?workspaceId=` / `?workspace=` for a workspace's view.

**Permission:** `library:read`

Returns:

```json
{
  "own": [Row],
  "fromProject": [Row],
  "marketplace": [{ "nodeId", "name", "version", "icon" }],
  "counts": { "module", "node", "marketplace" },
  "viewerCan": { "create": { "allowed", "reason?" }, "toProject": { "allowed", "reason?" } }
}
```

- `viewerCan.toProject` says whether the caller may copy or move the workspace's items to the project's library. It needs a project member, never a workspace key, and is refused in the project view.

- `Row` is `{ id, kind, slug, name, description, owner: { kind, id, name }, latestVersion, publishedAt, usedBy, updatedAt, iconHash }`.
- `iconHash` is the content hash of a node's `icon.svg` (working copy), or `null` without one; `GET /library/items/:id/icon?v=<iconHash>` serves it.
- A marketplace row's `icon` is the logo URL from the node's definition, or `null`.
- `latestVersion` is `null` for a draft that was never published.
- In a workspace view, `own` is the workspace's items and `fromProject` is the project's. In the project view, `own` is the project's items and `fromProject` is empty.
- `marketplace` lists the organization's installed nodes and appears in the project view only.
- `counts.module` and `counts.node` count the place's own items (`own`), as the page's kind pills do.

### `GET /library/tree`

The Library IDE's explorer in one request: every item the addressed place owns, each with its files. Address it like the summary. With a workspace named, it lists that workspace's items; with none, the project's own.

**Permission:** `library:read`

Returns:

```json
{
  "owner": { "kind", "id" },
  "viewerCan": { "edit": { "allowed", "reason?" }, "create": { "allowed", "reason?" } },
  "items": [
    { "id", "kind", "slug", "name", "latestVersion", "savedAt", "files": [{ "path", "hash", "readOnly" }] }
  ],
  "projectModules": [{ "id", "slug", "latestVersion" }]
}
```

- `savedAt` is when the item was last saved: its own change or its newest file write.
- `files` is the working copy, plus each published version folder of a custom node (`readOnly: true`).
- Sources are not included. Read a file with `GET /library/items/:id/files/:path`.
- `projectModules` lists the project's own modules, for a workspace's tree only (empty in the project's). They are what a `#modules/<slug>` resolves to when the workspace owns no module of that slug.

### `POST /library/items`

Creates and scaffolds an item in the workspace the request names, or in the project when it names none.

**Permission:** `library:write`

Body: `{ kind: "module" | "node", name, slug?, description? }`. `slug` defaults to the name, slugified.

| Kind     | Scaffold                                        |
| -------- | ----------------------------------------------- |
| `module` | `package.json` (version `1.0.0`) and `index.ts` |
| `node`   | `1.0.0/node.json` and `1.0.0/template.ts`       |

Returns `201` with the item. Creating in the project needs a project role: someone who reaches the project only through a workspace gets `403`. A slug already used for that kind by the same owner is `409`. One workspace, or the project itself, holds at most 200 items; past that the answer is `422`.

### `GET /library/items/:id`

**Permission:** `library:read`

Returns `{ id, kind, slug, name, description, owner, latestVersion, importPath, nodeType, viewerCan: { edit }, createdAt, updatedAt }`.

- `importPath` is `#modules/<slug>` for a module, and `null` for a node.
- `nodeType` is `custom:<id>` for a node, the IR type the canvas stores, and `null` for a module.

### `PATCH /library/items/:id`

Body: any of `{ name, description, slug }`. A workspace's item and the project's own may share a slug: the workspace's wins inside that workspace.

**Permission:** `library:write`

Each refusal is `409`:

- A slug the same owner already uses for that kind.
- Changing a module's slug while anything uses it, naming the consumers in `{ error, consumers }`. A node's slug is free to change, since workflows place it by id.

### `POST /library/items/:id/duplicate`

Copies the item into a new one beside it, with the same owner and kind, or into the project's library. The copy starts unpublished at `1.0.0`.

**Permission:** `library:write`

Body: `{ name, slug?, to? }`. `slug` defaults to the name, slugified. With `to: "project"` the copy goes to the project's library: the caller must also be a project member, and a workspace key is refused (`403`). On an item the project already owns, `to` changes nothing.

| Kind     | What is copied                                                                                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `module` | The working copy. `package.json` takes the new slug as its `name` and version `1.0.0`.                                                                                                                       |
| `node`   | The newest code: the open draft folder, otherwise the latest published version. It goes into `1.0.0/`, with `node.json` taking the new slug as `id`, the new name and version `1.0.0`. The icon comes along. |

Returns `201` with the new item. A slug already used for that kind by the same owner is `409`. A full library is `422`.

### `POST /library/items/:id/move`

Moves a workspace's item to the project's library. It stays the same item, with the same id, versions and history. Workflows that place it and code that imports it keep working, and every workspace in the project can use it.

**Permission:** `library:write`. The caller must be an Editor of the item's workspace and a project member. A workspace key is refused (`403`).

Body: `{ "to": "project" }`.

Returns `200` with the item, now owned by the project.

| Status | When                                                                                                                         |
| ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `409`  | The project already owns it, or the project's library has an item of that kind and slug.                                     |
| `409`  | It imports modules only its workspace has: `{ error, slugs }`. A project item can't reach them, so move those modules first. |
| `422`  | The project's library is full.                                                                                               |

### `DELETE /library/items/:id`

**Permission:** `library:delete`

Returns `204`. While anything uses the item, returns `409 { error: "Can’t delete: used by …", consumers }`.

`consumers` is `{ visible: [...], hiddenCount }`. Consumers in places you cannot open are counted in `hiddenCount`, never named.

### `GET /library/items/:id/project`

The item's tree and its conventions.

**Permission:** `library:read`

Returns `{ kind, importPrefix: "#modules/", extensions, limits: { maxFiles, maxFileBytes, maxTotalBytes, maxIconBytes, maxVersions }, files: [{ path, hash, size, updatedAt, readOnly }] }`. For a custom node, every published version folder is listed too, with `readOnly: true`.

### `GET /library/items/:id/files/:path`

**Permission:** `library:read`

Returns `{ path, hash, size, updatedAt, source, readOnly }`. A working-copy file also comes with an `ETag`. A node's published file is read from its version.

### `PUT /library/items/:id/files/:path`

Creates or replaces a working-copy file. `If-Match` and `If-None-Match` work as for [project files](#project-files). Answers `201` with `{ path, hash, size, updatedAt }` and an `ETag` when it creates the file, `200` when it replaces one.

**Permission:** `library:write`

Body: `{ source }`.

Path rules:

- **Module:** code and data files, with `package.json` at the root only. The manifest is checked on write.
- **Node:** `icon.svg` at the root: an SVG document of at most 32 KB with no scripts, event handlers, `javascript:` links or embedded content. Everything else lives inside a version folder (`1.0.1/…`). A version folder can't hold `ctx.ts` or `ctx.d.ts`: the template's types (`import type { Ctx, Output } from './ctx'`) is drawn from `node.json` by the editor and never stored.

Errors:

- `409` for a write into a published version folder (it is read-only).
- `422` for a path or manifest error, or for a second unpublished folder.

### `DELETE /library/items/:id/files/:path`

**Permission:** `library:delete`

Returns `204`. Optional `If-Match`. A file inside a published folder is `409`.

### `POST /library/items/:id/check`

What a publish would do, without writing anything.

**Permission:** `library:read`

Returns `{ version, bumpedFrom, problems: [{ path, message }] }`. `problems` covers:

- path rules;
- the manifest (`package.json`, or for a node `node.json` against the node schema, with its `version` equal to its folder);
- the version rule;
- size caps;
- `#modules/` imports that resolve to no module, or to one never published;
- imports library code may not make: `#app/…` anywhere, a module import that climbs out of its own folder, and, in a node's template, any relative value import (type-only imports such as the editor's `import type { Ctx, Output } from './ctx'` are erased), or more than one import on a line.

### `POST /library/items/:id/versions`

Publish.

**Permission:** `library:write`

What gets published:

- **Module:** the version in `package.json`. If it equals the latest published version, the next patch is published instead and written back to `package.json` (`bumpedFrom` says so).
- **Node:** its one unpublished version folder. That folder leaves the working copy and becomes read-only.

Returns `201 { version, seq, publishedAt, bumpedFrom, pruned }`.

Errors:

- `400` for a version below the latest, or a node folder at or below it. A module at the latest publishes the next patch instead.
- `422 { error, details }` when `check` reports problems.
- `409` when a concurrent publish got there first, including one that changed the latest this publish was judged against.

### `GET /library/items/:id/versions`

**Permission:** `library:read`

Returns `{ versions: [{ version, seq, publishedAt, publishedBy: { id, name } | null }] }`, newest first, at most 3.

### `GET /library/items/:id/versions/:version`

**Permission:** `library:read`

Returns the version with `files: [{ path, source, hash, size }]` and `imports`, the module slugs it uses. Returns `404` once the version has been pruned.

### `POST /library/items/:id/versions/:version/restore`

Copies a version's code into the working copy as the next patch after the latest. "New version" in the dashboard is a restore of the latest.

**Permission:** `library:write`

- **Module:** the whole working copy is replaced, and `package.json` carries the new version.
- **Node:** a new unpublished folder is created. Any open one is replaced, and `node.json` carries the new version.

Returns `{ restoredFrom, version }`. `409` when another version was published while the restore ran: nothing changed, so send it again.

### `GET /library/items/:id/icon`

A node's `icon.svg` (its working copy) as an image, for `<img>`. `404` for a module, a node without an icon, or an item the caller cannot open.

**Permission:** `library:read`

Responds `image/svg+xml` with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, `X-Content-Type-Options: nosniff`, an `ETag` (`If-None-Match` answers `304`) and `Cache-Control: private, max-age=86400`. Add `?v=<iconHash>` from the summary so an edited icon is fetched again.

### `GET /library/items/:id/usages`

**Permission:** `library:read`

Returns:

```json
{
  "uses": [{ "id", "kind", "slug", "name", "owner" }],
  "usedBy": {
    "visible": [
      { "kind": "workflow", "id", "name", "workspace", "runs" },
      { "kind": "item", "id", "itemKind", "name", "slug", "owner" }
    ],
    "hiddenCount"
  }
}
```

- `uses` lists the modules the item imports. They are always ones you can open, so none is hidden.
- `runs` is the item's version in the workflow's newest live deployment, or `null`.
- Uses come from the saved working copy and every kept version, so a saved but unpublished import already guards a delete. Which module a slug means is decided when you read it, the way a deploy resolves it: a module created or shadowed after its consumer was saved is judged correctly. A module's own slug never counts as an import. A workspace's saved import of a project module keeps it from being deleted; project members are Editors in every workspace, so they always see that consumer by name and can remove the import.

---

### Library in a deploy

Every prepare of a workflow (deploy, `GET …/source`, `POST …/source/check`, test sessions, local dev) folds in what it uses from the Library. Nothing is stored; the next prepare reads the Library again.

- **What is bundled.** The latest published version of every module the workflow imports (from step code, handlers or project files), every custom node it places (`custom:<itemId>`), and every module those import in turn. A module's files land at `modules/<slug>/…`, except its `package.json`, whose `dependencies` join the deploy's.
- **Resolution.** Each importer resolves `#modules/<slug>` from where it sits: the workflow and its workspace's items from their workspace, then the project; a project item from the project only. Another workspace's items are never reached.
- **Custom nodes.** Generated from the latest version's `template.ts`, with `node.json` as the definition. The editor's `import type … from './ctx'` is dropped.
- **Deploy manifest.** `#modules/<slug>` maps to `./modules/<slug>/index.js`, and subpaths follow the `#app/` extension rules. A `#modules/` key in the workflow's own `package.json` is ignored.
- **Recorded.** A deployment records the version of each item it bundled, which is what an item's Used by shows as "runs".
- **Used by.** Saving a workflow version records the modules it imports and the custom nodes it places, so Used by and the delete guard see a draft. A custom node out of the workflow's reach is not recorded.

Check reports these as `library` diagnostics, and deploy refuses with `400` and the first message:

- an unpublished module or node (`Module "x" has no published version yet; publish it to use it`);
- a slug no module answers (`Can’t resolve "#modules/x": no module of that name in this workspace or the project`);
- a custom node out of reach, named by id only (`Unknown custom node "<id>": it is not in this workspace or the project`);
- one slug meaning two modules in one bundle (`"#modules/fmt" means the project’s module for Notify, but this workspace’s module for this workflow; rename one of them`);
- imports library code may not make (see check above);
- the workflow's own files under `modules/` once it bundles a library module (`modules/ is reserved for library modules; move "modules/x.ts" elsewhere`);
- more than 100 library items reached, or library code over 400 files or 4,000,000 bytes in total;
- the merged dependency set failing the install rules once library code adds to it (`Dependencies with library code: Maximum 15 dependencies`).

A file whose comments or dynamic imports are too tangled to judge in bounded time is refused with `Imports too complex to check; simplify the comments or dynamic imports`, for workflow files and library code alike.

Library sources asking for one package at different ranges, or disagreeing with the workflow's own `package.json`, fail too: `Dependency conflict: zod: aa 1.0.0 wants ^3.23.0, bb 1.0.0 wants ^4.1.0`. Rolling back to an older workflow version still bundles the latest published library code.

## Deployments

### `GET /deployments`

List the deployments of every workflow in the project you can open, newest first
(a workspace-scoped call lists that workspace's). Each row has the fields of
`GET /workflows/:workflowId/deployments` below.

**Permission:** `runs:read`

### `GET /workflows/:workflowId/deployments`

List deployments for a specific workflow, newest first. Each has `id`,
`workflowId`, `versionId`, `connectionId`, `serviceName`, `status`, `error`,
`createdAt`, and `createdByName` (who deployed it; `null` on deployments made
before authors were kept, or once that person left), plus `version` and
`versionLocked` (`1` when locked): the deployed version's number (kept after
that version is deleted) and its lock (`null` then). Deployed with an access key,
the person named is the key's creator.
`status` is `success`, `failed` or `taken_down` (with `takenDownAt`); what is
live on an account is its newest `success` row.
A deploy is listed from the moment it starts: `deploying` while it prepares,
`cancelling` once a cancel was asked for, `uploading` once its build is going to
the provider, and `cancelled` when it was stopped before the upload
(`cancelledByName` names who asked). `startedAt` is when it began
(`null` on deployments from before it was kept); `createdAt` is when it settled
(while it runs, when it started). Running and cancelled deploys are never live.
A deploy still listed as running 15 minutes after it started was left by a
server that stopped: it is listed as `failed`, with the error
`Interrupted — the server stopped during this deploy.`
`connectionName` names its account (`null` once the account is deleted).

**Permission:** `runs:read`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |

### `GET /workflows/:workflowId/deploy-connections`

The accounts Deploy offers the workflow — its project's — and the one already
chosen: its workspace's own account, else the project default.

**Permission:** `workflows:read`

```json
{
  "connections": [
    {
      "id": "con_1",
      "provider": "cloudflare",
      "name": "Acme production",
      "accountSuffix": "7f2a",
      "scope": "shared",
      "tokenStatus": "active",
      "tokenExpiresAt": null,
      "authKind": "api-token",
      "canDeploy": true
    }
  ],
  "defaultId": "con_1",
  "deployedWith": [
    {
      "id": "con_1",
      "name": "Acme production",
      "deploymentId": "dep_9",
      "callable": true,
      "versionId": "ver_5",
      "version": 5,
      "versionLocked": false,
      "deployedAt": "2026-11-06T10:00:00.000Z",
      "deployedByName": "Ama Mensah"
    }
  ]
}
```

`authKind` says whether the account authenticates with an API token or an OAuth
grant (which renews itself, so its short `tokenExpiresAt` is no warning);
`canDeploy` is `false` for an OAuth grant missing every Workers deploy scope.

`deployedWith` is what is live on each account the workflow was deployed with,
newest first: that account's newest successful deployment, its worker URL, its version
(`version` outlives a deleted version, when `versionId` is `null`) and who sent
it. A trigger may only name one of these accounts, whether or not the project
still has it; a taken-down account drops out.

### `GET /workflows/:workflowId/deploy-config/:connectionId`

Read the deployment settings for one workflow and connection. The response is
normalized by the provider schema; a legacy `triggerCode` field is removed.
`config` is what is stored for this workflow on this account (saved by `PUT`
below, and by a successful deploy sent with `saveConfig: true`), else the route
of the workflow's legacy `deployConfig`, on the provider's defaults; `defaults`
is always the provider's defaults, so a client can tell which settings were
changed and reset them. A setting the stored config leaves out reads back as its
default, which is what the deploy uses for it. `preview` is the file a deploy
of the current version would write, with its Trigger node's schedules.

Cloudflare's `observability` is the install's logging default unless the workflow
chose its own: logs and traces on and not kept (`persist: false`, since Cloudflare
charges for what it keeps), one event per request. A self-hosted install's owner
can change that default (Instance settings → Platform settings). A `PUT`, or a deploy
that keeps its settings, whose `observability` equals the default doesn't store it, so
the workflow follows the default when it changes; `observability: true` means the
default too.

A workflow's defaults turn `workersDev` and `previewUrls` **off**: its worker's
generated `fetch` would let anyone start instances, and AwaitStep runs it
through the provider's API (see [`POST /run/:workflowId`](#post-runworkflowid)).
Setting `workersDev: true` keeps it on. A function's defaults keep both on: it
is called at its `workers.dev` URL. A deploy uses the stored config (or a
legacy one), with any `config` sent with it laid over that, all on these
defaults, so a setting none of them names deploys as the default says. A workflow deployed before this default changed has
`workersDev: true` stored and keeps it until it is turned off.

`deployedWith[].callable` says whether AwaitStep can call a function there at
its deployment URL (a custom domain, a route's URL or its `workers.dev`
address, as the provider judges it). The worker's URL itself is never in a
response.

**Permission:** `workflows:read`

```json
{
  "config": {
    "workersDev": true,
    "previewUrls": true,
    "retention": { "successRetention": "7 days", "errorRetention": "7 days" },
    "observability": {
      "enabled": true,
      "head_sampling_rate": 1,
      "logs": {
        "enabled": true,
        "head_sampling_rate": 1,
        "persist": false,
        "invocation_logs": true
      },
      "traces": { "enabled": true, "persist": false, "head_sampling_rate": 1 }
    },
    "cronTriggers": [
      "0 */6 * * *",
      { "cron": "0 8 * * MON-FRI", "timezone": "Europe/Amsterdam", "params": { "shift": "day" } }
    ]
  },
  "defaults": {
    "workersDev": true,
    "previewUrls": true,
    "retention": { "successRetention": "7 days", "errorRetention": "7 days" },
    "observability": {
      "enabled": true,
      "head_sampling_rate": 1,
      "logs": {
        "enabled": true,
        "head_sampling_rate": 1,
        "persist": false,
        "invocation_logs": true
      },
      "traces": { "enabled": true, "persist": false, "head_sampling_rate": 1 }
    }
  },
  "provider": "cloudflare",
  "preview": { "filename": "wrangler.json", "content": { "workers_dev": true } },
  "uiSchema": {
    "groups": [
      {
        "title": "Routing",
        "fields": [{ "path": "routes", "label": "Route patterns", "widget": "array-of-objects" }]
      }
    ]
  }
}
```

### `PUT /workflows/:workflowId/deploy-config/:connectionId`

Update deployment settings. The request is merged over the stored settings
(with none stored, over the defaults and the workflow's legacy route), and
`bindings` is merged separately, so a mapping save does not wipe routes, cron
triggers or other mappings. A setting sent as `null` is removed, which hands it
back to the default. Two saves at once both land: one that finds the
stored settings changed under it merges again over the new ones. If that keeps
happening, nothing is written and the answer is `409`: retry.

**Permission:** `workflows:deploy`

| Param          | In   | Required | Description   |
| -------------- | ---- | -------- | ------------- |
| `workflowId`   | path | yes      | Workflow ID   |
| `connectionId` | path | yes      | Connection ID |

```json
{
  "config": {
    "bindings": {
      "KV_USERS": { "kind": "kv", "resourceId": "namespace-id" }
    }
  }
}
```

Declarations live in the project (`providers/cloudflare.ts` or binding accessor
usage); only physical resource IDs live in this per-connection mapping.

### `POST /workflows/:workflowId/deploy-config-preview`

The provider's config file a deploy to the connection would write, resolved as
the deploy resolves it: the settings sent laid over the ones stored there (or
the legacy route), `null` going back to the default, with the Trigger node's
schedules of `versionId` (default: the current version). A setting the provider
refuses, which a deploy would answer `422` for, is left out of the file as its
default. Nothing is stored and no credentials are read.

**Permission:** `workflows:read`

```json
{
  "connectionId": "connection-id",
  "config": { "workersDev": true },
  "versionId": "optional-version-id"
}
```

Answers `{ "filename": "wrangler.json", "content": { … } }`. A connection the
project can't deploy to is refused with `403`, an unknown one with `404`.

### `POST /workflows/:workflowId/deploy`

Deploy a workflow version to a connection. Validates environment variables and credentials before deploying.

**Permission:** `workflows:deploy`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |

```json
{
  "connectionId": "connection-id",
  "versionId": "optional-version-id",
  "config": { "workersDev": true },
  "saveConfig": false
}
```

What goes out is always the files a version holds, so the version a deployment
names is the code that went live. With no `versionId` the newest version goes
out, and project file changes made since it was saved are saved first, as
[`POST …/versions/commit`](#post-workflowsworkflowidversionscommit) would: over
it while it never went out, else as the next version, which is the one deployed
(`warnings` says so). They stay saved when the deploy is then refused or fails,
and `warnings` says so. Saving them takes `workflows:write` as well: a key or
an agent app's grant with `workflows:deploy` alone gets the newest version as it
was saved, like a `versionId`. With a `versionId` that version goes out as it
was saved, entry files included; when it is the newest and files changed since,
`warnings` says they are not in it. A version saved again, locked or deleted
while the deploy was starting answers `409`
(`This workflow changed while the deploy was starting. Deploy again.`)
and nothing is deployed or recorded.

The deploy uses the settings stored for the workflow on that connection (see
[`GET …/deploy-config/:connectionId`](#get-workflowsworkflowiddeploy-configconnectionid)).
`config` is optional and overrides them for this deploy only: each setting it
names replaces that setting, one it leaves out keeps its stored value, a
setting sent as `null` goes back to the default, and `bindings` is merged by
binding name. The stored settings stay as they were unless `saveConfig` is
`true`. Then a successful deploy stores what it went out with, which is what the
dashboard's Deploy page does. An invalid `config` is refused with `422`
`{ "error": "Invalid deployment config", "details": … }` before anything is
deployed.

Answers `200` with `{ "success": true, "deploymentId": "<worker name>", "id": "<deployment id>" }`,
`500` with `success: false` and `error` when it failed, `422` with `"refused": true` when the provider
will not take what was asked (a limit, a setting it does not offer), `429` with `"busy": true` when it has no
room right now and the same deploy can be tried again, and `409` with
`"cancelled": true` and `"error": "Deploy cancelled"` when it was cancelled before its upload. While the
workflow already has a deploy running (`deploying`, `uploading` or `cancelling`) — on any account, however it
was started — the request is refused with `409` and
`{ "error": "This workflow is already deploying. Wait for it to finish, or cancel it on the Deployments tab.", "deploymentId": "<deployment id>" }`,
naming the running deploy. Any caller that may deploy the workflow (a key with `workflows: deploy`) may
cancel that deploy by this id with `POST /workflows/:workflowId/deployments/:deploymentId/cancel`. The deployment is
listed (as `deploying`) while the request is still open, so another request can
cancel it by its `id` from `GET /workflows/:workflowId/deployments`.

A deployed workflow reports its own runs to this API: each run's status and steps are sent by the deployed
code as it runs, to the address in `RUN_REPORT_URL`, else the API's public URL. A successful answer carries
`warnings` (a list of sentences) when that address is worth one: Cloudflare can't reach it (a local or
private address), so runs can't report to it, or it is not https, so run reports travel unencrypted. The
deploy goes out either way; a run is never read from its provider, so one that can't report shows as
started and then as `lost` (below). Each deploy carries its own key for signing what it reports: it is
good while the deploy is on its way, and once the deploy is live the key of the deploy before it on that
account is refused. A deploy that fails or is cancelled reports nothing from then on.

`warnings` also names a queue the Worker both consumes and can send to (`The handler for the queue
"jobs" can also send to it. …`): a handler that sends every message back to its own queue runs without
end. It also names each queue the deploy detached the Worker from (`Detached this worker from the
queue "jobs", which it no longer handles.`): a queue the Worker consumed that this version has no handler
for. The `workflow.deploy` audit event keeps those names. A deploy that fails once its upload began
deletes the Worker it may have left, unless the workflow is live on that same account; when that could
not be done, `error` ends by naming the Worker to delete in Cloudflare.

### `POST /workflows/:workflowId/deploy-stream`

Deploy a workflow with real-time progress updates via Server-Sent Events. Same request body as `/deploy`.

**Permission:** `workflows:deploy`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |

```json
{
  "connectionId": "connection-id",
  "versionId": "optional-version-id"
}
```

The first event is `started`, with the deployment's id — what a cancel is
asked by:

```
event: started
data: {"deploymentId":"<deployment id>"}
```

While the workflow already has a deploy running, the request is refused with
`409` before any stream opens, with the same
`{ "error": "This workflow is already deploying. …", "deploymentId": "<deployment id>" }`
as `/deploy`.

`progress` events follow this sequence:

```
INITIALIZING → GENERATING_CODE → CODE_READY → DETECTING_BINDINGS →
BINDINGS_READY → CREATING_WORKER → DEPLOYING → UPLOADING → WORKER_DEPLOYED →
UPDATING_WORKFLOW → COMPLETED
```

`DEPLOYING` covers the provider's preparation (installing dependencies,
checking the build); `UPLOADING` marks the build going to the provider, after
which the deploy can no longer be cancelled. A failure ends with `FAILED`, a
cancel with `CANCELLED`. The last event is `result`: the deploy's answer, with
`"cancelled": true` for a cancelled one. Closing the stream does not stop the
deploy; only a cancel does.

### `POST /workflows/:workflowId/deployments/:deploymentId/cancel`

Asks a running deploy to stop. It stops before it uploads: whatever it was
running (dependency install, build check) is stopped, nothing reaches the
provider, and the deployment ends as `cancelled`. No body.

**Permission:** `workflows:deploy`

| Param          | In   | Required | Description                                        |
| -------------- | ---- | -------- | -------------------------------------------------- |
| `workflowId`   | path | yes      | Workflow ID                                        |
| `deploymentId` | path | yes      | The deployment's id (the stream's `started` event) |

| Status | Body                                                                                | When                                                                                                                                                   |
| ------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `202`  | `{ "status": "cancelling" }`                                                        | Asked; the deploy stops within seconds. Asking again answers the same, and the audit log records the cancel once, as the person or key who asked first |
| `409`  | `{ "error": "It’s already uploading to Cloudflare, so it can’t be stopped now." }`  | The upload has started                                                                                                                                 |
| `409`  | `{ "error": "This deploy has already finished." }`                                  | It succeeded, failed or was cancelled                                                                                                                  |
| `409`  | `{ "error": "This deploy stopped without finishing; there is nothing to cancel." }` | Left running by a server that stopped                                                                                                                  |
| `404`  | `{ "error": "Not found" }`                                                          | No such deployment of this workflow                                                                                                                    |

### `POST /run/:workflowId`

How other systems run a workflow or call a function: **Access keys only**. Every
call is recorded as a run (Triggered by "Access key", with its payload). The
dashboard's own `…/trigger`, `…/call` and `…/run-again` share the same code
but take a session only.

**Permission:** `workflows:run` (a project or workspace key; an organization key
answers `403`). A session answers `401` `{ "error": "Use an access key" }`. A
workflow the key doesn't reach — another workspace's, for a workspace key — is
`404`. The workflow is named by its id alone: no `?projectId=` is needed.

| Param        | In    | Required | Description                                                                                          |
| ------------ | ----- | -------- | ---------------------------------------------------------------------------------------------------- |
| `workflowId` | path  | yes      | Workflow or function ID                                                                              |
| `account`    | query | no       | Connection ID to run on. Without it, the newest live deploy on one of the project's accounts is used |

With `?account=`, the workflow must be live on that account, else `404`
`{ "error": "This workflow isn’t deployed to that account" }`. An account that was
taken from the project answers `409`
`{ "error": "This account isn’t one of the project’s any more. Add it to the project again, or deploy to another account." }`:
what is live there keeps running, but AwaitStep starts nothing on it. Live on none of
the project's accounts is
`404` `{ "error": "This workflow isn’t live on any of its project’s accounts" }` (a function:
`"This function isn’t live on any of its project’s accounts"`). A provider that won't start the
run answers `502` `{ "error": "Cloudflare refused to start the run (HTTP 404). Nothing was recorded." }`
(the same for `…/trigger` and Run again). Refused calls record nothing.
The body is capped at 100 KB (`400`). Calls share the per-user write limit
(30 a minute, `429` past it).

**A workflow** goes one of two ways, chosen by its deploy on that account:

- **Its deploy has a URL of its own** (a custom domain, a route with an exact
  host such as `wf.acme.com/v1/*` → `https://wf.acme.com/v1/`, else its
  `workers.dev` address when that is on): the request goes
  to the workflow's own `handlers/fetch.ts` there, as a function's call does —
  the body bytes, `Content-Type` and query string (without `account`) as sent,
  with `X-AwaitStep-Instance-Id` naming the run's instance (the body's
  `instanceId`, else a new id). The first instance the handler creates without
  an id of its own takes it, through `startWorkflow(env, params)` or
  `env.WORKFLOW.create()` (`params.instanceId` first; an explicit
  `startWorkflow(env, params, { instanceId })` wins). A deploy URL recorded by
  an older deploy is used only when the settings that deploy went out with
  give it; otherwise the run goes the second way. The answer **is the
  handler's own**, with the run in `X-AwaitStep-Run-Id`; when a run started,
  `X-AwaitStep-Instance-Id` names its instance and the run is recorded on it.
  When the handler started nothing (it refused, sent an event, or answered
  otherwise), the request is recorded as a call, with the handler's status and
  body. No answer within 30 s is `504`, as for a function.
- **It has none** (no route, custom domain or `workers.dev` address; `workers.dev`
  is off by default for workflows): the run starts
  through Cloudflare's API and the handler is skipped. The JSON body is the
  run's params (an empty body runs with none; a body that isn't JSON is
  `400`). A body `instanceId` names the instance and stays in the params; an id
  already in use is `409` `{ "error": "An instance with id \"order-42\" already exists." }`,
  and one that isn't up to 100 letters, digits, `-` or `_` is `422`. Answers `201`:

```bash
curl -X POST http://localhost:8080/api/run/wf_1 \
  -H "Authorization: Bearer ask_..." \
  -H "content-type: application/json" \
  -d '{"instanceId":"order-42","email":"ama@example.com"}'
```

```json
{ "runId": "run_7", "instanceId": "order-42", "status": "queued" }
```

**A workflow or function with a Trigger node.** The deployed version's
`trigger` decides the way. With HTTP on, the call goes through the worker's own
URL on the trigger's method, so the generated entry (or your own
`handlers/fetch.ts`) checks the inputs. For a `GET` or `DELETE` trigger, send a
flat JSON object: AwaitStep moves its values into the query string, a
nested object or list is `422`, and a body that isn't JSON is `400`. With HTTP off, a workflow's run starts the
second way, and AwaitStep checks the body against `trigger.inputs` first. A
function with HTTP off can't be called at all: `409`. HTTP off closes the URL
to everything but the built-in send-event route, which answers `POST` only
(as it does beside a trigger of any method). Events through this endpoint are
always sent as `POST`.

Either way, defaults are filled in and undeclared keys are dropped (a body
`instanceId` still names the instance). A body that breaks the inputs is `422`,
naming each field (a body that isn't JSON stays `400`):

```json
{
  "error": "The inputs are not valid",
  "fields": [{ "path": "email", "message": "Invalid email address" }]
}
```

When AwaitStep checks the inputs itself, they must still fit in 100 KB with the
defaults added. If they don't, the call answers `422` with no `fields`.

**Sending an event** to a waiting run uses the same endpoint, with the body the
worker's built-in send-event route reads:

```bash
curl -X POST http://localhost:8080/api/run/wf_1 \
  -H "Authorization: Bearer ask_..." \
  -H "content-type: application/json" \
  -d '{"action":"send-event","instanceId":"order-42","type":"approval","payload":{"approved":true}}'
```

Without a URL of its own, AwaitStep sends it through Cloudflare's API and
answers `200` `{ "ok": true }`; an unknown instance is `404`
`{ "error": "Instance not found" }`, and a missing `instanceId` or `type` (or a
`type` that isn't up to 100 letters, digits, `-` or `_`) is `400`. No run is
recorded. With a URL of its own, the body goes to the handler like any other:
the worker's built-in route answers `{ "ok": true }`, unless `handlers/fetch.ts`
— or a project module it imports — takes `sendEvent` or `getInstance` from
`#awaitstep/workflow`, in which case the handler owns the request. The query
form `?action=send-event&instanceId=…&type=…` (the body as the payload) is
read the same way. Two requests that start the same instance at once record
one run; the other is recorded as a call.

**Checking a key first.** `GET /api/run/:workflowId` asks whether the key may
run it, with the same checks as the `POST`, and starts nothing:

```bash
curl http://localhost:8080/api/run/wf_1 \
  -H "Authorization: Bearer ask_..."
```

```json
{
  "workflowId": "wf_1",
  "kind": "workflow",
  "organizationId": "org_1",
  "projectId": "prj_1",
  "key": { "id": "key_1", "expiresAt": null, "readsRuns": true },
  "live": { "connectionId": "conn_1", "provider": "cloudflare" }
}
```

`kind` is `workflow` or `script` (a function). `key.readsRuns` says whether
the key also holds `runs:read`. `live` is the account its
newest live deploy went out on (`?account=` names one), or `null` when it is
not live there. A key that could not run it gets what the `POST` answers:
`401`, `403` or `404`.

The worker's own URL is public: anyone who can reach it can call the handler,
send the built-in send-event body, or name an instance id, as they could before.
An instance id you choose (`order-42`) is not a secret, so a wait that must only
be resumed by you needs a check of its own in `handlers/fetch.ts` (and the
built-in route left out by handling send-event there).

**A function:** the body is sent on as is — bytes, with its `Content-Type`
(JSON when none is given) — and the answer **is the function's own**: its
status, `Content-Type` and body bytes (the first 100 KB;
`X-AwaitStep-Body-Truncated: true` past that), with the run in the
`X-AwaitStep-Run-Id` header. A redirect keeps its status, but its target comes
as `X-AwaitStep-Function-Location`, never `Location`: answered from the API's
own origin, a followed redirect would carry your key to wherever it points.
The answer carries `Content-Security-Policy: default-src 'none'; sandbox`.
Other response headers are not passed on. The run keeps the body as text and its `Content-Type`, so
Run again sends it the same way. The function is called at its deploy's custom
domain, else its route's URL, else its `workers.dev` address; a deploy with none
of these, or whose URL isn't https on a public host name, can't be called:
`400`. On a self-hosted server, a host that resolves to a private address is
refused when it connects. A function that
answers `500` answers `500` here, and the run is `errored` with its watchers
told. No answer within 30 s, or none at all, is `504`:

```json
{ "error": "The function didn’t answer within 30 s.", "runId": "run_8" }
```

The worker's own URL is not part of any API answer. A route or custom domain
set on a deployment is public. A function reports calls made there to AwaitStep,
which records them as runs with `trigger` `direct`.

### `POST /workflows/:workflowId/trigger`

**Session only** — the dashboard's. An access key answers `403`
`{ "error": "This endpoint is not available to access keys" }`; run with
[`POST /run/:workflowId`](#post-runworkflowid) instead.

Trigger an execution of a deployed workflow. The params can be at most
100 KB, including the Trigger node's defaults.
`connectionId` must be a connection this workflow has a successful deployment
with; any other answers `404`
`{ "error": "This workflow isn’t deployed to that account" }`, and one taken from the
project since `409`, as [`POST /run/:workflowId`](#post-runworkflowid) does.

**Session only.**

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |

```json
{
  "connectionId": "connection-id",
  "params": {}
}
```

The run starts the way `POST /run/:workflowId` starts one: through the
workflow's own URL when its deploy has one, else through Cloudflare's API. The
answer is `201` with the run — or, when its handler started nothing, the call it
was recorded as (its `instanceId` starts with `call_`). A send-event `params`
body without a URL of its own answers `200` `{ "ok": true }`. Run again sends
the run's payload again; a payload `instanceId` is replaced with a new id, so
the new run doesn't collide with the one it repeats.

Created instances use the **instance retention** settings the deploy live on that connection went out with (`retention.successRetention` / `retention.errorRetention`, a duration like `"7 days"` or milliseconds). When unset, AwaitStep applies a 7-day default for both instead of the Cloudflare account maximum — retained instance state bills at $0.20/GB-month past the included 1 GB. Cloudflare caps retention at the plan maximum (3 days Free, 30 days Paid).

> **Scripts (kind: "script")** have no instance lifecycle — they are stateless fetch-only Workers. Calling this endpoint on a script returns 400. Call it with [`POST /run/:workflowId`](#post-runworkflowid) (or, from the dashboard, [`POST /workflows/:workflowId/call`](#post-workflowsworkflowidcall)). See [Scripts → Invocation](#invocation) for the request/response shape.

### `POST /workflows/:workflowId/call`

**Session only** — the dashboard's; a key calls through
[`POST /run/:workflowId`](#post-runworkflowid).

Call a deployed function (`kind: "script"`) from the dashboard: the server POSTs
`body` to the URL the function is live at on that connection, with
`content-type: application/json`, and answers what came back. Every call made
here is recorded as one of the function's runs (`runId` in the answer):
`status` `complete` for a 2xx answer, else `errored` (`error` `{"name":"HttpStatus",…}`,
or `{"name":"CallFailed",…}` when no answer came), with `responseStatus`,
`durationMs`, the body sent as its payload (`GET …/runs/:runId/params`) and the
answer (first 64 KB) as its `output`. A failed call tells the function's watchers,
as a failed run does.

A call made here or through `POST /run/:workflowId` is recorded by AwaitStep,
with what came back or that nothing did. Every other run is recorded by the
deployed function itself, which reports each one to AwaitStep after it has
answered: a run started by a schedule, by a request to the function's own URL
or by another workflow or function appears under its runs with `trigger`
`schedule`, `direct` or `workflow`. Such a run is listed from the moment its
report arrives (`createdAt`). Its `durationMs` is the time the function spent
waiting on other services, by its own clock; a run that waited on none has
`null`, because that clock stands still while code runs. One that threw or answered
5xx tells the function's watchers, and so does any failed scheduled run; a 4xx
to a request from outside is recorded as `errored` and tells no one. A request
the Trigger node turns away runs nothing and is not recorded: one to any path
but the root of the function's URL (`404`, as a browser's request for
`/favicon.ico` is), one with another method (`405`), or any at all while HTTP
is off. A request
with no body keeps its query string as the run's payload. The run keeps what
the request sent (its body, or that query string) and what the function
answered, whoever the caller was, for as long as runs are kept: anyone who can
read the function's runs can read them, so a function that takes secrets or
personal data in its URL or body stores them here. Not recorded: a run
the platform stopped before it could report (CPU or memory), a WebSocket
upgrade, a queue's delivery, and anything past 120 such runs a minute for one
function on one account. A function deployed before it reported its own runs
records only calls made through AwaitStep until it is deployed again, and so
does one deployed while AwaitStep's address (`RUN_REPORT_URL`) is a local one.

The function is called at the URL its deployment has: a custom domain, else a
route's URL, else its `https://<name>.workers.dev` address. A deployment with
no URL answers `400` `{ "error": "This deployment has no URL to call" }`.
Redirects are answered as they come, never followed. The call gives up
after 30 s and reads at most 100 KB of the answer (`truncated: true` past that).
The body is capped at 100 KB (`422`). Calls share the per-user write limit
(30 a minute, `429` past it), as triggers do.

**Session only.**

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Function ID |

```json
{
  "connectionId": "connection-id",
  "body": "{\"address\": \"12 Rue de Rivoli, Paris\"}"
}
```

The function answered (`200`), whatever its own status:

```json
{
  "ok": true,
  "status": 200,
  "statusText": "OK",
  "durationMs": 142,
  "contentType": "application/json",
  "body": "{\"city\":\"Paris\"}",
  "truncated": false,
  "runId": "run_7"
}
```

No answer — it timed out or couldn't be reached — is also `200`, with the reason:

```json
{ "ok": false, "reason": "The function didn’t answer within 30 s.", "runId": "run_8" }
```

Refused before calling, and not recorded: a workflow `400` (trigger it instead); a connection the
function isn't live on `404` `{ "error": "This function isn’t live on that account" }`;
one taken from the project since `409`, as for a workflow;
a deployment without a URL `400` `{ "error": "This deployment has no URL to call" }`;
a provider that can't call functions `400`.

### `POST /workflows/:workflowId/takedown`

Take the workflow down from one connection's account. Its successful deployments there stay
listed as history with `status: "taken_down"`, `takenDownAt` and `takenDownBy`; the account
leaves `deployedWith`, so triggers on it answer `404`. Its deployments on other connections,
and its saved versions, stay as they are. On Cloudflare the Worker is deleted and, for a
workflow, its Cloudflare Workflow with the instances it still holds (running, sleeping or
waiting): the runs AwaitStep recorded stay listed.

**Permission:** `workflows:deploy`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |

```json
{
  "connectionId": "connection-id"
}
```

As a trigger, the connection must be one the workflow has a successful
deployment with: any other answers `404`
`{ "error": "This workflow isn’t deployed to that account" }`. Unlike a trigger, it
also works on an account taken from the project since.

When Cloudflare refuses the delete (a token that no longer works, an account that is gone) the answer is
`500` `{ "success": false, "error": "…" }` and nothing is recorded: the deployment stays live here, and
still holds back deletes. `{ "connectionId": "…", "forget": true }` is the way out when the account can
never be reached again: the take down is tried first, and if it fails the deployments are recorded as
taken down anyway, answered `200` `{ "success": true, "left": true }` and audited as
`workflow.takedown.forgotten` with the Worker's name and what Cloudflare answered. The Worker is then
left on the account, to delete in Cloudflare. `forget` is for project admins signed in to the dashboard:
anyone else, and every access key, is answered `403`.

When the account's saved credentials can't be read (saved under another encryption key), Cloudflare is
never asked: the answer is `422` `{ "success": false, "error": "This account’s saved credentials can’t be
read. Add its token again, or remove the deployment here." }`, and `forget` records it as above, audited
with "Its saved credentials couldn’t be read". A take down whose call to Cloudflare fails outright answers
`500` `{ "success": false, "error": "The take down failed unexpectedly. Try again." }`.

Refused with `400` `{ "error": "Version 3 is locked on Production. Unlock it in the dashboard before taking it down." }`
when the version live on that connection is locked, before the worker is touched. Other
connections are unaffected. The refusal is recorded in the audit log as `workflow.takedown.blocked`.

---

## Runs

### `GET /runs`

List all runs across all workflows for the authenticated user.

**Permission:** `runs:read`

With a workspace named (`?workspace=` or `?workspaceId=`), that workspace's
runs, newest first, each with `workflowName` and `kind`, plus `counts`
(`all`, `succeeded`, `failed`, `running`) over the period and search —
before `result` is applied, so the filter pills keep their numbers.

| Param        | In    | Required | Description                                                  |
| ------------ | ----- | -------- | ------------------------------------------------------------ |
| `result`     | query | no       | `succeeded`, `failed` or `running`                           |
| `period`     | query | no       | `24h`, `7d` or `30d`                                         |
| `search`     | query | no       | Matches the workflow name or the run id                      |
| `workflowId` | query | no       | Only that workflow's runs (and counts), within the workspace |

These four need a workspace: without one they answer `400`.

With `workflowId`, the answer also has `byHour`: that workflow's runs in each of
the last 24 hours, oldest first, as `{ runs, complete, failed }` — whatever the
`period`.

### `GET /workflows/:workflowId/runs`

List runs for a specific workflow, newest first.

**Permission:** `runs:read`

| Param        | In    | Required | Description                                                 |
| ------------ | ----- | -------- | ----------------------------------------------------------- |
| `workflowId` | path  | yes      | Workflow ID                                                 |
| `result`     | query | no       | `failed`: only the runs that failed (errored or terminated) |
| `cursor`     | query | no       | Cursor from the previous page's `nextCursor`                |
| `limit`      | query | no       | Page size                                                   |

### `GET /workflows/:workflowId/runs/:runId`

Get a specific run, as saved. This read never waits on the provider: a run's status, steps and output are what its own deployed code delivered, and what `pause`, `resume` and `terminate` set.

Beside `queued`, `running`, `waiting`, `complete`, `errored` and `terminated`, a run can be `paused`, and `lost`: its code can no longer find out how it is (the platform has no record of it, or does not answer), nothing has been heard of it for 7 days while it was still open, or nothing was ever heard of it and it was started more than an hour ago (its deploy can't reach this API, or was made before deploys reported their runs: deploy the workflow again). `lost` is not an end: the run is shown as "Stopped reporting", and moves on if it reports again.

**Permission:** `runs:read`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `runId`      | path | yes      | Run ID      |

A run of another workflow answers `404`. The run object (also the `201` answer of
`POST …/trigger`):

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
  "trigger": "dashboard",
  "hasParams": true,
  "responseStatus": null,
  "durationMs": null,
  "createdAt": "2026-11-11T10:00:00.000Z",
  "updatedAt": "2026-11-11T10:00:02.000Z"
}
```

`trigger` is how the run was started — `dashboard` (a signed-in person) or `api` (an
access key) — and `null` on runs from before it was kept. `hasParams` says whether the
payload it was started with was kept; read it with `GET …/runs/:runId/params`.

### `GET /workflows/:workflowId/runs/:runId/params`

The payload the run was started with, as sent to `POST …/trigger`:
`{ "params": { … } }`, or `{ "params": null }` when it had none or was started
before payloads were kept. A run of another workflow answers `404`
`{ "error": "Run not found" }`.

**Permission:** `runs:read`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `runId`      | path | yes      | Run ID      |

### `GET /workflows/:workflowId/runs/:runId/steps`

Per-step telemetry for a run, as its deployed code delivered it: each step's label, kind (`do` / `sleep` / `waitForEvent` / `inline`), status, timing, attempt count, and last error. Steps are attributed to canvas nodes (`nodeId`) through the step manifest recorded at deploy time; generated step labels are derived from node ids, so attribution survives node renames. Loop iterations appear as separate entries (`stepIndex` is the 1-based occurrence per label). Every step node is its own durable step and reports its own records. A node that is not a durable step (an inline step, a custom node placed inline, an HTTP request that isn't durable) is listed with kind `inline`: it runs again each time the run's code does (after a sleep, a wait or a retry), so its `attemptCount` is how often it ran, its times are those of its first run-through, and it has no tries of its own. Such nodes report nothing in a function. A step whose end was never reported stays as it was last seen (`running`, or `waiting` for a sleep or a wait), also after its run has ended. Response shape: `{ data: RunStep[] }`. Steps arrive as the run goes: about every 10 seconds, and within a couple of seconds while a live stream (`GET …/stream`) of the run is open. Returns an empty list when no steps have been reported yet.

**Permission:** `runs:read`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `runId`      | path | yes      | Run ID      |

### `GET /workflows/:workflowId/runs/:runId/steps/:stepId`

One step's output and tries, as its run delivered them. The step list leaves these out so it stays small; read them when a step is selected. `stepId` is the `id` of an entry from `GET …/steps`.

**Permission:** `runs:read`

| Param        | In   | Required | Description                 |
| ------------ | ---- | -------- | --------------------------- |
| `workflowId` | path | yes      | Workflow ID                 |
| `runId`      | path | yes      | Run ID                      |
| `stepId`     | path | yes      | Step ID from the steps list |

**Response:**

```json
{
  "output": { "sent": 3 },
  "outputTruncated": false,
  "outputPreview": null,
  "attempts": [
    {
      "start": "2026-11-11T13:04:12.000Z",
      "end": "2026-11-11T13:04:13.000Z",
      "error": { "name": "Error", "message": "CRM answered 503" }
    },
    { "start": "2026-11-11T13:04:18.000Z", "end": "2026-11-11T13:04:19.000Z" }
  ]
}
```

`output` is `null` when the step returned nothing (or hasn't finished). Outputs over 64 KB of JSON are cut: then `output` is `null`, `outputTruncated` is `true`, and `outputPreview` holds the first 64 KB as text. `attempts` holds a step's last 10 tries, and is empty for a sleep, a wait and an `inline` node. A step that isn't in that run, or a run that isn't in that workflow, answers `404 { "error": "Step not found" }`. A run keeps at most 50,000 steps, 1 MB of step outputs and 4 MB each of step names and of errors with tries; a step past the count or the names is not recorded, an output past its room is cut, and an error past its room is left out.

### `GET /workflows/:workflowId/runs/:runId/stream`

Live run events as a Server-Sent Events stream. Every event comes from a read of the run as saved, every 2s; nothing is read from the provider. While the stream is open the run's deployed code is asked to deliver what it has before each read (every fifth read for a run that is `paused` or `lost`), so a step shows within a few seconds of finishing. The stream pushes only what changed:

| Event     | Data                                          | Meaning                                                                     |
| --------- | --------------------------------------------- | --------------------------------------------------------------------------- |
| `run`     | `{ status }`                                  | The run status changed                                                      |
| `step`    | `{ name, kind, index, status, attemptCount }` | A step's status or attempt count moved (new steps too)                      |
| `done`    | `{}`                                          | The run reached a terminal status; the stream closes                        |
| `timeout` | `{}`                                          | 10 minutes elapsed; reconnect to keep streaming                             |
| `error`   | `{ message }`                                 | The run, or the caller's access to it, could not be read; the stream closes |
| `ended`   | `{ message }`                                 | The caller may no longer read the run; the stream closes                    |

Access is checked again while the stream is open; nothing is sent of the run on a check over 15s old. `429` when the caller or their organization has too many run streams open; those opened with access keys are counted apart from those in the dashboard.

The stream also carries a comment line (`: beat`) every 5s, which event-stream clients ignore. On any close, resume polling `GET …/steps` or reconnect. The stream ends with `done` at once for a run that has already ended, or that has been deleted.

**Permission:** `runs:read`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `runId`      | path | yes      | Run ID      |

### `POST /workflows/:workflowId/runs/:runId/pause`

Pause a running workflow instance. Pause, resume and terminate answer `404`
`{ "error": "Run not found" }` for another workflow's run, `400` `{ "error": "No connection" }`
for a run with no account, `404` `{ "error": "Connection not found" }` when its account
isn't the caller's organization's, `409` when its account was taken from the project since
(the run goes on as it is), and — when the provider no longer has the run —
`409` with the reason for pause and resume, while terminate records it as terminated.
Pausing, resuming or terminating a run that has already ended answers `409`
`{ "error": "The run has already ended" }`, and the run stays as it ended.
When the provider refuses the call or can't be reached the answer is `502` with the reason, such as
`{ "error": "Cloudflare refused to pause the run (HTTP 403)." }`, and nothing is saved.

The status the call asks for is saved at once, with the moment of the call: something the run's code
delivered before then does not undo it. That code is then asked to deliver now; the run's steps and its
end follow from it, not from a read of the provider.

**Permission:** `workflows:run`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `runId`      | path | yes      | Run ID      |

### `POST /workflows/:workflowId/runs/:runId/resume`

Resume a paused workflow instance.

**Permission:** `workflows:run`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `runId`      | path | yes      | Run ID      |

### `POST /workflows/:workflowId/runs/:runId/terminate`

Terminate a running or paused workflow instance.

**Permission:** `workflows:run`

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `runId`      | path | yes      | Run ID      |

### `POST /workflows/:workflowId/runs/:runId/run-again`

Start a new run with the payload the given run was started with, on the same
account. `connectionId` must be the account that run was started on — any other,
or a run of another workflow, answers `404` `{ "error": "Run not found" }` — and
the workflow must still be deployed there (`404`
`{ "error": "This workflow isn’t deployed to that account" }` otherwise; `409` when the
account was taken from the project since). It
runs what that account has deployed now. Answers `201` with the new run object.
For a function the run is a call: it is called again with the same body and
`Content-Type` it was sent with, and the answer is the call's (`200`, as `POST …/call` answers, with the new `runId`).

**Session only** — the dashboard's; an access key answers `403`.

| Param        | In   | Required | Description |
| ------------ | ---- | -------- | ----------- |
| `workflowId` | path | yes      | Workflow ID |
| `runId`      | path | yes      | Run ID      |

```json
{ "connectionId": "con_1" }
```

---

## Connections

A connection is a Cloudflare account the organization deploys to: its
credentials (encrypted at rest; secrets never returned), **which projects may
deploy with it**, and its **token's health** as Cloudflare last reported it.

- **Who may change them.** Create, update and delete need an organization
  **owner or admin** (`403` otherwise); a key acts with its creator's standing.
  Any member reads the list. Mutations are organization-level: a
  project-scoped access key answers `403`. Reads stay available to keys — a deploy
  needs its connection.
- **Projects.** A connection is available to every project (`allProjects: true`,
  the default and what connections made before B9 read as), or only to the
  projects on its list. Availability is what an org admin decides; a project
  then **adds** the accounts it deploys to, or connects its own (see
  [Project connections](#project-connections)). `POST /workflows/:workflowId/deploy`
  (and `/deploy-stream`, `GET /workflows/:workflowId/deploy-config/:connectionId`
  and the config preview) refuse an account that isn't one of the workflow's
  project's with `403`
  `{ "error": "That account isn’t one of this project’s. Add it on the project’s Connections page." }`.
  An account a project owns is never listed here: `GET /connections` shows the
  organization's accounts only, and `PATCH`/`DELETE /connections/:id` answer
  `404` for one (it's managed on the project's page).
  Taking a deployment down, triggering runs and pausing, resuming or
  terminating them are not held to the list — but a trigger must name a
  connection the workflow was deployed with.
- **Token checks.** Creating a connection, and replacing its token, ask
  Cloudflare first (`/user/tokens/verify`, then `/accounts`) through the same
  lockout as `verify-token` below. A token Cloudflare refuses is `400`
  `{ "error": "…", "field": "token" }`; one that can't reach the account named is
  `400` with `"field": "accountId"` (asked directly with `GET /accounts/:id`;
  skipped when Cloudflare doesn't answer); account-owned tokens, which
  `/user/tokens/verify` refuses, are verified at `/accounts/:id/tokens/verify`;
  Cloudflare unreachable is `502` and stores nothing. The token's expiry
  (`expires_on`) is stored with the check. Once a day each Cloudflare
  connection's token is checked again (at most 20 per hourly tick, oldest first,
  organizations taking turns):
  a token revoked or rolled in Cloudflare reads `invalid`; an outage changes
  nothing.
- **OAuth-only instances.** An instance that lists `connections.apiTokens` in
  `GET /instance` → `disabled` takes no pasted tokens. `POST /connections`,
  `POST /connections/verify-token` and `POST /projects/:id/connections/new`
  answer `403`
  `{ "error": "This instance connects Cloudflare accounts through OAuth only. Pasted API tokens aren’t accepted." }`
  before their body is checked; `PATCH /connections/:id` with `credentials` and
  `PATCH /projects/:id/connections/:connectionId` with `token` answer the same
  once their body is valid and the connection found. Cloudflare is never asked.
  Renames, deletes, reads and the OAuth routes are unchanged.
- **Instances that connect no accounts of your own.** An instance that lists
  `connections.ownAccounts` in `GET /instance` → `disabled` connects none,
  whatever way is asked. `POST /connections`,
  `POST /connections/verify-token` and `POST /projects/:id/connections/new`
  answer `403` `{ "error": "This instance doesn’t connect Cloudflare accounts of your own." }`
  before their body is checked; `PATCH /connections/:id` with `credentials` and
  `PATCH /projects/:id/connections/:connectionId` with `token` answer the same
  once their body is valid and the connection found. `GET /oauth/cloudflare/status`
  answers `{ "enabled": false }`, `POST /oauth/cloudflare/start` answers that
  `403`, and `GET /oauth/cloudflare/callback` refuses with a `403` page before
  reading its state. Cloudflare is never asked. Reads, renames and deletes stay,
  so an account connected before the switch keeps working.
- **Inbox.** Whoever can replace a token — the connection's creator and the
  organization's owners and admins — get `connection.token_expiring` a week and
  a day before it expires, and `connection.token_invalid` when a check finds it
  dead (see [Notifications](#notifications)). Replacing the token or deleting the
  connection takes those rows back.

### `GET /connections`

List the organization's connections, newest first.

**Permission:** `connections:read` (project and workspace keys: `workflows:read`)

| Param       | In    | Required | Description                                     |
| ----------- | ----- | -------- | ----------------------------------------------- |
| `cursor`    | query | no       | Pagination cursor                               |
| `limit`     | query | no       | Items per page (1–100, default 50)              |
| `projectId` | query | no       | Only connections serving this project (by id)   |
| `project`   | query | no       | Only connections serving this project (by slug) |

A project that isn't the organization's (or a slug nobody uses) lists nothing.

```json
{
  "data": [
    {
      "id": "conn_1",
      "provider": "cloudflare",
      "name": "Acme production",
      "createdByName": "Ama Mensah",
      "accountSuffix": "7f2a",
      "allProjects": false,
      "projects": [{ "id": "prj_1", "name": "Project 101", "slug": "project-101" }],
      "hiddenProjects": 1,
      "tokenStatus": "active",
      "tokenExpiresAt": "2026-12-01T00:00:00.000Z",
      "tokenCheckedAt": "2026-10-31T09:00:00.000Z",
      "deployments": { "count": 18, "lastAt": "2026-10-30T11:00:00.000Z" },
      "createdAt": "2026-10-01T00:00:00.000Z",
      "updatedAt": "2026-10-31T09:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

The account is named by `accountSuffix` (its id's last four characters); the
credentials, the creator's id and the organization id never leave the API.

- `projects` names only the projects the reader can open — a person's, or an
  organization key's creator's as they stand now; a project or workspace key:
  its own project. `hiddenProjects` counts the rest. Empty when `allProjects`.
  The `projectId`/`project` filter likewise matches only a project the reader
  can open.
- `tokenStatus`: `active`, `invalid`, or `unchecked` (never checked yet: made
  before B9; filled in within a day). `tokenExpiresAt` is null for a token
  without expiry, or one not checked yet.
- `deployments` counts successful deployments made with it.

### `GET /connections/accounts`

The organization's own accounts with only what an accounts page shows, newest
first as `GET /connections` orders them. A project's own account is never
listed. Readable by whoever reads `GET /connections`; another organization's
member and a stranger both get `404`.

**Permission:** `connections:read` (project and workspace keys: `workflows:read`)

| Param    | In    | Required | Description                        |
| -------- | ----- | -------- | ---------------------------------- |
| `cursor` | query | no       | Pagination cursor                  |
| `limit`  | query | no       | Items per page (1–100, default 50) |

```json
{
  "data": [
    {
      "id": "conn_1",
      "name": "Acme production",
      "accountSuffix": "7f2a",
      "authKind": "oauth",
      "canDeploy": true,
      "tokenStatus": "active"
    }
  ],
  "nextCursor": null
}
```

- `authKind`: `api-token` or `oauth`. `canDeploy` is `false` only for an OAuth
  grant that holds none of the Workers deploy scopes.
- `tokenStatus` reads as in `GET /connections`. No credentials, token, creator,
  projects or deployments are sent.

### `POST /connections`

Check the token with Cloudflare, then create the connection. Answers `201` with
the row as the list shows it.

**Permission:** `connections:write` — organization owners and admins

```json
{
  "provider": "cloudflare",
  "credentials": { "apiToken": "...", "accountId": "..." },
  "name": "My Connection",
  "allProjects": false,
  "projectIds": ["prj_1"]
}
```

`projectIds` alone narrows the connection to those projects; leave both out
for every project. A project id that isn't the organization's is `400`
`{ "field": "projects" }`. `provider` must be one this instance has
(`cloudflare`); `credentials.accountId` must be 32 hex digits (`400`
`{ "field": "accountId" }` otherwise, before Cloudflare is asked). Limited to
10 per minute per person, as `verify-token`.

### `POST /connections/verify-token`

Ask Cloudflare whether a token works and which accounts it reaches, before
saving. Currently supports the `cloudflare` provider.

**Permission:** `connections:read` (project and workspace keys: `workflows:read`)

```json
{
  "provider": "cloudflare",
  "credentials": { "apiToken": "..." }
}
```

Returns:

```json
{
  "valid": true,
  "accounts": [{ "id": "abc123", "name": "My Account" }],
  "expiresAt": "2026-12-01T00:00:00.000Z"
}
```

A refused token is `{ "valid": false, "accounts": [], "expiresAt": null }`;
Cloudflare unreachable is `502`. `accounts` lists the first 50. An
`accountId` in `credentials` is only used to verify an account-owned token at
that account; it never refuses the check.

**Lockout.** Checks that didn't pass are counted per person over the last
hour — `verify-token`, `POST /connections` and token replacements alike;
checks still in flight count too. A valid token withdraws only its own check:
it never clears the count. A key's checks count against every key its creator
minted, but never against the creator's own dashboard checks. Three are free;
the fourth starts a 30-second wait, and each further failure doubles it, up to
5 minutes, counted from the last failure. Inside the wait the check answers
`429` with a `Retry-After` header (seconds) and
`{ "error": "Too many failed token checks. Try again in 20 s." }`, and nothing
reaches Cloudflare. Each failure, and each wait it starts, is an audit-log event
(`connection.verify.failed`, `connection.verify.locked`).

### `PATCH /connections/:id`

Rename a connection, replace its token, or change its projects. Answers the
row as the list shows it.

**Permission:** `connections:write` — organization owners and admins

| Param | In   | Required | Description   |
| ----- | ---- | -------- | ------------- |
| `id`  | path | yes      | Connection ID |

```json
{
  "name": "Updated Name",
  "credentials": { "apiToken": "new-token" },
  "allProjects": false,
  "projectIds": ["prj_1", "prj_2"]
}
```

`credentials` is **merged** into what is stored: `{ "apiToken" }` alone keeps
the account. New credentials are checked with Cloudflare first (as on create);
a refused token leaves the stored one untouched. A new project list replaces
the old one; `{ "allProjects": true }` clears it. Limited to 10 per minute per
person (it may ask Cloudflare). Audited as
`connection.update` ("Renamed from …", "Credentials changed", "Projects changed").

Credentials that name another `accountId` are refused with `409` and nothing
changed while a workflow or function is still deployed with the connection
("1 workflow or function on this account is still deployed. Take it down first,
before it is pointed at another account."): a take down deletes the Worker on
the account the connection names. A new token for the same account is
accepted, unless the connection was written while the token was being checked
(a reconnect, say): `409` "Something changed meanwhile. Reload and try again",
and nothing changed.

When the stored credentials can't be read (saved under another encryption
key), a new token comes with its account: `{ "credentials": { "apiToken": "…",
"accountId": "…" } }`. A token alone answers `400` `{ "error": "This account’s
saved credentials can’t be read. Enter its account ID with the new token.",
"field": "accountId" }`. While something is still deployed with it, the account
ID is checked against the one kept beside the credentials (or its last
characters): another answers `409` as above, and when nothing says which
account it was, any answers `409` ("… its saved account can’t be read, so a new
account ID can’t be checked against it."). `PATCH
/projects/:id/connections/:connectionId` answers the same way.

### `DELETE /connections/:id`

Delete a connection. Deployments and runs made with it keep their history.
Refused with `409` and nothing deleted while a workflow or function is still
deployed with it ("3 workflows or functions on this account are still
deployed (Billing, Leads, Sync), or delete the account anyway and remove their
workers in Cloudflare."), naming up to three to a person (an access key is told how many): its credentials are the only way
to take those Workers down. A Cloudflare sign-in is withdrawn only once the
connection is deleted.

`?leaveRunning=true` deletes it anyway: in one unit its live deployments
are recorded as taken down (by the person who asked) and the connection is
deleted, leaving their Workers on the account to delete in Cloudflare. Audited
as `connection.delete` with "Left … on the account", and in each workflow's
project as `workflow.takedown.forgotten` ("Its account was deleted"). Still refused with `409`
while a deploy is on its way there ("A deploy to this account is still on its
way…") or a locked version is live on the account ("A locked version is live on
this account. Unlock it before deleting the account anyway."). It is for people
signed in to the dashboard: an access key is answered `403`, and its `409` doesn't
offer it. A refusal that a person can override carries `"field":
"leaveRunning"`.

**Permission:** `connections:delete` — organization owners and admins

| Param          | In    | Required | Description                                                          |
| -------------- | ----- | -------- | -------------------------------------------------------------------- |
| `id`           | path  | yes      | Connection ID                                                        |
| `leaveRunning` | query | no       | `true`: delete even with workflows deployed (dashboard sign-in only) |

## Project connections

The Cloudflare accounts a project deploys to: organization accounts it has
**added**, and accounts it **owns** ("This project only" — never listed for the
organization or usable by another project). One of them is the project's
**default**; a workspace deploys to the default unless an account is **set for
that workspace**. Deploy offers only these accounts.

- **Who.** Anyone who can open the project reads them. Adding, connecting,
  removing and choosing defaults need a **project admin** or an organization
  owner or admin (`403` `{ "error": "Only project admins and organization owners can do this" }`).
  An account connected from a project is always its own; accounts for the whole
  organization are connected with `POST /connections` by its owners and admins. Project keys are refused under `/projects/:id`
  (`403`); an organization key uses its `connections` cells.
- **Defaults.** The first account a project gets becomes its default; removing
  the default leaves none, unless one account is left, which becomes it. A
  project with no default can still deploy by naming an account.
- **Existing projects.** The 2026-11 migration added every account that served
  each project, and made its default the account of its latest successful
  deploy (else its only account).
- **A project that moves** to another organization takes its own accounts; the
  old organization's shared accounts stay behind. Deleting a project deletes
  its own accounts.
- Audited as `project_connection.add`, `.create`, `.update`, `.remove`,
  `.default` and `workspace_connection.set`.

### `GET /projects/:id/connections`

The project's accounts and where each workspace deploys.

**Permission:** `connections:read`

```json
{
  "connections": [
    {
      "id": "con_1",
      "provider": "cloudflare",
      "name": "Acme production",
      "accountSuffix": "7f2a",
      "createdByName": "Ama Mensah",
      "scope": "shared",
      "tokenStatus": "active",
      "tokenExpiresAt": null,
      "isDefault": true,
      "available": true,
      "deployments": { "count": 18, "lastAt": "2026-11-01T10:00:00.000Z" },
      "deployedFrom": ["Support"],
      "addedAt": "2026-11-01T09:00:00.000Z"
    }
  ],
  "workspaces": [
    {
      "workspaceId": "ws_1",
      "name": "Sales",
      "connectionId": "con_1",
      "connectionName": "Acme production",
      "source": "default",
      "lastDeployAt": null
    }
  ]
}
```

`scope` is `shared` (an organization account) or `project` (owned).
`available: false` marks a shared account an org admin has since restricted to
other projects: it stays listed but Deploy refuses it. `source` is `override`
(set for the workspace), `default` or `none`. Workspaces are those the reader
can open.

### `GET /projects/:id/connections/available`

The organization's accounts as _Add account_ lists them: `state` is
`added`, `available` or `restricted` (not available to this project);
`restrictedTo` names the projects a restricted one serves that the reader can
see.

**Permission:** `connections:read`

### `GET /projects/:id/connections/summary`

What the project and workspace Settings pages show. Without a query, the
project's default account: `null` while the project has no default it can
deploy with. Credentials are never sent: only the account id's last four
characters. With `?workspaceId=`, only where that workspace deploys (`source`
as in the list above), and no `default`. `404` for a workspace of another
project or one the reader can't open.

**Permission:** `connections:read`

```json
{ "default": { "id": "con_1", "name": "Acme production", "accountSuffix": "7f2a" } }
```

```json
{ "workspace": { "connectionId": "con_2", "connectionName": "Checkout", "source": "override" } }
```

### `POST /projects/:id/connections`

Add organization accounts to the project. Only accounts available to it are
added; ones already added are skipped. `400` when none could be added.

**Permission:** `connections:write` — project admins

```json
{ "connectionIds": ["con_1", "con_2"] }
```

Answers `201` `{ "added": [{ "id", "name" }], "defaultId": "con_1" | null }`
(`defaultId` when the first one became the default).

### `POST /projects/:id/connections/new`

Connect a new Cloudflare account from the project. The token is checked with
Cloudflare first, as on `POST /connections` (same `400`/`502` answers, same
10-per-minute limit).

**Permission:** `connections:write` — project admins

```json
{
  "name": "Checkout staging",
  "accountId": "0123456789abcdef0123456789abcdef",
  "token": "…",
  "makeDefault": true
}
```

The account is always the project's own ("This project only"): an account for
the whole organization is connected with `POST /connections`. Any other field
(such as an old `share`) answers `422`. `makeDefault` (default `true`) makes it
the project's default. Answers `201` `{ "id", "name", "scope": "project", "isDefault" }`.

### `PATCH /projects/:id/connections/:connectionId`

Rename an account the project owns (`{ "name" }`), or replace its token
(`{ "token", "accountId"?, "name"? }`), checked with Cloudflare first. A rename
alone touches no credentials. An `accountId` without a `token`, or a body with
neither `name` nor `token`, answers `422`. A shared account answers `404` — it's
changed on the organization's page. Another `accountId` while a workflow is still
deployed with the account answers `409`, as on `PATCH /connections/:id`, and so
does a token for an account that was written while the token was being checked.
Answers `{ "id", "name", "tokenStatus", "tokenExpiresAt" }`.

**Permission:** `connections:write` — project admins

### `DELETE /projects/:id/connections/:connectionId`

Take an account off the project: an added one leaves the project, an owned one
is **deleted**. Workspaces set to it follow the project default again.
Workflows live on an added account keep running there, but AwaitStep no longer runs them or
manages their runs on it (`409`); they can still be taken down. An owned account a
workflow is still deployed with is kept: `409` naming the workflow (workflows in
other projects are only counted) until they're taken down.

**Permission:** `connections:delete` — project admins

Answers `{ "ok": true, "name", "owned", "wasDefault", "workspacesCleared" }`.

### `PUT /projects/:id/default-connection`

`{ "connectionId": "con_1" }` — make one of the project's accounts its
default. `400` when it isn't one of them.

**Permission:** `connections:write` — project admins

### `PUT /projects/:id/workspaces/:workspaceId/connection`

`{ "connectionId": "con_1" }` sets the workspace's own account;
`{ "connectionId": null }` puts it back on the project default. `404` for a
workspace of another project, `400` for an account that isn't the project's.

**Permission:** `connections:write` — project admins

---

## Environment variables

A variable is set at one of three **levels** — the organization, a project, or
one workspace — and a workflow's `{{global.env.NAME}}` references resolve
against its own workspace, then its project, then the organization: the
closest level wins. Every call is **addressed at a level** in the query, as
`/api-keys`: `?org=` the organization's own variables, `&project=` (or
`?projectId=`) a project's own, `&workspace=` (or `&workspaceId=`) a
workspace's own. For a key, its pin is its address: a project key's calls land
at its project (`&workspace=` names one of its workspaces), a workspace key's
at its workspace. A body naming a project or workspace is `400`.

**Who may.** Anyone who can open the level reads its variables. Setting,
editing and deleting them is for whoever manages the level — org owners and
admins at the organization, project admins at a project, that workspace's
admins at a workspace — and a refusal is `403` with the dashboard's reason
("Only project admins and organization owners can do this", "Only this workspace's
admins can do this"). A level the caller cannot open is `404`. A key acts with
its creator's standing here as everywhere. Masking hides a value from readers,
not from workflows: anyone who may deploy or run a workflow in a workspace
(an Editor) uses every secret that workspace resolves, and a workspace's
admins may override a project's or the organization's value for their
workspace alone.

**One name per level.** A name already set at the addressed level answers
`409` (`"NAME is already set here. Edit it instead"`, with `details[0].path:
"name"`); the same name at another level is another variable. Names match
`^[A-Z][A-Z0-9_]*$`. Secret values are masked as `••••••••` in every read.

**Where a project's or organization's variable applies (`reach`).** A project's
variable reaches every workspace of the project, an organization's every
project of the organization — unless it was set for a list. A body `reach` is
`{ "all": true }` or `{ "ids": [...] }` (workspace ids at a project,
project ids at the organization; 1–50 ids, else `422`); at a workspace it is
`400`. A place that sets its own value of the same name is never reached and
is skipped (named in `skipped`). An id that is not one of the level's own
places is `404`, and nothing is written. Reach only grows: a list can be added
to, or widened to `all`, never narrowed (`422`, and nothing in the request —
not the value either — is saved). A list is saved together with the variable or
not at all.

`reach` limits where a value is **delivered** (deploys, runs, the workspace's
resolved list), not who can read it: anyone who can open the project still reads
a non-secret project variable from the project's own list, whichever workspaces
it reaches. Secrets stay masked.

### `GET /env-vars`

The addressed level's own rows, newest first, paginated. An organization's
rows carry `overriddenIn`: how many projects the caller can open set the same
name themselves, in the project or one of its workspaces, and `reach`:
`{ all, places: [{ id, slug, name }], blocked: [ids] }` — the projects it is
listed for (when `all` is false) and the projects that set their own value.

**Permission:** `resources:read` (organization keys) · `variables:read` (project and workspace keys)

```json
{
  "data": [
    {
      "id": "env_...",
      "level": "organization",
      "organizationId": "org_...",
      "projectId": null,
      "workspaceId": null,
      "name": "REGION",
      "value": "eu",
      "isSecret": false,
      "overriddenIn": 1,
      "reach": { "all": true, "places": [], "blocked": [] },
      "createdBy": "usr_...",
      "createdAt": "…",
      "updatedAt": "…"
    }
  ],
  "nextCursor": null
}
```

### `GET /env-vars/resolved`

The level's resolved view, not paginated. Addressed at a **project**
(`&project=`): each name once, the project's own value over the org's, with
`setAt` (`{ level, id, name }`) and `overriddenIn` — the workspaces the caller
can open that set their own value, as `{ id, slug, name, colour }` chips; the
project's own rows first, then the org's, by name. The project's own rows
carry `reach` (`{ all, places, blocked }` over its workspaces; `null` on an
inherited organization row), and an organization row the project is not
listed for is not shown. Addressed at a
**workspace** (`&workspace=`): each name once, the closest level winning, with
`source` (`{ level, id, name }`) and `overrides` (`"project"`,
`"organization"` or `null`); the workspace's rows first, then the project's,
then the org's. Addressed at the organization alone: `400`.

**Permission:** `resources:read` (organization keys — which can address no project: `400` with no address, `403` naming one) · `variables:read` (project and workspace keys)

### `POST /env-vars`

Set a variable at the addressed level.

**Permission:** `resources:write` (organization keys) · `variables:write` (project and workspace keys)

```json
{
  "name": "MY_VAR",
  "value": "my-value",
  "isSecret": false,
  "reach": { "ids": ["ws_..."] }
}
```

`reach` is optional (default: every place). Answers `201` with the row, its
`level` and `skipped` — the listed ids it does not reach because they set
their own value; `409` when the name is already
set at that level, or when every listed place was skipped (nothing is saved,
`skipped` names them); `404` when the level cannot be opened.

### `PATCH /env-vars/:id`

Update a variable's name, value, or secret flag. The row must sit at the
addressed level: an org-wide row addressed at a project, or a workspace's row
addressed at its project, is `404`. Making a secret variable non-secret
requires a new `value` in the same request — a stored secret never becomes
readable — otherwise the request answers `422` (`details[0].path: "value"`).
A rename into a name already set at the level is `409`. A `reach` widens where
it applies (see above) and the answer carries `skipped`; it is `422` when it
would narrow a variable that applies everywhere. The new value applies to every
place the variable reaches, in this one request.

**Permission:** `resources:write` (organization keys) · `variables:write` (project and workspace keys)

| Param | In   | Required | Description             |
| ----- | ---- | -------- | ----------------------- |
| `id`  | path | yes      | Environment variable ID |

```json
{
  "value": "new-value",
  "reach": { "ids": ["ws_..."] }
}
```

### `DELETE /env-vars/:id`

Delete a variable at the addressed level (`404` when it is not there).

**Permission:** `resources:delete` (organization keys) · `variables:delete` (project and workspace keys)

| Param | In   | Required | Description             |
| ----- | ---- | -------- | ----------------------- |
| `id`  | path | yes      | Environment variable ID |

---

## Providers

`GET /api/providers` lists the deploy providers this build can target and what each supports: handler kinds (`fetch`, `scheduled`, `queue`), the queue-name rule, binding kinds and their labels, the deployment-config field that holds cron expressions, and the run URL template. The dashboard reads it instead of hardcoding a provider's nouns.

The response is session-only; access keys cannot list providers.

```json
{
  "providers": [
    {
      "id": "cloudflare",
      "label": "Cloudflare",
      "handlerKinds": ["fetch", "scheduled", "queue"],
      "queueNamePattern": "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$",
      "importSchemes": ["cloudflare", "workerd"],
      "bindingKinds": ["kv", "d1", "r2", "queue", "service", "ai"],
      "bindingKindLabels": { "kv": "KV namespace" },
      "scheduleConfigKey": "cronTriggers"
    }
  ]
}
```

## Nodes

Node listings merge the organization's installed marketplace nodes into the
registry. The organization comes from the caller — an access key's own, or a
session's `organizationId` query parameter (membership checked; `404` for an
organization the caller is not in). A session that omits it gets the public
registry without any installs. `GET /nodes/:nodeId` resolves against the same
merged set, so installed nodes are found individually too.

### `GET /nodes`

List all available node definitions from the registry.

**Permission:** `resources:read` (project and workspace keys: `workflows:read`)

### `GET /nodes/templates`

Get node template resolver data.

**Permission:** `resources:read` (project and workspace keys: `workflows:read`)

### `GET /nodes/:nodeId`

Get a single node definition.

**Permission:** `resources:read` (project and workspace keys: `workflows:read`)

| Param    | In   | Required | Description  |
| -------- | ---- | -------- | ------------ |
| `nodeId` | path | yes      | Node type ID |

### `GET /node-catalog`

One short line per node the caller may place: the same merged set as `GET
/nodes`, without each node's settings and output schemas. Read a node in full
with `GET /nodes/:nodeId`.

**Permission:** `resources:read` (project and workspace keys: `workflows:read`)

```json
[
  {
    "id": "http_request",
    "name": "HTTP Request",
    "version": "1.0.0",
    "category": "HTTP",
    "description": "Make an HTTP API call. …"
  }
]
```

### `GET /workflows/:workflowId/custom-nodes`

The Library custom nodes this workflow can place: its workspace's and its
project's nodes that have a published version, each at its latest version.
Unpublished nodes and other workspaces' nodes are never listed. A workspace
access key gets its workspace's own nodes only, not the project's, as on every
Library route. `GET /nodes` stays organization-wide and does not include them.

**Permission:** `workflows:read` and `library:read`

Returns `[{ itemId, owner: "workspace" | "project", version, definition }]`.
`definition` is the version's `node.json` with its defaults filled in, its
`id` set to `custom:<itemId>` (the node type a workflow's IR uses), and
`icon`, when the node has an `icon.svg`, as a `data:image/svg+xml;base64,` URL.
A version whose `node.json` no longer parses is left out.

### `GET /workflows/:workflowId/custom-nodes/templates`

The templates of the custom nodes named in `types`, by node type, in the
shape `GET /nodes/templates` uses:
`{ "custom:<itemId>": { "cloudflare": "<template.ts>" } }`. Only nodes the
listing above would return come back; anything else named is left out.

**Permission:** `workflows:read` and `library:read`

| Param        | In    | Required | Description                                                             |
| ------------ | ----- | -------- | ----------------------------------------------------------------------- |
| `workflowId` | path  | yes      | Workflow ID                                                             |
| `types`      | query | no       | Comma-separated `custom:<itemId>` types, at most 100; none returns `{}` |

More than 100 types returns `400`.

---

## Test Sessions

Run a workflow before deploying it. A session is a disposable worker —
a Sandbox container on a Cloudflare Workers install, a child process otherwise — running
`wrangler dev` over the same bundle a deploy would ship. Nothing is deployed
and no provider credentials are involved.

Sessions are **personal**, so every endpoint is scoped to the user
who started one: another member of the same project gets `404`, the same as
for a session that does not exist. Starting one takes the Editor role where
the workflow sits, and so does every later request: someone who loses it, or
leaves the workspace, gets `404` too (an open stream ends within a minute).
They can still stop their own session. They are also **time-boxed** — an idle
window, a hard lifetime, and a cap on how many a user may hold at once — and
a request that arrives after a cut-off stops the session rather than serving
it, answering `410`.

Test runs are never recorded as workflow runs: they have no deployment and
must not appear in run history or per-step telemetry.

When a deployment cannot run sessions at all, every endpoint answers `501`;
when an operator has switched them off, a start answers `503`. Both say so
rather than pretending the route does not exist.

### `POST /workflows/:workflowId/test-sessions`

Starts a session, or returns the one this user already has for the workflow
(`reused: true`, status `200`) — a second click asks for the session you have,
not an error about it. A live session is returned only while it runs what
would be built now (the same version, project files, Library versions,
variables and dependencies); otherwise it is stopped and a new one starts
(`reused: false`, status `201`).

**Permission:** `workflows:run`, for an Editor or Admin of the workflow's
workspace: a test runs the saved code with the workspace's secrets, and its
logs show what that code prints.

| Param        | In    | Required | Description                                                                                                                                                                                                                                                                                                           |
| ------------ | ----- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workflowId` | path  | yes      | Workflow ID                                                                                                                                                                                                                                                                                                           |
| `stopOthers` | query | no       | `true` stops your other sessions that are in the way (least recently used first) instead of answering `409`; a start the project quota or the instance capacity would refuse anyway stops nothing. The dashboard's Start sends it; an access key gets `403` (stop a session with `DELETE /test-sessions/:sessionId`). |

Returns `201` with `{ session, reused: false }`. A session reports its `id`,
`workflowId`, `versionId`, `runtime`, `status`, `error` and clocks; the
container and process behind it are not part of the response.
`capabilities` says what the session's runner can do beyond a run's status and
send-event: `{ steps, terminate, schedules }`. All are `true` on a self-hosted
install (local and container test sessions alike); a custom runner may report
`false`.

`schedules` is `null` when the session's code has no Trigger node schedules;
otherwise `{ running, upcoming }`: whether Start schedule is on, and the next
fires (ISO, at most ten; empty while off). Read the session again once they
have passed. A new session starts with schedules off.

A session also reports `files`: the project files it was built from, as
`{ "<path>": "<content hash>" }` (at most 100 entries), or `null` for a session
started before manifests were stored. Compare it with the hashes from
`GET /workflows/:workflowId/source` to tell whether files were saved, deleted
or added since the session started.

And `graphHash`: the hash of the saved graph it was built from (`null` for a
session started before it was recorded). Compare it with `graphHash` from
`GET /workflows/:workflowId/full`: a save onto an undeployed version keeps the
version's id and changes this.

And `callsNotRun`: the steps that call another workflow or function, as
`{ steps, count }` (the names of the first three, and how many there are).
Those calls don't run in a test session, even if the step shows as complete.
A step also counts when its own code calls `flow.startWorkflow`,
`flow.awaitWorkflow` or `flow.callScript`. `null` when no step makes such a
call, or when a custom runner does run them.

A Hyperdrive binding has nothing to stand in for it in a session, so the session
connects straight to a database set for that binding (its test database). A
start without one answers `422`, naming each binding that has none, and starts
nothing. The dashboard sets it, under Bindings on the canvas:
`PUT /workflows/:workflowId/test-databases/:binding` with
`{ "connectionString": "postgres://…" }`, and `DELETE` on the same path. Both are
session only (an access key gets `403`), need the workspace's Editor role and
answer `204`. The connection string is stored encrypted and no endpoint
returns it.

Refusals: `400` no saved version to run, `422` a binding has no test database, `409` the user already has a session
running (stop it first, or sign in and pass `stopOthers=true`; a key counts as the person who made it), another start
overlapped (start again) or the session was stopped while starting, `429` the instance's capacity or the project's quota, or no container
could be started for the session (with `Retry-After`), `503`
sessions switched off, `502` the worker could not start (the message carries the
worker's own output), `504` the start took longer than the start timeout.

### `GET /workflows/:workflowId/test-sessions`

The live session for this user and workflow, or `{ session: null }`. The session
includes `files` as described above.

**Permission:** `workflows:read`

### `POST /test-sessions/:sessionId/trigger`

Invokes the session's `fetch` handler, the way a deployed worker would be
invoked. Body: `{ "payload": { ... } }`, under 100 KB. Returns the worker's
own `{ status, body }`.

One trigger a second per user: a faster one answers `429` "Too many
requests. Try again within a second." Only triggers that went through count,
so a refused one doesn't hold the next one back.

**Permission:** `workflows:run`

### `GET /test-sessions/:sessionId/stream`

Server-sent events for one session. `logs` carries `{ entries, cursor }`;
pass the cursor back as `after` to continue where you left off — it is opaque
and must not be parsed. `instance` carries the run named by `instanceId`,
when given, and is sent only when it changes: the runner's status answer
(`status`, `output`, `error`) and, where the runner keeps them (the session's
`capabilities.steps`), `steps` in the run page's step shape, with each step's
attempts, error and output (cut at 8 KB, `outputTruncated: true`).
`stepsIncomplete: true` means earlier steps of that run were not kept. Once
the run has finished the stream stops reading it. `closed` ends the
stream and carries `{ final, reason }`: `final: true` means the session itself
is over and reconnecting would only return `410`; `final: false` means the
stream reached its own five-minute limit and the client should reconnect from
its cursor. Act on `final`, not on the wording.

Holding the stream open counts as using the session (marked at most once a
minute), so a run is never reaped mid-flight.

**Permission:** `workflows:read`

| Param        | In    | Required | Description                       |
| ------------ | ----- | -------- | --------------------------------- |
| `sessionId`  | path  | yes      | Session ID                        |
| `after`      | query | no       | Cursor from the last `logs` event |
| `instanceId` | query | no       | Also stream this run's status     |

### `GET /test-sessions/:sessionId/instances/:instanceId`

One run of the session as JSON, for a client that can't hold the stream open:
`{ instance, settled }`. `instance` is what the stream's `instance` event
carries (the runner's `status`, `output` and `error`, with `steps` where the
runner keeps them). `settled` is `true` once the status is final
(`complete`, `errored`, `terminated`) and no step still reads as running or
waiting. `404` for a run the session did not start. Reading writes nothing:
it does not keep the session alive.

**Permission:** `workflows:read`

| Param        | In   | Required | Description               |
| ------------ | ---- | -------- | ------------------------- |
| `sessionId`  | path | yes      | Session ID                |
| `instanceId` | path | yes      | The run, from the trigger |

### `GET /test-sessions/:sessionId/logs`

The session's logs as JSON: `{ entries, cursor }`, the entries after `after`.
Without `after`, everything so far; read just before a trigger, its `cursor`
is where that run's logs start; `at=end` sends only that cursor. The cursor is
opaque. Reading writes nothing. Both reads take 120 a minute per user.

**Permission:** `workflows:read`

| Param       | In    | Required | Description                        |
| ----------- | ----- | -------- | ---------------------------------- |
| `sessionId` | path  | yes      | Session ID                         |
| `after`     | query | no       | Cursor from the last read          |
| `at`        | query | no       | `end`: only the cursor, no entries |

### `POST /test-sessions/:sessionId/instances/:instanceId/events`

Sends an event to a run this session started, as a deployed workflow's
send-event request does: a Wait for Event step waiting for `type` takes it.
Body: `{ "type": "approval", "payload": { ... } }`, the payload under 100 KB.
Returns the runner's `{ status, body }`.

Refusals: `422` an instance id or event type AwaitStep does not take (up to
100 letters, digits, `-` or `_`), `400` the workflow has no Wait for Event step,
`409` the graph was saved since the session started (restart it to send events),
or the run takes no more events, `404` no such run in this session, `429` the write
rate limit (shared with your other writes).

**Permission:** `workflows:run`

### `POST /test-sessions/:sessionId/instances/:instanceId/terminate`

Ends one run this session started; the session stays up. `501` when the
session's runner cannot end one run (`capabilities.terminate` is `false`):
stop the session instead. `409` the run has already ended, `404` no such run
in this session, `429` the write rate limit.

**Permission:** `workflows:run`

### `POST /test-sessions/:sessionId/schedules`

Start schedule: the session fires its Trigger node schedules at their cron
times, each in its own timezone and with its own params, as a deploy would,
until Stop schedule or the session ends. What fires is what the session was
built with; the request has no body. Returns `{ session }` with `schedules`
running and its upcoming fires. Starting again starts over: one set of fires
runs at a time, however many Starts arrive.

Refusals: `409` the session's code has no schedules (save one on the Trigger
node and start a new session), or none fires within a session's longest life; `404` /
`410` as for trigger; `501` the session's runner can't run schedules
(`capabilities.schedules` is `false`); `429` the write rate limit.

**Permission:** `workflows:run`

### `DELETE /test-sessions/:sessionId/schedules`

Stop schedule: no more fires; the session stays up. Stopping when nothing
runs is not an error. Returns `{ session }`.

**Permission:** `workflows:run`

### `DELETE /test-sessions/:sessionId`

Stops the worker and closes the session. Stopping one that has already
stopped is not an error — the container may still exist even when the record
says otherwise. It works for the session's owner even after they lose the Editor
role.

**Permission:** `workflows:run`

## Marketplace

Installing, uninstalling and updating nodes are organization-level actions: a
project-scoped access key answers `403`.

### `GET /marketplace`

Get the full marketplace catalog with installation status for the current organization.

**Permission:** `resources:read` (project and workspace keys: `workflows:read`)

Each entry is the registry's (`id`, `name`, `description`, `category`, `tags`,
`author`, `latest`, `versions`, …) plus `installed`, `installedVersion` and
`usage`: how many of the organization's workflows use the node in their
current version (`null` when not installed; drafts saved after the current
version don't count), and `inRegistry`. A node still installed that the registry
no longer lists comes last with `inRegistry: false`, its name, category and
description from its installed bundle, and `latest` = its installed version, so
it can still be uninstalled. `503` when the instance has no node registry
configured.

Beside `nodes`, `chosenRegistry` names a registry chosen while running (on a
self-hosted install, by an instance owner: `"nodes.acme.com/registry"`), or is
`null` for the one the install is configured with. The page says so above the nodes, since installing one runs
its code.

### `GET /marketplace/:nodeId`

Get details for a specific marketplace node, including available versions and installation status.

**Permission:** `resources:read` (project and workspace keys: `workflows:read`)

| Param    | In   | Required | Description                                  |
| -------- | ---- | -------- | -------------------------------------------- |
| `nodeId` | path | yes      | Node ID (alphanumeric, hyphens, underscores) |

### `GET /marketplace/installed`

List installed marketplace nodes for the current organization.

**Permission:** `resources:read` (project and workspace keys: `workflows:read`)

| Param    | In    | Required | Description                        |
| -------- | ----- | -------- | ---------------------------------- |
| `cursor` | query | no       | Pagination cursor                  |
| `limit`  | query | no       | Items per page (1–100, default 50) |

### `POST /marketplace/install`

Install a node from the marketplace.

**Permission:** `resources:write`

Only the organization's owners and admins change its installed nodes (a key acts as its creator, who must be one); anyone else gets `403 { "error": "Only organization owners and admins can do this" }`.

```json
{
  "nodeId": "stripe",
  "version": "1.0.0"
}
```

`version` is optional — defaults to the latest available version.

Answers `201` with the install as `GET /marketplace/installed` lists it:
`{ id, nodeId, version, installedBy, installedAt, updatedAt }`. The node's
bundle is not part of the answer.

### `POST /marketplace/uninstall`

Uninstall a previously installed node.

**Permission:** `resources:delete`

Only the organization's owners and admins change its installed nodes (a key acts as its creator, who must be one); anyone else gets `403 { "error": "Only organization owners and admins can do this" }`.

```json
{
  "nodeId": "stripe"
}
```

### `POST /marketplace/update`

Update an installed node to a newer version.

**Permission:** `resources:write`

Only the organization's owners and admins change its installed nodes (a key acts as its creator, who must be one); anyone else gets `403 { "error": "Only organization owners and admins can do this" }`.

```json
{
  "nodeId": "stripe",
  "version": "1.1.0"
}
```

`version` is optional — defaults to the latest available version.

Answers the install with its new `version`, in the same shape as an install.

## Assistant providers

The model providers the organization's [Assistant](#session-only-endpoints) can use. Connecting one, changing it, and removing it handle its key and are done by a person in the dashboard, under Settings, Assistant.

Only the organization's owners and admins read and switch them (a key acts as its creator, who must be one); anyone else gets `403 { "error": "Only organization owners and admins can do this" }`. Project and workspace keys get `403`. `404` when the instance has the Assistant switched off.

### `GET /assistant-providers`

**Permission:** `resources:read`

```json
{
  "data": [
    {
      "id": "k3J…",
      "name": "Anthropic 2",
      "provider": "Anthropic",
      "models": ["claude-opus-5-6"],
      "off": false
    }
  ]
}
```

The first connected first. The same provider can be there more than once, each under its own `name`. Nothing about the provider's key is part of the answer.

### `PATCH /assistant-providers/:id`

Turn a provider on or off. Its key and models are kept. An answer being written with it stops. With every provider off, nobody in the organization can use the Assistant.

**Permission:** `resources:write`. An organization key that already has this cell can do this too.

```json
{ "off": true }
```

Answers `200` with `{ "id", "off" }`; `404` when there is no such provider.

---

## Audit log

Who changed what in an organization, newest first, kept for **90 days**.
Each sensitive operation writes one event after it succeeds (a refused or
failed request writes none, except the deletions the deletion lock blocked
and failed token checks). An event's words are written when it happens:
renaming or deleting what it names later does not change it. Variable
values, credentials and key secrets are never recorded. Deleting the
organization leaves its events to the 90-day purge.

### `GET /audit-events`

Organization-scoped (`?org=<slug>` or `?organizationId=<id>`). Org owners
and admins only (`403` for anyone else); an access key reads it as its
creator, who must still be one.

**Permission:** `audit:read` (organization keys only; project and workspace keys are refused for their level)

| Param    | In    | Required | Description                                                                                                                                   |
| -------- | ----- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `level`  | query | no       | `organization`, `project` or `workspace`                                                                                                      |
| `period` | query | no       | `24h`, `7d` (default), `30d` or `90d`                                                                                                         |
| `search` | query | no       | Up to 200 characters; matches the actor, action and target, ignoring case (ASCII letters only on SQLite and D1). `%` and `_` match themselves |
| `cursor` | query | no       | From the previous page's `nextCursor`                                                                                                         |
| `limit`  | query | no       | 1–100, default 50                                                                                                                             |

Response:

```json
{
  "data": [
    {
      "id": "Vn3…",
      "at": "2026-10-30T09:12:44.120Z",
      "kind": "danger",
      "event": "workspace.delete.blocked",
      "actor": "Tom Becker",
      "actorType": "user",
      "actorId": "usr_…",
      "actorEmail": "tom@acme.test",
      "action": "tried to delete the workspace",
      "target": "IT",
      "detail": "Blocked by the deletion lock · Dashboard · 81.2.69.x",
      "ip": "81.2.69.x",
      "scope": { "level": "project", "name": "Project 101" }
    }
  ],
  "nextCursor": null,
  "total": 1
}
```

`total` counts every event the filter matches, on every page. `actor` is a
person's name, or a key's name when `actorType` is `key` (its detail then
says which key: `Project access key ask_Kq3V…a71d`). Names are their owners' to
choose, so `actorId` (a user or key id) and `actorEmail` (a person's address
when they acted, null for a key) say who it was. Names and other chosen text
are kept without control or direction-override characters, at most 200
characters. `ip` is the caller's
address cut to its `/24` (IPv4, `81.2.69.x`) or `/48` (IPv6) — the full
address is never stored. `scope` names the place as it is now
(`"Deleted project"` once it is gone); `colour` is set for workspace events.

| Kind     | Events                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `danger` | `project.delete`, `project.delete.blocked`, `project.move.out`, `project.move.in` (a move is logged in both organizations), `project.move.blocked`, `workspace.delete`, `workspace.delete.blocked`, `workflow.delete`, `workflow.delete.blocked`, `workflow.takedown`, `workflow.takedown.forgotten`, `workflow.takedown.blocked`, `version.delete`, `account.delete` (in each organization the person was in, just before) |
| `key`    | `api_key.create`, `api_key.update`, `api_key.regenerate`, `api_key.revoke`, `connection.create`, `connection.update`, `connection.delete`, `variable.create`, `variable.update`, `variable.delete`                                                                                                                                                                                                                          |
| `access` | `member.join`, `organization.update`, `workflow.move`, `invitation.create`, `invitation.cancel`, `member.access`, `member.remove`, `project_member.add`, `workspace_member.add`, `workspace_member.role`, `workspace_member.remove`, `access_request.approve`, `access_request.decline`, `workflow.share`, `workflow.unshare`, `member.leave`                                                                               |
| `deploy` | `workflow.deploy`, `workflow.deploy_cancel`, `version.revert`, `node.install`, `node.update`, `node.uninstall`                                                                                                                                                                                                                                                                                                              |
| `lock`   | `project.lock`, `project.unlock`, `workspace.lock`, `workspace.unlock` (only when the lock actually changes)                                                                                                                                                                                                                                                                                                                |
| `auth`   | `signin`, `account.method_connect`, `account.method_disconnect`, `session.revoke`, `account.export`, `account.authenticator_on`, `account.authenticator_off`, `account.passkey_add`, `account.passkey_remove` (each once in every organization the person belongs to), `connection.verify.failed`, `connection.verify.locked`                                                                                               |

Not recorded: creating or editing projects, workspaces and workflows, file
and graph edits, runs, test sessions, reads, and refused requests.

---

## Session-Only Endpoints

These endpoints require session authentication and are **not accessible via
access key**: keys never manage keys.

### `GET /api-keys`

The keys of one level, addressed by its slugs. `?org=` lists the organization's own keys **and its multi-project keys** (a project-level key that reaches more than one project lives at the org), paged as `data`/`nextCursor`. `?org=&project=` lists the project's `own` keys (the single-project keys that live there) and the keys `reaching` it (multi-project keys with a live slice there, and the org's keys), with `workspaceCounts` (live keys per workspace the caller can open). `?org=&project=&workspace=` lists the workspace's `own` keys and the keys `reaching` it. Revoked keys never return. Each key carries `level`, `permissions` (the grid), `keyPrefix` and `keySuffix`, `createdBy` and `createdByName`, `expiresAt`, `lastUsedAt` (noted once every five minutes while the key is in use, so it can run that far behind), and its scope set: `projects` (a project-level key) or `workspaces` (a workspace-level key) — each entry the place and its own `revokedAt`, so a page shows which slices are live.

| Param    | In    | Required | Description                         |
| -------- | ----- | -------- | ----------------------------------- |
| `cursor` | query | no       | Pagination cursor (org and project) |
| `limit`  | query | no       | Items per page (1–100, default 50)  |

### `POST /api-keys`

Mint one key (one secret) at the addressed home level — `?org=` by an org owner or admin, `?org=&project=` by a project admin, `?org=&project=&workspace=` by a workspace admin (`403` with the reason otherwise). `permissions` is the grid, only cells the key's `level` offers (`422` naming any other), at least one (`422`); `expiresAt` is optional and must be in the future (`422`).

The key reaches a **set** of scopes, sized by where it is minted:

- `level: "organization"` at `?org=` — the whole organization.
- `level: "project"` — at `?org=&project=` the addressed project alone; at `?org=` a set named by `projectIds` (one, or several), all of that organization.
- `level: "workspace"` — at `&workspace=` the addressed workspace alone; at `?org=&project=` a set named by `workspaceIds` (one, or several), all of that project.

A set names at most 100 projects or workspaces (`422` past that).

All-or-nothing: if any scope is outside the organization, or one the caller cannot open, the whole mint answers `403` — no partial key. The answer is the key as `GET` lists it — `level`, `permissions`, `keyPrefix`/`keySuffix`, `createdBy`/`createdByName`, and its `projects` or `workspaces` scope set — plus the secret, once, as `key`.

```json
{
  "name": "CI deploys",
  "level": "project",
  "projectIds": ["proj_a1b2", "proj_c3d4"],
  "permissions": { "workflows": ["read", "deploy", "run"], "runs": ["read"] },
  "expiresAt": "2026-12-31T00:00:00Z"
}
```

Keys never mint keys: this endpoint takes a session. Keys minted before this
by an organization key keep their `parentKeyId` and still stop working
(`401`) when that key is revoked or expires.

### `PATCH /api-keys/:id`

Changes what a working key may do and when it expires. The key itself, its name and the places it reaches stay the same. Addressed at the key's home, like `DELETE /api-keys/:id`, by the people who may create keys there. A key not homed at the address, a revoked key and an agent app's access are `404`.

| Field         | Required | Description                                                                               |
| ------------- | -------- | ----------------------------------------------------------------------------------------- |
| `permissions` | no       | The whole new grid, checked as for `POST /api-keys`; left out, it stays                   |
| `expiresAt`   | no       | A time in the future, or `null` for never; left out, it stays                             |
| `seen`        | yes      | `{ permissions, expiresAt }` as the key was listed: the change is made only on that state |

Send `permissions`, `expiresAt` or both (`422` otherwise). Answers `{ "id": "…" }`, or:

- `409` when the key no longer matches `seen`, or has expired: an expired key is regenerated instead;
- `403` when the person who created the key can no longer open every place it reaches, or when someone else adds a permission. Only the person who created the key can add permissions.

Both this and regenerating answer `409` when a project the key reaches moved to another organization.

### `POST /api-keys/:id/regenerate`

Gives the key a new secret and answers it once, as `key`, with the key's `id`, `name`, `level` and `permissions`. The old secret stops working at once (`401`), and so do any keys it made before keys lost that right. The name, the permissions and the places it reaches stay the same. Same address and people as `PATCH /api-keys/:id`; works on an expired key too.

The key belongs to the caller from then on: it becomes their `createdBy`, and the key ends when they lose access. A caller who can't open every place the key reaches gets `403`. It counts against the limit for creating keys.

| Field       | Required        | Description                                                                                                    |
| ----------- | --------------- | -------------------------------------------------------------------------------------------------------------- |
| `seen`      | yes             | The key as listed, `<keyPrefix>…<keySuffix>`: `409` when its secret was replaced since                         |
| `expiresAt` | when it expired | A time in the future, or `null` for never. Left out, a working key keeps its expiry (`422` for an expired one) |

### `DELETE /api-keys/:id`

The **whole-key kill-switch**: revoke the key for every scope at once, by its owner, from the key's home — `?org=` for an organization key or a multi-project key, `?org=&project=` for a key that lives at that project, `?org=&project=&workspace=` for one that lives at that workspace. A key not homed at the address is `404` (use `DELETE /api-keys/:id/scope` to drop a reaching key's slice there instead).

### `DELETE /api-keys/:id/scope`

**Per-consumer revoke**: the addressed project (`?org=&project=`) or workspace (`?org=&project=&workspace=`) drops its own slice of a shared key, without touching the others. When it is the key's last live slice, the key is stamped dead too. By that place's admins; a key that does not reach it is `404`.

### Connect a Cloudflare account (OAuth)

These only exist when the instance has a Cloudflare OAuth client configured, and they only
work with a session: an access key is refused (`403`). `GET /oauth/cloudflare/status` always
answers `{ "enabled": boolean }`.

#### `POST /oauth/cloudflare/start`

Records a pending authorization (10 minutes) and answers
`{ "url": "<Cloudflare's authorize URL>" }`, where the page sends the browser.
It's a `POST` so a link or another site can't start one with your session; from another
site it is `403` `Cross-origin request refused`. It counts as a write (30 a minute).

| Field         | Required | Description                                                  |
| ------------- | -------- | ------------------------------------------------------------ |
| `org`         | yes      | The organization's slug                                      |
| `project`     | no       | A project's slug: the account becomes the project's own      |
| `workspace`   | no       | A workspace's slug (needs `project`): it becomes its default |
| `workspaceId` | no       | The same, by id                                              |
| `connection`  | no       | An OAuth connection to re-authorize in place                 |

Answers:

- `403` if you can't manage that organization's or project's settings;
- `404` for a place, or a connection, you can't reach;
- `400` for a workspace without its project, or a connection that uses an API token;
- `422` without `org`, or with a field that is empty or not a string;
- `429` once 5 of yours, 50 of the organization's or 500 on the instance are pending.

#### `GET /oauth/cloudflare/callback`

Where Cloudflare sends the browser back. It saves the account, then redirects to the
Connections page the flow started from (the organization's, or the project's), with the
result as the query (`oauth=ok|denied|error`, `account`, `connected`, `reason`). An
instance that hides the Connections pages names another page instead (the extensions
package's `oauthReturnPath`, such as `/{org}/integrations`). An expired or
unknown `state` gets a short HTML page.

### Instance settings (self-hosted)

The rules of a self-hosted install, for its **instance owners**: the oldest
account on the install (or the addresses in `INSTANCE_OWNER_EMAIL`), and
anyone an owner adds. They are the `instance` extension's routes, under
`/ext/instance`, with a session. No `?org=`. Anyone else gets `403`
`{ "error": "Only instance owners can do this" }` (but `GET /ext/instance/me` and `GET /ext/instance/owner-missing`);
a hosted instance has none of these routes (`404`). The five writes
ask to [confirm it's you](#your-account) first and allow 30 a minute.

Every change here, and every new owner (by invite, by `INSTANCE_OWNER_EMAIL`,
or as the install's first account), is written to the audit log of every
organization on the install, with the owner as the actor. These entries are
written even with `auditLog` off.

#### `GET /ext/instance/me`

Any signed-in person, before a required second step too: `{ "owner": true }` when they own the install.

#### `GET /ext/instance/owner-missing`

Any signed-in person: `{ "ownerMissing": true }` while `INSTANCE_OWNER_EMAIL` is set and no account owns the install yet. It never includes the address.

#### `GET /ext/instance/settings`

```json
{
  "signups": "open",
  "allowedDomains": ["acme.com"],
  "orgCreation": "anyone",
  "requireSecondStep": false,
  "owners": 1,
  "signInMethods": { "github": true, "google": false, "emailLink": true }
}
```

`owners` is how many owners there are. `signInMethods` is read from the
environment and can't be changed here.

#### `GET /ext/instance/features`

```json
{
  "disabledFeatures": ["docs"],
  "auditLog": true,
  "registryUrl": null,
  "owners": 1,
  "lockedSwitches": {
    "landing": { "reason": "Switched off in this install’s configuration", "on": false }
  },
  "defaultRegistryUrl": "https://raw.githubusercontent.com/awaitstep/awaitstep/main/registry",
  "nodeLimit": null,
  "defaultNodeLimit": 100
}
```

`registryUrl` is the node registry an owner chose, or `null` for the one the
install is configured with (`defaultRegistryUrl`, from `REGISTRY_URL`).
`nodeLimit` is the most nodes a workflow or function may hold, or `null` for
the configured limit (`defaultNodeLimit`, from `WORKFLOW_NODE_LIMIT`, else 100).
`lockedSwitches` names the feature
switches that can't be changed, with the reason and where each is held:
`on: false` for one the install's configuration turned off, `on: true` for
`connections.apiTokens` while there is no Cloudflare OAuth (a pasted token is
then the only way to connect, so a saved "off" doesn't apply).

#### `PATCH /ext/instance/settings`

Any of the fields below; only the ones sent change. Unknown fields are `400`.

```json
{
  "signups": "invited",
  "allowedDomains": ["acme.com", "acme.dev"],
  "orgCreation": "owners",
  "requireSecondStep": true,
  "disabledFeatures": ["playground"],
  "auditLog": false,
  "registryUrl": "https://nodes.acme.com/registry",
  "nodeLimit": 150,
  "setupDone": true
}
```

- `signups: "invited"`: only an address with an open invitation can create an
  account. Existing accounts sign in as before.
- `allowedDomains` (up to 50): only these addresses can sign up or sign in.
  Empty allows any. Owners can always sign in. Inviting an address outside
  the list is refused (`422`). A value that isn't a domain is
  `400` with the reason. A sign-in link asked for an address these rules
  keep out gets the same `200` as any other and no mail, so the page can't
  be used to learn which addresses have accounts or owner rights. GitHub and
  Google sign-ins still say why they were refused.
- `orgCreation: "owners"`: only instance owners create organizations.
- `requireSecondStep`: turning it on is `400` while the owner saving has no
  passkey or authenticator app of their own. Once on, a signed-in person with no passkey or authenticator app
  gets `403` `{ "error": "…", "code": "SECOND_STEP_SETUP_REQUIRED" }` from
  everything but `/account`, `/scope`, `/me/*` and `/ext/instance/me` until they add one, and the
  same from `/api/auth/organization/*` (all but `/list`). Access keys are not
  affected.
- `disabledFeatures`: any of `playground`, `connections.apiTokens`, `docs`,
  `landing`, `assistant`. `connections.apiTokens` can only be switched off when Cloudflare
  OAuth is configured (`400` otherwise).
- `auditLog: false` stops writing audit events in every organization; past
  ones stay readable. Instance changes are still written (see above), and so
  are failed token checks, which the lockout counts but the log doesn't show.
- `registryUrl`: where the Marketplace reads nodes from, at once. `https`
  only, with no port, credentials, query or fragment, and not a private,
  loopback or local host (`400` with the reason). Redirects from it are refused.
  `null` goes back to `REGISTRY_URL`.
- `nodeLimit`: the most nodes a workflow or function may hold, in every
  organization, a whole number from 50 to 300 (`400` with
  `"field": "nodeLimit"` otherwise). `null` goes back to the configured limit.
  Workflows already over a lower value keep saving while they add no nodes.
- `setupDone: true` marks first-run setup as done; it can't be undone.

Answers `{ "ok": true }`. Other API processes follow within 30 seconds.

#### `GET /ext/instance/platform`

What the Cloudflare Workers this install deploys record when a workflow's own
deploy settings say nothing (Instance settings → Platform settings):

```json
{
  "cloudflare": {
    "logging": {
      "logs": true,
      "traces": true,
      "keepLogs": false,
      "keepTraces": false,
      "invocationLogs": true
    }
  }
}
```

Until an owner saves it, this is the built-in default shown above: logs and
traces on, neither kept in the Cloudflare dashboard (where Cloudflare charges
for them), one event per request.

#### `PATCH /ext/instance/platform`

All five switches, every time; a switch left out, one that isn't `true` or
`false`, or an unknown field is `400`.

```json
{
  "cloudflare": {
    "logging": {
      "logs": true,
      "traces": true,
      "keepLogs": true,
      "keepTraces": false,
      "invocationLogs": false
    }
  }
}
```

It applies to each workflow's next deploy; Workers already live are left alone.
Saving the built-in values goes back to the built-in default. Answers
`{ "ok": true }`. Other API processes follow within 30 seconds.

#### `GET /ext/instance/owners`

```json
{
  "owners": [
    { "id": "usr_…", "name": "Ama Mensah", "email": "ama@acme.test", "image": null, "you": true }
  ],
  "invites": [
    {
      "email": "kofi@other.io",
      "invitedAt": "2026-11-29T10:00:00.000Z",
      "expiresAt": "2026-12-06T10:00:00.000Z"
    }
  ]
}
```

#### `POST /ext/instance/owners`

`{ "email": "kofi@acme.test" }`. An account that has proven that address is
made an owner: `201` `{ "owner": { … } }`. Any other address is invited for 7
days (adding it again renews it): `201`
`{ "invite": { "email", "invitedAt", "expiresAt" }, "emailed": true }`. The
invite is emailed, from the same hourly budget as organization invitations;
`emailed: false` when it wasn't (no mail service, the budget spent, or the
send failed). The first sign-in that proves the address makes that account an
owner, past invite-only sign-ups and the allowed domains.

#### `DELETE /ext/instance/owner-invites/:email`

Withdraws an open invite: `{ "ok": true }`; `404`
`{ "error": "No invite is open for that address" }`.

#### `DELETE /ext/instance/owners/:userId`

`{ "ok": true }`; `409` for the last owner, `404` when that account isn't an
owner.

### Your account

The person's own rows, the same in every organization (B10): no `?org=`, and
no key reads or changes them (`403`).

Each section of the Your account pages reads its own part; they are the
dashboard's reads, shaped for those sections.

#### `GET /account/page/profile`

```json
{
  "person": {
    "id": "usr_…",
    "name": "Ama Mensah",
    "email": "ama@acme.test",
    "image": null,
    "emailVerified": true
  },
  "orgs": [
    {
      "id": "org_…",
      "slug": "acme",
      "name": "Acme Inc",
      "logo": null,
      "role": "owner",
      "projectCount": 3,
      "onlyOwner": true
    }
  ],
  "deleteBlockedReason": "You're the only owner of Acme Inc"
}
```

`projectCount` counts the projects the person can open. `onlyOwner` is true
where nobody else owns the organization; `deleteBlockedReason` names every
such organization.

#### `GET /account/page/sign-in`

```json
{
  "email": "ama@acme.test",
  "methods": [
    {
      "provider": "github",
      "connected": true,
      "connectedAt": "2026-09-02T10:00:00.000Z",
      "accountId": "acc_…"
    },
    { "provider": "google", "connected": false, "connectedAt": null, "accountId": null },
    { "provider": "email", "connected": true, "connectedAt": null, "accountId": null }
  ],
  "providers": { "github": true, "google": true, "emailLink": true }
}
```

`methods` lists the providers the instance turns on (and any still linked
after it turned one off), then the email link when the instance sends magic
links. `providers` is what the instance turns on.

#### `GET /account/page/second-step`

```json
{
  "authenticator": true,
  "passkeys": [{ "id": "…", "name": "Chrome on macOS", "createdAt": "2026-11-29T10:00:00.000Z" }]
}
```

What the person can confirm sensitive changes with: whether an authenticator
app is on, and their passkeys (never a key or a credential).

#### `POST /account/onboarding/complete`

Marks the dashboard's first-run screens (`/welcome`) done for the person and
answers `{ "onboardedAt": "2026-11-29T10:00:00.000Z" }`. It is stamped once:
a repeat answers the first time's stamp. No body. The session's user carries
the same `onboardedAt` (`null` on a new account, which the dashboard sends
to `/welcome` first); accounts created before this existed were stamped
with their creation time. better-auth's `/update-user` cannot set it.

#### `POST /account/onboarding/organization`

Ends the first-run screens for someone who is in no organization: saves their
name, creates an organization they own with the project "My project" and its
Default workspace, and marks the screens done. All of it or none of it.

```json
{ "name": "Ama Mensah", "organizationName": "Acme" }
```

Answers `201` with where to go: `{ "place": { "organization": "acme", "project": "my-project", "projectId": "…" } }`.
The organization's URL comes from its name, with a number when the URL is
taken (`acme-2`). A repeat creates nothing and answers `200` with the
organization the person already owns; `place` is `null` when they own none.
`400` names the `field` a name was refused in; `403` when the instance doesn't
let the person create organizations, or still asks them for a second step.

#### `POST /account/confirm`

"Confirm it's you". A person with an authenticator app or a passkey must
confirm before a sensitive change; the confirmation belongs to the session
and lasts 10 minutes. Body `{ "code": "492713" }`: a 6-digit code from the
app, or one of the recovery codes (each works once; the dash is optional). Answers `{ "ok": true }`.
The first right code from a newly set-up app also turns it on (recorded as
`account.authenticator_on`). Every right code replaces the session: the
answer sets a new session cookie and the old session is signed out, so use
the new cookie from then on.

A wrong code is `400` (`"That code isn’t right"`). Five wrong codes lock
confirming with a code for 15 minutes: `429`. A guess is counted before it is
checked, so guesses sent together don't get past the lock. Sessions only; 10
a minute.

A passkey confirms by signing in with it again (better-auth's
`/passkey/verify-authentication`), which replaces the session with a
confirmed one. A sign-in with a passkey counts as a confirmation; a sign-in by email link,
GitHub or Google does not. Setting a way to confirm up is not confirming
with it: the code that turns the authenticator on, and adding a passkey,
replace the session but leave it as confirmed as it was, so turning the
authenticator off again or making new recovery codes straight after is
still asked about. The
authenticator app is never asked for at sign-in.

**Routes that ask first.** From a session that has not confirmed in the last
10 minutes, and only for a person who has an authenticator app or a passkey,
these answer `403`:

```json
{
  "error": "Confirm it’s you first",
  "code": "CONFIRM_REQUIRED",
  "ways": { "authenticator": true, "passkey": false }
}
```

(better-auth's own routes answer the same with `message` in place of
`error`.) Confirm, then send the same request again. Access keys are never
asked. The routes: `POST /account/export`, `POST /api-keys`, `PATCH` and
`DELETE /api-keys/:id`, `POST /api-keys/:id/regenerate`, `DELETE /api-keys/:id/scope`, `PUT /members/:userId/access`,
`DELETE /members/:userId`, `PATCH` and `DELETE /workspaces/:id/members/:userId`;
letting someone in (`POST /invitations`, `POST /projects/:id/invitations`,
`POST /projects/:id/members`, `POST /workspaces/:id/invitations`,
`POST /workspaces/:id/members`); connections (`POST /connections`, `PATCH` and
`DELETE /connections/:id`, `POST /projects/:id/connections`,
`POST /projects/:id/connections/new`, `PATCH` and
`DELETE /projects/:id/connections/:connectionId`); variables (`POST /env-vars`,
`PATCH` and `DELETE /env-vars/:id`); `DELETE /projects/:id` and
`DELETE /workspaces/:id`; signing other sessions out (below);
and better-auth's `/delete-user`, `/organization/delete`, `/unlink-account`,
`/two-factor/enable`, `/two-factor/disable`, `/passkey/generate-register-options`
(which covers the registration that answers it) and
`/passkey/delete-passkey`.

**Asked each time.** `POST /account/export` and better-auth's `/delete-user`,
`/organization/delete`, `/two-factor/disable` and `/passkey/delete-passkey`
don't rely on the 10 minutes: they ask unless the
session confirmed within the last minute, which is long enough to send the
request again after confirming.

Signing sessions out (`DELETE /account/sessions`, `DELETE
/account/sessions/:id`) asks too, with one exception: a session that signed
in within the last 10 minutes is not asked. Codes can be locked by wrong
guesses from any of the person's sessions, so signing in again is the way to
remove a session that is not theirs.

Turning the authenticator off is not itself a confirmation: the session it
swaps in is as confirmed as the one before. `/two-factor/disable` with no
authenticator on is `400`, and `/passkey/verify-registration` refuses a
`createSession` in its body (`400`).

**The first way to confirm.** Someone with no authenticator app and no
passkey can't be asked to confirm, so adding the first one
(`/two-factor/enable`, `/passkey/generate-register-options`) needs a session
that signed in within the last 10 minutes. An older one answers `403`
`{ "message": "Sign in again to set this up", "code": "SIGN_IN_AGAIN" }`.

better-auth's `/two-factor/verify-totp`, `/two-factor/verify-backup-code`,
`/two-factor/get-totp-uri`, `/two-factor/generate-backup-codes`,
`/two-factor/send-otp`, `/two-factor/verify-otp`
and `/passkey/list-user-passkeys` are closed: codes are checked only here,
and passkeys are listed by `GET /account/page/second-step`. Recovery codes are given once, in
the answer to `/two-factor/enable`; new ones mean turning the authenticator
off and on again. A passkey's name is 1 to 60
characters.

#### `POST /account/orgs/:orgId/leave`

Leave an organization, with the person's project and workspace roles in it,
as one unit; recorded there as `member.leave`. The keys and agent apps they
made there are revoked for good in the same step. The only owner gets `409`
("Make someone else an owner first"); an organization the person is not in
is `404`. better-auth's `/organization/leave` stays closed.

#### `PUT /account/photo` · `DELETE /account/photo`

Sets or clears the person's photo. `PUT` takes the image itself as the body,
as for an organization logo (`PUT /orgs/:orgId/logo`), and answers
`{ "image": "/api/images/img_…" }`: PNG, JPEG, WebP or GIF by its signature,
at most 512 KB and 4096 px on a side (the dashboard shrinks a pick of up to
2 MB to 256 px first). Its metadata (location, camera, comments) is dropped
before it is stored. A refusal is `400` with `"field": "image"`; over
512 KB is `413`. `DELETE` answers `{ "image": null }`.

#### `GET /account/second-step-setup`

`{ "required": true }` when the instance requires a second step and the
person has neither a passkey nor an authenticator app; `false` otherwise.

#### `GET /account/sessions`

The person's unexpired sessions, the one making the call first, then by last
activity. Sessions are named by id — never by their token:

```json
{
  "data": [
    {
      "id": "ses_…",
      "device": "Chrome on macOS",
      "kind": "desktop",
      "ip": "81.2.69.x",
      "signedInAt": "…",
      "activeAt": "…",
      "current": true
    }
  ]
}
```

`kind` is `desktop`, `phone` or `terminal` (curl, scripts); `ip` is masked
as in the audit log, `null` when none was known.

#### `DELETE /account/sessions/:id` · `DELETE /account/sessions?scope=others`

Sign out one other session, or every other one (`{ "count": 2 }`); each is
recorded as `session.revoke`. The session making the call is `400` (sign out
instead); someone else's id is `404`; `DELETE /account/sessions` without
`scope=others` is `400`.

#### `POST /account/export`

Download JSON: the person's own rows — `profile` (`name`, `email`, `photo`
as a boolean), `signInMethods`, `sessions`, and `memberships` with each
organization's `role`, project roles (`projects`) and workspace roles
(`workspaces`). Nothing the organizations own (workflows, runs, connections,
other people). Recorded as `account.export`; 10 an hour. A `POST` so that a
cross-site page can't write audit rows (see "Calling from a browser").

#### Through better-auth (`/api/auth/*`)

- **Name**: `POST /api/auth/update-user` with `name`. Its `image` only
  clears the photo (`null`); any other value is `400` — photos are uploaded
  with `PUT /account/photo`. The same goes for `logo` on
  `/organization/create` and `/organization/update`: logos are uploaded with
  `PUT /orgs/:orgId/logo`. At sign-up, a GitHub or Google avatar URL is kept
  and any other image is dropped.
- **The email address never changes**: `update-user` refuses `email`, and
  `/change-email` is off.
- **Providers**: Google and GitHub join the account only with its own,
  verified address — at sign-in, and through `POST /api/auth/link-social`.
  Another address is refused, and the browser goes to `errorCallbackURL` with
  `?error=email_does_not_match` (or `account_already_linked_to_different_user`).
  `POST /api/auth/unlink-account` takes the `accountId` from `GET /account/page/sign-in` and
  needs a sign-in within the last day (`403` `SESSION_NOT_FRESH` otherwise).
  The last way in that works may go only while the instance sends email
  links; a provider the instance turned off doesn't count as one. Otherwise it
  is `400` ("Your only way to sign in…"), and the way out is deleting the
  account. Connects and disconnects are recorded.
- **Delete account**: `POST /api/auth/delete-user`, on a session signed in
  within the last day (`400` `SESSION_EXPIRED` otherwise). The only owner of
  an organization gets `409` with the reason. Memberships, grants, sessions
  and providers go with the person, and their uploaded photo is deleted; rows
  they created stay, without a name.
- **Closed** (`403`): `/list-sessions`, `/revoke-session`, `/revoke-sessions`,
  `/revoke-other-sessions`, `/update-session` (they deal in session tokens — use
  `/api/account/sessions`), `/get-access-token`, `/refresh-token`,
  `/account-info` (they hand out the person's GitHub or Google tokens) and
  `/delete-user/callback`. `/get-session` answers without the session's `token`.

### Inbox

A person's own (B8): no key reads or marks them. It is per
organization (`?org=`).

#### `GET /notifications`

The caller's notifications in the organization, newest first (by when they
last happened), at most 100, with the Show pills' counts over every row:
`all`, `unread`, `action` (needs action). Rows about a workspace or project
the caller can no longer open are left out; a deleted place reads as
"Deleted project" / "Deleted workspace". Kept for 30 days.

Who is told what — never about their own action:

| `event`                     | `kind`    | Sent to                                                                                                                                                | Needs action           |
| --------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `access_request.create`     | `request` | the admin the request is addressed to (also emailed)                                                                                                   | while `pending` (live) |
| `access_request.approve`    | `people`  | the asker                                                                                                                                              | no                     |
| `access_request.decline`    | `people`  | the asker                                                                                                                                              | no                     |
| `invitation.accept`         | `people`  | the inviter                                                                                                                                            | no                     |
| `invitation.decline`        | `people`  | the inviter; Undo removes it                                                                                                                           | no                     |
| `invitation.ask_again`      | `people`  | the inviter; Resend or cancelling the invite removes it                                                                                                | yes                    |
| `run.failed`                | `failure` | the workflow's creator and the workspace's admins (emailed once a hour)                                                                                | yes                    |
| `api_key.expiring`          | `expiry`  | the key's creator, 7 days and 1 day before it expires                                                                                                  | yes                    |
| `connection.token_expiring` | `expiry`  | a Cloudflare connection's creator and the org's owners and admins, 7 days and 1 day before its token expires (again for a replaced token's new expiry) | yes                    |
| `connection.token_invalid`  | `expiry`  | the same people, when the daily check finds the token no longer works (once each time it is found so)                                                  | yes                    |
| `workflow.deploy.shared`    | `deploy`  | admins of the project's other workspaces, for a shared workflow                                                                                        | no                     |

Failures of one workflow, and deploys of one shared workflow, fold into one
row per clock hour: `count` goes up, the row moves to the top and is unread
again. Notification emails are capped at 20 per person an hour; past that
the Inbox alone tells them. Rows untouched for 30 days are deleted — except
a pending request's (kept until answered) and an ask about a pending invite
that expired less than 30 days ago. A request row's `request`
carries its id (answer it with `POST /access-requests/:id/approve|decline`),
its status now, and once answered an `outcome` sentence; an answered request
reads as read. `link.to` names where the row leads by slug — `workspace`
(`page`: `workflows` or `runs`), `workspace-settings` (`tab: keys`),
`project-settings` (`page`: `api-keys` or `shared`) or `org-settings`
(`page`: `members` or `api-keys`).

```json
{
  "data": [
    {
      "id": "ntf_…_usr_…",
      "kind": "failure",
      "event": "run.failed",
      "title": "Lead enrichment failed 3 times in the last hour, at step “Fetch company”",
      "where": "Project 101 · Sales",
      "at": "2026-10-30T09:12:44.120Z",
      "read": false,
      "needsAction": true,
      "count": 3,
      "link": {
        "label": "See runs",
        "to": {
          "kind": "workspace",
          "project": "project-101",
          "workspace": "sales",
          "page": "runs"
        }
      }
    }
  ],
  "counts": { "all": 6, "unread": 3, "action": 4 }
}
```

#### `POST /notifications/:id/read`

Marks one of the caller's rows in the organization read: `{ "ok": true }`;
someone else's id, or one in another organization, is `404`.

#### `POST /notifications/read-all`

Marks every unread row of the caller's in the organization read:
`{ "updated": 3 }`. `updated` counts the rows marked now, which can include
answered requests the list already showed as read.

### Rail and What's new

Session only, like the Inbox.

#### `GET /rail?org=`

The rail's two markers, polled while it shows: `{ "unread": 3, "whatsNew": true }`
— the Inbox's unread count in the organization and whether What's new has a
note the caller hasn't seen. `404` for an organization they are not in. What
is behind each is read when it opens.

#### `GET /releases`

What's new: `{ "lastVisit": "2026-10-29T12:00:00.000Z", "releases": [note] }`
(`lastVisit` is `null` if never), newest first. Each note carries
`fresh: true` until the caller has seen its id; notes ship with the build.

#### `PUT /releases/visit`

Closing What's new, with `{ "seen": [ids] }` (at most 500, each ≤ 100
characters; `422` otherwise): records now and those of the ids this build
ships, ignoring any other. Answers what the rail's dot becomes:
`{ "whatsNew": false }`.

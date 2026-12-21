# Deploy Pipeline

Clicking **Deploy** in the AwaitStep UI starts a multi-stage pipeline. Each stage is reported in real time over a Server-Sent Events (SSE) stream, which the UI uses to draw the progress indicator.

![The Deploy page: the account, the deploy settings, and what this deploy does](/images/deploy.png)

## Deploy stages

```mermaid
stateDiagram-v2
    [*] --> INITIALIZING
    INITIALIZING --> GENERATING_CODE
    GENERATING_CODE --> CODE_READY
    CODE_READY --> DETECTING_BINDINGS
    DETECTING_BINDINGS --> BINDINGS_READY
    BINDINGS_READY --> CREATING_WORKER
    CREATING_WORKER --> DEPLOYING
    DEPLOYING --> UPLOADING
    UPLOADING --> WORKER_DEPLOYED
    WORKER_DEPLOYED --> UPDATING_WORKFLOW
    UPDATING_WORKFLOW --> COMPLETED
    INITIALIZING --> CANCELLED
    DEPLOYING --> CANCELLED
    GENERATING_CODE --> FAILED
    DETECTING_BINDINGS --> FAILED
    DEPLOYING --> FAILED
    UPLOADING --> FAILED
```

| Stage                | Progress | Message                            | What happens                                                                                                                         |
| -------------------- | -------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `INITIALIZING`       | 5%       | Preparing deployment               | Credentials are checked and the workflow's IR is read. The IR was already validated and the code generated before the deploy starts. |
| `GENERATING_CODE`    | 15%      | Compiling TypeScript to JavaScript | The generated bundle is compiled to JavaScript.                                                                                      |
| `CODE_READY`         | 25%      | Code compiled successfully         | Compiled JavaScript is ready.                                                                                                        |
| `DETECTING_BINDINGS` | 35%      | Analyzing resource bindings        | The code is scanned for the Cloudflare resources it needs. A binding with no resource mapped for this account fails the deploy here. |
| `BINDINGS_READY`     | 45%      | Resource bindings configured       | All required bindings are resolved.                                                                                                  |
| `CREATING_WORKER`    | 55%      | Preparing Cloudflare Worker        | The deploy directory is created: the compiled files, `wrangler.json` and `package.json`.                                             |
| `DEPLOYING`          | 65%      | Deploying to Cloudflare            | Dependencies are installed and the bundle is built. The messages for installing, building and secrets arrive as `DEPLOYING`.         |
| `UPLOADING`          | 70%      | Uploading to Cloudflare            | The build is handed to Cloudflare with `wrangler deploy`. From here the deploy can no longer be cancelled.                           |
| `WORKER_DEPLOYED`    | 80%      | Worker deployed successfully       | The Cloudflare Worker is live.                                                                                                       |
| `UPDATING_WORKFLOW`  | 90%      | Finalizing workflow configuration  | The deployment record in the AwaitStep database is updated with the worker name, URL and deploy time.                                |
| `COMPLETED`          | 100%     | Deployment complete                | Deploy finished.                                                                                                                     |
| `FAILED`             | 0        | The error message                  | Any stage can fail. The message from that stage is reported.                                                                         |
| `CANCELLED`          | 0        | Deploy cancelled                   | The deploy was stopped before the upload.                                                                                            |

The Deploy page groups these into three phases: compile, create the worker, and go live.

### Cancelling a deploy

A deploy can be cancelled until it reaches `UPLOADING`. Cancel it with `POST /workflows/:workflowId/deployments/:deploymentId/cancel`; the `started` event of the stream carries the deployment id. The call answers `202` while the deploy is still before the upload, and `409` once the upload has started or the deploy has finished. Closing the page does not stop a deploy. Only a cancel does.

## Binding detection

AwaitStep detects which Cloudflare resources a workflow needs from the names it reads on `env`:

| Code reads        | Binding          |
| ----------------- | ---------------- |
| `env.KV…`         | KV namespace     |
| `env.DB…`         | D1 database      |
| `env.BUCKET…`     | R2 bucket        |
| `env.QUEUE…`      | Queue            |
| `env.AI`          | Workers AI       |
| `env.VECTORIZE…`  | Vectorize index  |
| `env.ANALYTICS…`  | Analytics Engine |
| `env.HYPERDRIVE…` | Hyperdrive       |
| `env.BROWSER`     | Browser          |
| `env.SERVICE…`    | Service binding  |

Only code counts: a name in a comment or a string is not a binding. A name ending like a setting (`env.DB_URL`, `env.AI_GATEWAY_TOKEN`, other `_KEY`, `_TOKEN` or `_ID` names) is a variable or secret, and so is a name code calls a string method on (`env.KV_PREFIX.trim()`). Any other read counts, a method call (`env.DB.prepare(…)`) or the binding passed on whole (`drizzle(env.DB)`). This name check is used only when the workflow declares no bindings.

A binding can also be declared in the provider profile or by using a helper such as `kv(env, 'KV_USERS')`. See [Compilation](./compilation.md#provider-profiles-and-connection-mappings). Every `sub_workflow` and `sub_script` node adds a binding for its target. <Badge type="warning" text="Cloudflare Only" />

A KV namespace, D1 database or Hyperdrive config also needs a resource ID. Map each binding to its resource for the account you deploy to, in the **Bindings** settings of that account. The older route still works as a fallback: set an environment variable named `<BINDING>_BINDING_ID`, for example `KV_USERS_BINDING_ID`.

If a binding has no resource ID, the deploy fails after `DETECTING_BINDINGS`, and the error names the binding: "map the KV namespace in Bindings or set 'KV_USERS_BINDING_ID'".

Bindings, variables and secrets share the Worker's one `env`, so a declared binding cannot have the same name as one of the workflow's variables or secrets. A check reports it, and a deploy, test session or local run refuses it, naming both: "Binding 'DB' has the same name as a variable or secret — rename one". `WORKFLOW` and names starting with `AWAITSTEP_` are kept for AwaitStep: declaring a binding with one is refused, though code may read them.

## SSE stream

The deploy page calls `POST /workflows/:workflowId/deploy-stream`. The response is a stream of named events with three kinds:

| Event      | Data                                  |
| ---------- | ------------------------------------- |
| `started`  | `{ "deploymentId": "…" }`, sent first |
| `progress` | A `DeployProgress` object             |
| `result`   | The final answer of the deploy        |

```typescript
interface DeployProgress {
  stage: DeployStage
  message: string
  progress: number // 0–100
}
```

Example stream:

```
event: started
data: {"deploymentId":"dep_1"}

event: progress
data: {"stage":"INITIALIZING","message":"Preparing deployment","progress":5}

event: progress
data: {"stage":"GENERATING_CODE","message":"Compiling TypeScript to JavaScript","progress":15}

event: progress
data: {"stage":"CODE_READY","message":"Code compiled successfully","progress":25}

event: progress
data: {"stage":"DETECTING_BINDINGS","message":"Analyzing resource bindings","progress":35}

event: progress
data: {"stage":"BINDINGS_READY","message":"Resource bindings configured","progress":45}

event: progress
data: {"stage":"CREATING_WORKER","message":"Preparing Cloudflare Worker","progress":55}

event: progress
data: {"stage":"DEPLOYING","message":"Deploying to Cloudflare","progress":65}

event: progress
data: {"stage":"UPLOADING","message":"Uploading to Cloudflare","progress":70}

event: progress
data: {"stage":"WORKER_DEPLOYED","message":"Worker deployed successfully","progress":80}

event: progress
data: {"stage":"UPDATING_WORKFLOW","message":"Finalizing workflow configuration","progress":90}

event: progress
data: {"stage":"COMPLETED","message":"Deployment complete","progress":100}

event: result
data: {…}
```

Extra `DEPLOYING` and `UPLOADING` events carry the installer's and wrangler's own messages.

## What gets deployed

The deploy produces a single Cloudflare Worker:

- **Worker name:** derived from the workflow ID, `awaitstep-<workflowId>`.
- **Worker URL:** a workflow has no public URL by default. Until you add a custom route, a custom domain or turn on `workers.dev`, AwaitStep starts its runs through Cloudflare's API. A function keeps `workers.dev` on, because it is called at its own URL. The recorded URL is the first custom domain, else the first route with a single URL, else the `workers.dev` address when it is on.
- **Custom route:** if configured, the worker is also reachable at your own domain (for example `api.example.com/my-workflow/*`). See [Custom Routes](../building-workflows/custom-routes.md).
- **Dashboard URL:** a link to the Cloudflare dashboard for the deployed worker.

The Cloudflare entry exports a `WorkflowEntrypoint` class and a `fetch` handler that runs your `handlers/fetch.ts`. <Badge type="warning" text="Cloudflare Only" /> The portable `awaitstep/workflow.ts` module next to it names no provider. The version's schedules are written to the account's cron triggers by the same deploy. See [Schedules](../deploying/schedules.md#deploying).

## Custom routes

When a route is configured, AwaitStep adds a `routes` entry to the generated `wrangler.json`:

```json
{
  "routes": [
    {
      "pattern": "api.example.com/process-order/*",
      "zone_name": "example.com"
    }
  ]
}
```

Routes and custom domains are set in the deploy settings on the [Deploy page](../deploying/deploy.md#settings). See [Custom Routes](../building-workflows/custom-routes.md) for the setup, including the DNS record a route needs.

## Re-deploying

Each deploy creates a numbered version and replaces the worker on that account. Deployments are kept per account, and a version can be rolled back or deployed again. See [Deploy](../deploying/deploy.md) for the page and [Versions](../deploying/versions.md) for rollback.

## Deploy failures

If the deploy fails, the UI shows the stage that failed and its error. Common causes:

- **Invalid credentials:** the account's token is wrong, expired or missing a scope.
- **Missing binding mapping:** a KV, D1 or Hyperdrive binding has no resource ID for this account.
- **Compile error:** a file could not be compiled. The compile step strips types and does not type-check, so a type error does not fail a deploy. Type errors are reported in the Code view.
- **Wrangler timeout:** the `wrangler deploy` call took longer than 2 minutes. On a [Cloudflare Workers install](/installation/cloudflare-workers) the whole deploy also has a limit, 5 minutes unless `CF_SANDBOX_DEPLOY_TIMEOUT` sets another.

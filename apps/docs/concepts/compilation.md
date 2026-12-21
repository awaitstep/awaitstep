# Compilation

The compilation pipeline transforms an `ArtifactIR` (`WorkflowIR | ScriptIR`) into a deployable artifact. The provider-neutral stage dispatches on `ir.kind`: workflows compile to an `awaitstep/workflow.ts` module built from `flow.step()` calls, and functions compile to an `awaitstep/function.ts` module with a generated `runGraph(env, event)` function. The provider adapter then adds its entry. On Cloudflare that is a `WorkflowEntrypoint` class and a fetch handler. <Badge type="warning" text="Cloudflare Only" /> The stages below are the same for both kinds; only the wrapper differs.

## Pipeline overview

```mermaid
graph LR
    A["Canvas or Code"] -->|save| B["IR<br/>(JSON + project files)"]
    B -->|validate| C["Validated IR"]
    C -->|provider.generate| D["Bundle<br/>(TypeScript files)"]
    D -->|deploy: compile each file| E["JavaScript (ESM)"]
    E -->|bindings, wrangler.json| F["wrangler deploy"]
    F --> G["Cloudflare Worker"]
```

## Stage 1: build the IR

You edit the graph on the canvas or in Code. When you save, the IR is stored as a new version. It keeps only what execution needs: node ids, types, settings, edges, and a `runtime` block with your project files and dependencies. Positions and selection state stay in the canvas. The latest saved version is what gets compiled on deploy.

## Stage 2: validate

Before any code is generated, the server checks the IR:

- **Schema and graph:** `validateIR` from `@awaitstep/ir` checks the schema, duplicate ids, edge ends, cycles, unreachable nodes, branch arms that lead straight into a join, try/catch edges, loops, and per-node data such as a Sleep Until date or a sub-workflow target.
- **[Library](../nodes/library.md) modules and nodes:** the modules and custom nodes the workflow uses must resolve.
- **Expressions:** every <code v-pre>{{nodeId.property}}</code> must be well formed and name a node that runs before the one using it.
- **Provider:** every node must support the target provider, and the provider checks its own constraints.
- **Required fields:** a custom or marketplace node with a required field left empty is refused at deploy.

```typescript
import { validateIR } from '@awaitstep/ir'

const result = validateIR(ir)
if (!result.ok) {
  // result.errors: ValidationError[]
  // Each error has: path, message, nodeId?
}
```

If validation fails, the pipeline stops and the errors go back to the UI. Deploy is blocked until they are fixed.

## Stage 3: generate code

The validated IR goes to `provider.generate(ir)`, which dispatches on `ir.kind`. It orders the node graph and emits TypeScript for each node in execution order, using the same per-node generators for both kinds.

In **workflow mode**, a step is wrapped in `flow.step()`, which gives it:

- Durable execution (automatic replay on worker restart)
- Configurable retry logic
- Persistent output storage

Not every node is a step. An Inline step and a non-durable HTTP node are not steps. Sleeps and waits use `flow.sleep`, `flow.sleepUntil` and `waitForEventOrTimeout`. A loop or parallel is no step itself: each step inside it is a step of its own, never one inside another, and `flow.block` marks where it began and ended for the run's page. A loop or parallel of inline code only is plain code too, so it uses no step. An Inline step's code runs in `flow.inline`, which marks on the run's page when it began and whether it ended or failed (with its error), and hands back the `const` names it declares at its top level, so the nodes after it read them as before: `const { order, total } = await flow.inline("Parse (parse)", async () => { … return { order, total }; })`. Code that declares anything else at its top level (a `let`, `var`, `function`, `class` or type), returns the run's value, or uses `break` or `continue` is pasted into the run as it is, between two marks.

The generated workflow module imports `#awaitstep/runtime`. The provider entry implements a small `WorkflowHost` over the runtime's own primitive (a Cloudflare Workflows step on Cloudflare). Provider-scoped code, such as a KV namespace, a resource binding or a hand-written `cloudflare:*` import, marks the workflow as Cloudflare-only and is checked before a deploy. Sub-workflow and sub-script calls are not provider-scoped: they call the runtime's platform adapter, and the provider decides how the call is carried out.

### Provider profiles and connection mappings

A workflow can name its runtime and its Cloudflare resources without an account being connected. The provider profile is a project file:

```ts
// providers/cloudflare.ts
import { defineCloudflare } from '#awaitstep/cloudflare'

export default defineCloudflare({
  bindings: {
    KV_USERS: { kind: 'kv' },
    DB_MAIN: { kind: 'd1' },
  },
  wrangler: {
    compatibility_flags: ['nodejs_compat'],
  },
})
```

`kv(env, 'KV_USERS')` usage declares the same binding without a profile. The declaration says _what_ the workflow uses; it never carries a resource ID. The physical resource is mapped per deployment connection, in the workflow's deployment config:

```json
{
  "bindings": {
    "KV_USERS": { "kind": "kv", "resourceId": "<namespace-id>" },
    "DB_MAIN": { "kind": "d1", "resourceId": "<database-id>" }
  }
}
```

Local test needs neither the profile nor a connection: KV, D1, R2 and queues use local emulation, and resources that cannot be emulated produce a warning. A connection and its mappings are required only for a deploy. The generated `wrangler.json` is an output; `wrangler` fields in the profile are static overrides, while routes, cron schedules and queue settings belong to the deployment config. Generated fields (`name`, `main`, `workflows`, queues) are protected from profile overrides.

In **function mode**, the same per-node code is emitted, but `runGraph` builds its context over an in-request host (`createInlineHost`) instead of a durable one. Nothing is saved between requests, and sleeps and waits are not available. A step in a function retries as its settings say, but the host caps it at 10 attempts and 30 seconds for any backoff pause or timeout. An unhandled error reaches your `handlers/fetch.ts`, which decides the response.

### Variable naming

A node's output is stored in a variable named after the node's display name, cleaned into a valid JavaScript identifier. Two nodes with the same name get `_2`, `_3`, and so on. A step's label is `Name (id)`, and its code is a module, `steps/<id>.ts`, with a default-exported function named after the step. For two steps named **Fetch user** and **Send email**:

```typescript
// awaitstep/workflow.ts
import $Send_email from '#app/steps/send_email.js'

const Fetch_user = await flow.inline('Fetch user (fetch_user)', () =>
  flow.http({ url: 'https://api.example.com/users/1' }),
)

await flow.step(
  'Send email (send_email)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  async (ctx) => {
    await $Send_email(stepArgs({ env, event, inputs: { Fetch_user }, ctx }))
  },
)
```

```typescript
// steps/send_email.ts
export default async function Send_email({ env, event, inputs, ctx }) {
  const { Fetch_user } = inputs
  return inputs.Fetch_user.email
}
```

### Example: http_request node

A plain HTTP node is a request, not a step. A **Durable** node is wrapped in a step with retries. Both call `flow.http`. Real output for the same node, plain and durable:

```typescript
// plain
const Fetch_user = await flow.inline('Fetch user (h)', () =>
  flow.http({ url: 'https://api.example.com/u' }),
)

// durable, with a POST body
const Fetch_user = await flow.step(
  'Fetch user (h)',
  { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
  async () =>
    flow.http({
      method: 'POST',
      url: 'https://api.example.com/u',
      headers: { A: 'b' },
      body: { x: 1 },
    }),
)
```

See [Node Types](./node-types.md#http-request) for what `flow.http` returns and when it throws.

### Example: branch node

A branch node holds its arms in `data.branches`. Each arm has a `label` and a `condition`, and an outgoing edge with the same `label` leads to the arm's nodes. An empty condition on the last arm is the else:

```json
{
  "id": "check",
  "type": "branch",
  "name": "Check plan",
  "data": {
    "branches": [
      { "label": "Paid", "condition": "{{fetch_user.plan}} === \"paid\"" },
      { "label": "Other", "condition": "" }
    ]
  }
}
```

Generated TypeScript:

```typescript
if (Fetch_user.plan === 'paid') {
  // nodes on the "Paid" edge
} else {
  // nodes on the "Other" edge
}
```

### Expression resolution

During code generation, <code v-pre>{{nodeId.property}}</code> expressions in settings become direct property accesses on the node's variable. Inside a string setting they become a template literal:

```typescript
// Setting: "https://api.example.com/orders/{{fetch_user.id}}"
// Resolved to:
;`https://api.example.com/orders/${Fetch_user.id}`
```

## Stage 4: compile

During deploy, every code file in the bundle (`awaitstep/*.ts`, `steps/*.ts`, `nodes/*.ts`, `handlers/*` and your project files) is compiled from TypeScript to JavaScript with `transpileFile`, and renamed to `.js`. The compile strips types and does not type-check. Type errors show up in the Code view when you save. The bundle has one entry, `worker.ts`, which re-exports the provider entry. Bundling follows the `imports` map in `package.json` (`#app/…`).

## Stage 5: deploy

The compiled files, a generated `wrangler.json` and a `package.json` are written to a temporary directory (inside the Sandbox container on a Cloudflare Workers install). The `package.json` always carries the `#app/` import map. Dependencies come from your project's `package.json` and from the nodes the workflow uses. The deployer installs them, builds the bundle and uploads that build with `wrangler deploy`. Deploy progress is reported as `DeployStage` events.

See [Deploy Pipeline](./deploy-pipeline.md) for the stage breakdown.

## Full generated worker shape

The output of the pipeline is a Cloudflare Worker made of several files. The shape depends on `ir.kind`.

### Workflow shape

A workflow bundle has a portable workflow module, a generated `Env`, the runtime module, a provider entry and platform adapter, and one file per step. The Code view shows the portable module as `awaitstep/workflow.ts`. For a workflow with an HTTP node, a sleep, a wait, and a step on each path:

```typescript
// awaitstep/workflow.ts
import { defineWorkflow, stepArgs, waitForEventOrTimeout } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'
import $Approved from '#app/steps/ok.js'
import $Timed_out from '#app/steps/late.js'

export default defineWorkflow<Env>({
  id: 'sample',
  async run(flow) {
    const env = flow.env
    const event = flow.event
    const Fetch_user = await flow.inline('Fetch user (fetch_user)', () =>
      flow.http({ url: 'https://api.example.com/users/1' }),
    )

    await flow.sleep('Pause (nap)', '5 minutes')
    const Wait_for_approval = await waitForEventOrTimeout(flow, 'Wait for approval (wait)', {
      type: 'approval',
      timeout: '24 hours',
    })
    if (typeof Wait_for_approval === 'symbol') {
      const Timed_out = await flow.step(
        'Timed out (late)',
        { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
        (ctx) => $Timed_out(stepArgs({ env, event, inputs: {}, ctx })),
      )
    } else {
      const Approved = await flow.step(
        'Approved (ok)',
        { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
        (ctx) => $Approved(stepArgs({ env, event, inputs: {}, ctx })),
      )
    }
  },
})
```

```typescript
// worker.ts: the entry the deploy builds
export * from '#awaitstep/entry'
export { default } from '#awaitstep/entry'
```

The provider entry is `awaitstep/entry.ts`. On Cloudflare it imports `createAwaitstepPlatform(env)` from `awaitstep/platform.ts` and the Cloudflare `WorkflowEntrypoint`. <Badge type="warning" text="Cloudflare Only" />

### Script shape (kind: 'script')

A function bundle has `awaitstep/function.ts`, which exports `runGraph`. The fetch handler is project code in `handlers/fetch.ts`. With a Trigger node it calls the node's generated module, `awaitstep/trigger.ts`, which imports `runGraph` from `#awaitstep/function`. Without one, `handlers/fetch.ts` imports `runGraph` itself.

```typescript
// awaitstep/function.ts
export async function runGraph(env: Env, event: { payload: any }) {
  const flow = createWorkflowContext({
    env,
    event: {
      payload: event.payload,
      timestamp: new Date(),
      instanceId: globalThis.crypto.randomUUID(),
    },
    host: createInlineHost(),
  })
  await flow.http({ url: 'https://api.example.com/u' })

  const Shape = await flow.step(
    'Shape (s)',
    { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
    (ctx) => $Shape(stepArgs({ env, event, inputs: {}, ctx })),
  )
  return { user: Shape }
}
```

```typescript
// handlers/fetch.ts (the scaffold a function without a Trigger node starts with)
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

### Returning values from a function

By default `runGraph` returns an empty object: node outputs are internal to the graph. A node's value is part of the response when its **Return this value** switch is on. The value is returned under the **Response key** (`exportAs`), or under the node's variable name when no key is set. The switch starts off for a step and for an HTTP request, and on for a sub-workflow and a sub-script. In the sample above, the step **Shape** returns under the key `user`.

A node name that starts with `EXPORT_` is the older way to do the same. It still works, always wins over the switch, and the prefix is dropped from the variable name.

A node that is not returned and that no later node reads is dropped: its `await` becomes a bare statement.

### Handlers

Both shapes start from handler modules in the project: `handlers/fetch.ts` for HTTP, `handlers/queue/<queue>.ts` for each queue you consume, and `handlers/scheduled.ts` for cron triggers. They replace the old `triggerCode` field and the annotated `handlers.ts`, which are only read to convert old projects. See [Trigger node and handlers](../building-workflows/handlers.md).

A document with a `trigger` also gets two generated modules: `awaitstep/trigger.ts`, which holds the HTTP answer, the input checks and the run a schedule starts, and `awaitstep/inputs.ts`, the validator it calls. Both are rebuilt on every generate. Unless the project has its own `handlers/fetch.ts`, the entry uses `awaitstep/trigger.ts` as the fetch handler. A deploy adds `zod` and `re2js` to the bundle's packages for the validator.

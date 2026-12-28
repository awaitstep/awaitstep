---
title: Workflow IR schema
---

# Workflow IR schema

The Intermediate Representation (IR) is the JSON format that describes a workflow. It is the source of truth: AwaitStep stores the IR, validates it, and generates the executable TypeScript from it on demand. Generated code is never stored. This page is the type reference. For how the IR fits the rest of the product, see [Workflow IR](/concepts/workflow-ir).

The current document version is **IR v4**. The types live in `@awaitstep/ir`.

## Top-level shape

```typescript
type ArtifactIR = WorkflowIR | ScriptIR

interface WorkflowIR {
  kind?: 'workflow' // Optional: absent means a workflow
  irVersion?: 4 // Absent on older documents
  nameStyle?: 'lowercase' | 'typed' // How code writes node names
  metadata: WorkflowMetadata
  nodes: WorkflowNode[] // At least one
  edges: Edge[]
  entryNodeId: string
  runtime?: WorkflowRuntime
  trigger?: WorkflowTrigger // How runs start
}

interface ScriptIR {
  kind: 'script' // Required. A function: the kind is its HTTP entry
  irVersion?: 4
  nameStyle?: 'lowercase' | 'typed'
  metadata: WorkflowMetadata
  nodes: WorkflowNode[]
  edges: Edge[]
  entryNodeId: string
  runtime?: WorkflowRuntime
  trigger?: WorkflowTrigger // How runs start
}
```

The `kind` field decides what is generated. A workflow produces a `defineWorkflow` module. A function (`kind: "script"`) produces a `runGraph` module. The provider adds the deploy bootstrap: on Cloudflare, a `WorkflowEntrypoint` class or a fetch handler.

A document without `irVersion` is an older one. `migrateArtifact` upgrades it when it is loaded, and `loadArtifact` migrates and then checks the schema. Stored rows are not rewritten in place. Send `irVersion: 4` with a document you write, and keep the `irVersion` of one you read. In an older one, a `${…}` typed in a text setting ran as code. It is converted to <code v-pre>{{…}}</code>.

`nameStyle` decides how the generated code writes the nodes' names. With `lowercase`, a node named **Fetch order** is `fetch_order`. With `typed`, or without the field, it is `Fetch_order`. The first save of a workflow or function sets `lowercase` unless the document says otherwise. A later save without the field keeps what the latest version does.

## Metadata

```typescript
interface WorkflowMetadata {
  name: string // Display name, at least 1 character
  description?: string
  version: number // Integer, 1 or more
  createdAt: string // ISO 8601 timestamp
  updatedAt: string // ISO 8601 timestamp
}
```

The `version` here is a field of the document. The version numbers you see in the product, and the ones the API returns, are the version rows' own.

## Nodes

```typescript
interface WorkflowNode {
  id: string // Unique within the document. No control characters
  type: string // A built-in type, a registry node ID, or custom:<itemId>
  name: string // Display name, 1 to 256 characters
  position?: { x: number; y: number } // Canvas position. Cosmetic, optional
  version: string // Node definition version (semver)
  provider?: string // Authoring hint
  data: Record<string, unknown> // Node-specific settings
  config?: StepConfig // Retry and timeout overrides
}

interface StepConfig {
  retries?: {
    limit: number // Retry attempts, 0 or more
    delay: number | string // Seconds, or a duration string such as "10 seconds"
    backoff?: 'constant' | 'linear' | 'exponential'
  }
  timeout?: number | string // Seconds, or a duration string
}
```

`config` is read by `step` nodes, by `http_request` nodes that are **durable**, by `sub_script` nodes, and by registry and custom nodes. Other built-in nodes ignore it. For a `step`, `config` wins over the `retryLimit`, `retryDelay`, `backoff` and `timeout` fields in `data`.

A node ID cannot contain control characters or line breaks (U+0000 to U+001F, U+007F to U+009F, U+2028, U+2029). Any other text is accepted. An ID like that fails validation, so the IR cannot be saved, deployed or have its source read until the ID is renamed.

## Edges

```typescript
interface Edge {
  id: string
  source: string // Source node ID
  target: string // Target node ID
  label?: string // Names an arm of a container node
  sourceSide?: 'bottom' | 'right' // Canvas layout only
  targetSide?: 'top' | 'left' // Canvas layout only
}
```

`sourceSide` and `targetSide` record the side a person dragged an edge from. Code generation ignores them.

### Edge labels

| Source node      | Label                     | Meaning                                         |
| ---------------- | ------------------------- | ----------------------------------------------- |
| `loop`           | `body`                    | The loop body chain                             |
| `try_catch`      | `try`, `catch`, `finally` | The three blocks                                |
| `wait_for_event` | `onEvent`, `onTimeout`    | What runs after the event, and after a timeout  |
| `branch`         | any label except `then`   | One path. The conditions are in `data.branches` |
| `parallel`       | any label except `then`   | One path                                        |
| any container    | `then`                    | Continues after the container is done           |

A `wait_for_event` node also stores its two paths as `data.onEventNode` and `data.onTimeoutNode`.

## Built-in node types

| Type             | Description                             | Workflow | Function |
| ---------------- | --------------------------------------- | -------- | -------- |
| `step`           | A TypeScript module run as a step       | Yes      | Yes      |
| `sleep`          | Pause for a duration                    | Yes      | No       |
| `sleep_until`    | Pause until a fixed date                | Yes      | No       |
| `branch`         | Conditional routing (if, else if, else) | Yes      | Yes      |
| `parallel`       | Concurrent paths (`Promise.allSettled`) | Yes      | Yes      |
| `http_request`   | HTTP call                               | Yes      | Yes      |
| `wait_for_event` | Pause until an external event arrives   | Yes      | No       |
| `try_catch`      | Error handling                          | Yes      | Yes      |
| `loop`           | `forEach`, `while` or `times` iteration | Yes      | Yes      |
| `break`          | Exit the current loop                   | Yes      | Yes      |
| `sub_workflow`   | Start another deployed workflow         | Yes      | Yes      |
| `sub_script`     | Call another deployed function          | Yes      | Yes      |

A node whose `type` is not in this list is a registry node or a custom node (`custom:<itemId>`), and its `data` follows that node's own definition.

A function cannot contain `sleep`, `sleep_until` or `wait_for_event`. Validation rejects them, because they need a durable instance.

### Data of a few nodes

`data` is lenient: every field is optional and unknown keys are kept. A few shapes matter when you write an IR by hand.

- **`step`:** `code` is a module whose default-exported function is named after the step. A body of statements is accepted when you save and is wrapped into a module. `inline: true` runs the code with no step around it. `export` and `exportAs` mark a value a function returns.
- **`http_request`:** `method`, `url`, `headers` and `queryParams` (objects), and `body`. `body` is a JavaScript expression: an object literal is sent as JSON, and any other expression is sent as written. The request runs inside a step, which gives it retries, a timeout and durability. `durable: false` runs it in the surrounding code instead: it has no retries and is sent again whenever the run resumes.
- **`branch`:** `branches` is a list of `{ label, condition }`. Each `label` matches an outgoing edge. An empty `condition` on the last path is the else path.
- **`loop`:** `loopType` is `forEach` (needs `collection`), `while` (uses `condition`) or `times` (needs `count` of 1 or more). `itemVar` and `indexVar` name the bindings.

Expressions are written as <code v-pre>{{nodeId.path}}</code>, <code v-pre>{{env.NAME}}</code> and similar. See [Expressions](/building-workflows/expressions).

## Runtime block

```typescript
interface WorkflowRuntime {
  provider?: string // The runtime the document targets, such as "cloudflare"
  dependencies?: Record<string, string> // npm name to version range
  env?: { name: string; required?: boolean; secret?: boolean; description?: string }[]
  resources?: ResourceDeclaration[]
  files?: { path: string; source: string }[] // Project files
  triggerCode?: string // Deprecated: the old annotation entry
}

interface ResourceDeclaration {
  name: string // The binding name
  kind: string // Provider-owned: "kv", "d1", "r2", "queue", …
  provider?: string
  resourceId?: string // A physical resource ID, when the kind needs one
  resourceName?: string
}
```

- `env` declares the variables a workflow reads. It holds no values. Values come from the variable stores and are resolved at deploy time.
- `resources` declares what the workflow needs from its runtime. Physical IDs are usually kept per account in the deploy settings.
- `files` seeds the project files on a workflow's first version. See [Project files](./project-files).
- `triggerCode` is deprecated. New projects use handler modules.

An older document may carry `runtime.bindings` (`{ name, type }`). `migrateArtifact` turns it into `resources` (`type` becomes `kind`).

## Trigger

The optional `trigger` field says how a run starts. The canvas draws it as the Trigger node. It is not in `nodes`.

```typescript
interface WorkflowTrigger {
  inputs: TriggerInput[] // At most 100
  http?: { method: 'POST' | 'GET' | 'PUT' | 'PATCH' | 'DELETE' } // Absent: HTTP is off
  schedules?: ScheduleEntry[] // At most 25
}

interface TriggerInput {
  name: string // A JavaScript identifier. The value arrives as event.payload.<name>
  type: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array'
  required?: boolean // Absent means required
  default?: unknown // Only on an input that is not required
  enum?: string[] // string
  minLength?: number // string
  maxLength?: number // string
  pattern?: string // string. No lookarounds or backreferences
  format?: 'email' | 'url' | 'uuid' | 'datetime' // string
  min?: number // number, integer
  max?: number // number, integer
  items?: Omit<TriggerInput, 'name'> // array
  fields?: TriggerInput[] // object
}

type ScheduleEntry =
  string | { cron: string; timezone?: string; params?: unknown; paramsFrom?: 'handler' }
```

- A new workflow starts with `{ "inputs": [], "http": { "method": "POST" } }`.
- Validation refuses a trigger with HTTP off and no schedules.
- A schedule is a cron expression, read in UTC, or an object with an IANA `timezone` and the `params` each run is given (at most 100 KB). A schedule's params must pass the inputs. With `paramsFrom: 'handler'` it takes no `params`: `handlers/scheduled.ts` gives each run its inputs. The same expression and timezone twice is refused.
- `GET` and `DELETE` read their inputs from the query string, so they cannot have `object` or `array` inputs.
- An input name cannot be `instanceId`, or a name every object has, such as `constructor`.
- A document without `trigger` starts as before: through its `handlers/fetch.ts`.

An older document may carry a `trigger` block of the form `{ type: 'http' | 'cron', … }`. `migrateArtifact` drops it, and a `cron` one becomes the current trigger's one schedule.

See [Trigger node and handlers](/building-workflows/handlers) and [Schedules](/deploying/schedules).

## Complete example

A workflow with two nodes. The first is a step that reads the request payload. The second sends an email through an HTTP call, with the secret in a header and the first step's result in the body. It is marked durable, so its retries apply.

```json
{
  "irVersion": 4,
  "nameStyle": "lowercase",
  "metadata": {
    "name": "Order Notification",
    "description": "Send an email when an order is placed",
    "version": 1,
    "createdAt": "2026-12-06T09:00:00.000Z",
    "updatedAt": "2026-12-06T09:00:00.000Z"
  },
  "nodes": [
    {
      "id": "parse_order",
      "type": "step",
      "name": "Parse Order",
      "position": { "x": 100, "y": 100 },
      "version": "1.0.0",
      "data": {
        "code": "return { orderId: event.payload?.orderId, email: event.payload?.email };"
      }
    },
    {
      "id": "send_email",
      "type": "http_request",
      "name": "Send Email",
      "position": { "x": 100, "y": 250 },
      "version": "1.0.0",
      "data": {
        "method": "POST",
        "url": "https://api.resend.com/emails",
        "headers": { "Authorization": "Bearer {{env.RESEND_API_KEY}}" },
        "body": "{ \"to\": {{parse_order.email}}, \"subject\": \"Order confirmed\" }",
        "durable": true
      },
      "config": {
        "retries": { "limit": 3, "delay": "10 seconds", "backoff": "exponential" }
      }
    }
  ],
  "edges": [{ "id": "e1", "source": "parse_order", "target": "send_email" }],
  "entryNodeId": "parse_order",
  "runtime": {
    "env": [{ "name": "RESEND_API_KEY", "secret": true }]
  }
}
```

Three details of this example:

- `headers` is an object. A header string such as `"{\"Authorization\": …}"` is accepted by validation, but the generator reads headers only from an object, so it would be dropped from the request.
- `body` is an expression. The reference <code v-pre>{{parse_order.email}}</code> is outside quotes, so it becomes the value of the first step. Inside quotes it would stay literal text.
- `config.retries` takes effect because the node is durable.

The generated workflow for this document sends the request as `flow.http({ method: "POST", url: "https://api.resend.com/emails", headers: { "Authorization": … }, body: { "to": parse_order.email, … } })` inside a step with three retries.

## Submitting an IR via API

Post the IR to save a version:

```bash
curl -X POST http://localhost:8080/api/workflows/wf_abc123/versions \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{ "ir": { /* WorkflowIR object */ }, "baseGraphHash": "3f2a…" }'
```

The API migrates the IR and validates it, then stores it. It does not generate code. It answers `200` when it replaced an undeployed latest version in place, and `201` when it created the next version. The answer is the version row plus `graphHash`. Validation failures answer `400` `{ "error": "Invalid IR", "details": [...] }`.

`baseGraphHash` is optional. With it, the save goes through only if the latest version's `graphHash` still matches, and otherwise answers `409`. See [Versions](./rest#versions).

Expression references, such as <code v-pre>{{parse_order.email}}</code>, are checked when code is generated, not when the IR is saved. Read `GET /workflows/:workflowId/source` or send `POST /workflows/:workflowId/source/check` to see what generation finds.

## Validation rules

`validateArtifact` checks, for a workflow:

- The schema: `nodes` has at least one node, node IDs are valid, `metadata.version` is an integer of 1 or more, and edge and node fields have the shapes above.
- `entryNodeId` names a node that exists.
- Node IDs are unique.
- Every edge's `source` and `target` exist in `nodes`.
- There are no cycles.
- Every node is reachable from the start.
- A container’s path does not lead straight into a node another path also reaches. Add a node between them first.
- A `try_catch` node has a `try` edge and a `catch` edge, and its edge labels are `try`, `catch`, `finally` or `then`.
- A `loop` node has a `body` edge and a `loopType` of `forEach`, `while` or `times`. A `forEach` loop has a `collection`. A `times` loop has a `count` of 1 or more. `itemVar` is a plain identifier that is not a reserved name. Loops are not nested.
- A `branch`, `loop` or `break` condition and a loop's `collection` do not call `Date.now()`, `new Date()` with no argument, `Math.random()` or `crypto.randomUUID()`: they change when Cloudflare replays a run. Compute the value in a step first.
- A step's timeout (`config.timeout`, or `data.timeout` on a `step`, a durable `http_request` or a `sub_script`) is 30 minutes or less and can be read as a duration. Sleeps, a `wait_for_event` timeout and a `sub_workflow` wait are not capped.
- There is no `race` node. A stored one is refused: put the paths' work in one `step` and use `Promise.race` in its code.
- A `sleep_until` node has a fixed date.
- A `sub_workflow` node has a `workflowId`.
- `runtime.dependencies` are registry version ranges, within the limit.
- `runtime.files` follow the project file rules: safe paths, no duplicates or paths that collide after compile, size and count limits, a valid `package.json`, and no `handlers.ts` beside `handlers/` modules.

For a function (`kind: "script"`), validation also rejects `sleep`, `sleep_until` and `wait_for_event` nodes.

Other checks happen elsewhere: expression references when code is generated, step modules when a version is saved, and variables, connections and the account's limits when you deploy.

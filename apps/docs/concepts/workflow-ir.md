# Workflow IR

The Intermediate Representation (IR) is a provider-agnostic, JSON-serializable description of a workflow. It is the single source of truth: the database stores the IR, and all code generation reads from it. See the [IR schema](/api/ir-schema) page for the JSON schema.

## Why a separate IR?

The canvas (XYFlow) stores spatial data: positions, selection state, UI metadata. The IR keeps only what matters for execution. This separation means:

- The IR is provider-agnostic. Cloudflare is the only provider shipped today.
- Validation runs against the IR, not against canvas state.
- The IR can be hand-authored or generated programmatically, independent of the UI.
- The canvas and the Code view edit the same IR.

## WorkflowIR type

```typescript
interface WorkflowIR {
  kind?: 'workflow' // Optional: defaults to 'workflow' if absent
  irVersion?: 4 // Absent on older documents; set when they are migrated
  nameStyle?: 'lowercase' | 'typed' // How code writes node names
  metadata: WorkflowMetadata
  nodes: WorkflowNode[]
  edges: Edge[]
  entryNodeId: NodeId // ID of the first node to execute
  runtime?: WorkflowRuntime // Project files, dependencies, env and resources
  trigger?: WorkflowTrigger // How runs start: inputs, HTTP and schedules
}

interface WorkflowMetadata {
  name: string
  description?: string
  version: number // Integer, 1 or more
  createdAt: string // ISO timestamp
  updatedAt: string // ISO timestamp
}

interface WorkflowNode {
  id: NodeId // Unique within this workflow, e.g. "charge_card"
  type: NodeType // Built-in: "step", "branch", etc. Custom: "stripe"
  name: string // Human label shown on the canvas
  position?: { x: number; y: number } // Canvas layout; absent for code-made graphs
  version: string // Node definition semver, e.g. "1.0.0"
  provider?: string // Authoring provider hint, e.g. "cloudflare"
  data: Record<string, unknown> // Config values from the node's settings
  config?: StepConfig // Per-node retry / timeout overrides
}

interface StepConfig {
  retries?: {
    limit: number
    delay: number | string // e.g. "10 seconds"
    backoff?: 'constant' | 'linear' | 'exponential'
  }
  timeout?: number | string // Per-attempt timeout
}

interface Edge {
  id: EdgeId
  source: NodeId
  target: NodeId
  label?: string // Names the branch arm or container path the edge leads to
  sourceSide?: 'bottom' | 'right' // Canvas layout only
  targetSide?: 'top' | 'left' // Canvas layout only
}
```

`sourceSide` and `targetSide` are saved only when you pick a side by dragging an edge. Code generation ignores them.

A node's `version` records the definition version it was added with. Code generation does not read it: the template comes from the node version installed for the organization. See [Node versioning](../nodes/versioning.md).

## Runtime block

How a run starts is the optional `trigger` field: the inputs a run takes, the HTTP method, and the schedules. The canvas draws it as the Trigger node above the first node. It is not a graph node, and it is absent on a document whose node was removed. The code that answers is still handler modules (`handlers/fetch.ts`, `handlers/scheduled.ts`, `handlers/queue/<queue>.ts`), which call the node. Queue consumers stay provider deployment configuration (for Cloudflare, `queueConsumers`). See [Trigger node and handlers](../building-workflows/handlers.md) and the [IR schema](/api/ir-schema#trigger).

The optional `runtime` block holds everything beyond the graph:

| Field          | What it holds                                                                              |
| -------------- | ------------------------------------------------------------------------------------------ |
| `provider`     | The runtime the artifact targets, such as `cloudflare`                                     |
| `dependencies` | npm dependencies bundled at deploy: name to semver range                                   |
| `env`          | Declared environment variables (name, required, secret, description). No values            |
| `resources`    | Declared resources (a KV namespace, a queue), without resource ids                         |
| `files`        | Project files: `package.json`, `handlers/*` and your own code, importable as `#app/<path>` |
| `triggerCode`  | Deprecated. The old annotated entry source, kept so old versions can be converted          |

`files` is where the Code view keeps your code. `dependencies` feed the bundle.

## Scripts vs workflows

The `kind` discriminator on the IR distinguishes two artifact kinds. Both share the node graph and per-node generators; the difference is the wrapper and which nodes are valid. In the product, a `script` is called a function.

```typescript
type ArtifactIR = WorkflowIR | ScriptIR

interface ScriptIR extends Omit<WorkflowIR, 'kind'> {
  kind: 'script' // Required; the kind is the HTTP entry
}
```

The `kind` field on `WorkflowIR` is **optional** for back-compat: IRs saved before the discriminator existed continue to validate as workflows. `ScriptIR` requires `kind: 'script'` literally.

### Script constraints

`ScriptIR` rejects nodes that need a durable runtime. Functions run inside a request and have no instance lifecycle:

| Node             | Workflow | Script                |
| ---------------- | -------- | --------------------- |
| `step`           | Yes      | Yes                   |
| `branch`         | Yes      | Yes                   |
| `parallel`       | Yes      | Yes                   |
| `http_request`   | Yes      | Yes                   |
| `try_catch`      | Yes      | Yes                   |
| `loop`           | Yes      | Yes                   |
| `break`          | Yes      | Yes                   |
| `sub_workflow`   | Yes      | Yes (fire-and-forget) |
| `sub_script`     | Yes      | Yes                   |
| `sleep`          | Yes      | No                    |
| `sleep_until`    | Yes      | No                    |
| `wait_for_event` | Yes      | No                    |

`validateScript` rejects `sleep`, `sleep_until` and `wait_for_event` with a clear error. The canvas shows the same errors in **Check** when the artifact is a function.

### Validation dispatch

```typescript
import { validateArtifact } from '@awaitstep/ir'

const result = validateArtifact(ir) // dispatches on ir.kind
```

`validateArtifact` reads the `kind` field and dispatches to either `validateIR` (workflow) or `validateScript`. A missing `kind` is treated as `'workflow'`. Validation checks the schema, node and edge ids, cycles, unreachable nodes, branch paths, try/catch edges, loops, and per-node data such as a Sleep Until date or a sub-workflow target.

### Sub-workflow nodes in functions

In a function, `sub_workflow` is always fire-and-forget: there is no durable runtime to poll the child instance to completion. The generator emits a single `const X = await flow.startWorkflow({ ... })` that returns the provider's instance handle.

## Expressions

Nodes can reference the output of upstream nodes with the <code v-pre>{{nodeId.property}}</code> syntax. Expressions work in any `string`, `expression` or `textarea` setting. The grammar also allows array indexes (`[0]`), quoted keys (`["content-type"]`) and a fallback (`?? "none"`). See [Expressions](../building-workflows/expressions.md) for the full syntax and its errors.

An expression names the node by its `id`. Generated code uses a variable named after the node's display name, made unique when two nodes share a name. For the nodes **Fetch user** (id `fetch_user`) and **Fetch orders**:

```json
{
  "id": "fetch_orders",
  "type": "http_request",
  "name": "Fetch orders",
  "data": { "method": "GET", "url": "https://api.example.com/orders/{{fetch_user.id}}" }
}
```

generates:

```typescript
const fetch_user = await flow.inline('Fetch user (fetch_user)', () =>
  flow.http({ url: 'https://api.example.com/users/1' }),
)

const fetch_orders = await flow.inline('Fetch orders (fetch_orders)', () =>
  flow.http({ url: `https://api.example.com/orders/${fetch_user.id}` }),
)
```

Expressions are not checked by `validateIR`. They are checked when the workflow is generated (deploy or test run) and by **Check** at the bottom right of the canvas.

## Minimal IR example

```json
{
  "irVersion": 4,
  "nameStyle": "lowercase",
  "metadata": {
    "name": "Welcome Email",
    "version": 1,
    "createdAt": "2025-01-01T00:00:00Z",
    "updatedAt": "2025-01-01T00:00:00Z"
  },
  "entryNodeId": "fetch_user",
  "nodes": [
    {
      "id": "fetch_user",
      "type": "http_request",
      "name": "Fetch User",
      "position": { "x": 0, "y": 0 },
      "version": "1.0.0",
      "provider": "cloudflare",
      "data": {
        "method": "GET",
        "url": "https://api.example.com/users/42"
      }
    },
    {
      "id": "send_email",
      "type": "resend",
      "name": "Send Welcome Email",
      "position": { "x": 0, "y": 200 },
      "version": "1.1.0",
      "provider": "cloudflare",
      "data": {
        "action": "Send Email",
        "from": "hello@example.com",
        "to": "{{fetch_user.email}}",
        "subject": "Welcome!"
      }
    }
  ],
  "edges": [{ "id": "e1", "source": "fetch_user", "target": "send_email" }]
}
```

The `resend` node is a marketplace node: it must be installed for the organization before this workflow deploys.

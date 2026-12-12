# Nodes Overview

A node is a reusable, self-describing workflow building block. Every node on the canvas maps to a node definition that specifies:

- **What it does** — a name, description, and category
- **What it needs** — a config schema that drives the UI form automatically
- **What it produces** — a typed output schema that downstream nodes can reference via <code v-pre>{{nodeId.property}}</code>
- **How it runs** — one or more code templates, one per execution provider

The workflow generator wraps a step or custom node in `flow.step(...)` unless the node is set to run Inline. You never write retry or durability logic: the platform handles it.

## Two Kinds of Nodes

### Built-in Nodes

Built-in nodes are bundled with AwaitStep. They cannot be removed or overridden. There are 13 of them:

| Node             | Category     | Description                                |
| ---------------- | ------------ | ------------------------------------------ |
| `step`           | Control Flow | Run arbitrary TypeScript in a durable step |
| `branch`         | Control Flow | Conditional routing with multiple paths    |
| `parallel`       | Control Flow | Run multiple branches concurrently         |
| `loop`           | Control Flow | Repeat steps with forEach, while, or count |
| `break`          | Control Flow | Exit a loop or stop workflow execution     |
| `try_catch`      | Control Flow | Wrap steps in try/catch/finally            |
| `sleep`          | Scheduling   | Pause for a duration                       |
| `sleep_until`    | Scheduling   | Pause until a timestamp                    |
| `wait_for_event` | Scheduling   | Pause until an external event arrives      |
| `http_request`   | HTTP         | Make an HTTP API call                      |
| `sub_workflow`   | Control Flow | Trigger another workflow                   |
| `sub_script`     | Control Flow | Call another function/script               |

See [Built-in Nodes](./built-in.md) for the full reference.

The **Trigger** node on the canvas is not one of them. It is not a step in the graph: it is the workflow's `trigger`, which holds the inputs, HTTP method and schedules. See [Trigger node and handlers](../building-workflows/handlers.md).

### Custom Nodes

Custom nodes extend AwaitStep with integrations you write or install from the marketplace. They follow the same `NodeDefinition` schema as built-in nodes and are indistinguishable from built-ins once installed.

There are three sources for custom nodes:

- **Local nodes**: authored in your repository under `nodes/<node_id>/`.
- **Remote nodes**: installed for your organization from the AwaitStep marketplace or a custom registry.
- **Library nodes**: custom nodes published as versions from a project or workspace. They appear first in the node palette, in the **Custom nodes** group, with the id `custom:<itemId>`. They have a Cloudflare template only, and a deploy always uses the latest published version. See [Library](./library.md).

See [Custom Nodes](./custom-nodes.md) and [Marketplace](./marketplace.md) for details.

## The NodeDefinition Model

Every node — built-in or custom — is described by a `NodeDefinition` object.

```typescript
interface NodeDefinition {
  // Identity
  id: string // e.g. "stripe"
  name: string // e.g. "Stripe"
  version: string // Semver, e.g. "1.0.0"
  description: string // Max 120 chars
  category: Category
  tags?: string[]
  icon?: string // HTTPS URL to SVG icon
  docsUrl?: string
  author: string // GitHub username or org
  license: string // SPDX identifier

  // Schema
  configSchema: Record<string, ConfigTab> // tab id -> { label, fields }
  outputSchema: Record<string, OutputField>

  // Providers
  providers: Provider[] // Which platforms have templates

  // Optional
  dependencies?: Record<string, string> // npm deps required at runtime
  runtime?: {
    defaultTimeout?: string
    defaultRetries?: number
    idempotent?: boolean
    streaming?: boolean
  }
  deprecated?: boolean
  deprecationMessage?: string
  replacedBy?: string
}
```

`configSchema` maps a tab id to `{ label, fields }`. Each field is a
`ConfigField`; `showWhen: { field, in }` shows it only for some values of another
field, `flatObject` marks a `json` field of plain key–value pairs, and
`language` (`sql` or `json`) says what a text field holds.

`providers` lists the platforms a node declares templates for. Only Cloudflare has a provider package today, so only Cloudflare templates run. `id` matches `^[a-z][a-z0-9_-]*$`, and `category` is one of a fixed set of 21 values (see [Categories](#categories)). A node's settings are grouped into tabs: each `configSchema` entry has a `label` and its `fields`, and field names are unique across the tabs so saved node data stays one flat object. A field can carry `showWhen: { field, in }` so it appears only for the values of another field (usually `action`); a hidden field is not required and codegen leaves it out. A node's `configSchema` cannot declare the fields `inline`, `export` or `exportAs`: they are reserved for how a node runs and whether a function returns it, and `retries`/`output` are reserved tab ids.

## How Templates Work

A registry node has one template per version (`registry/nodes/<id>/<version>/template.ts`) and may override it per provider (`<version>/templates/<provider>.ts`). A local node uses `nodes/<id>/template.ts` or `nodes/<id>/templates/<provider>.ts`. A template is a plain TypeScript module that exports a default async function:

```typescript
export default async function (ctx) {
  // ctx.config — resolved config values
  // ctx.env    — environment variables and secrets
  return { result: ctx.config.input }
}
```

There is no `@awaitstep/node-sdk` package and no `NodeContext` type. The generator rewrites `ctx.config` reads into the step's params and `ctx.env` reads into the generated `env` object, then emits the template as a module and a `flow.step(...)` call.

### Template Rules

- Use Web APIs (`fetch`, `crypto`, `URL`). Cloudflare templates must not use `fs`, `path`, `process`, or `Buffer`.
- Never call durable primitives (`step.do`, `step.sleep`, `step.waitForEvent`) inside a template — the platform wraps your code.
- Always throw on errors. Never return `{ success: false }`.
- Access secrets via `ctx.env.VAR_NAME`, never via `ctx.config`.
- Never log secret values.

## Categories

| Category             | Example nodes                                                       |
| -------------------- | ------------------------------------------------------------------- |
| `Control Flow`       | branch, loop, parallel, try_catch                                   |
| `HTTP`               | http_request                                                        |
| `Scheduling`         | sleep, wait_for_event, google-calendar                              |
| `Payments`           | stripe, paddle, paypal, lemon-squeezy                               |
| `Email`              | resend, sendgrid, mailchimp, convertkit, direct-mail                |
| `Messaging`          | slack, discord, telegram, twilio, microsoft-teams                   |
| `Database`           | airtable, supabase, firebase-firestore, upstash-redis               |
| `Storage`            | s3                                                                  |
| `AI`                 | openai, anthropic, google-gemini, elevenlabs, perplexity, replicate |
| `Notifications`      | pagerduty                                                           |
| `Data`               | notion, google-sheets, hubspot                                      |
| `Utilities`          | github, jira, linear                                                |
| `CRM`                | activecampaign, salesforce                                          |
| `Analytics`          | datadog, segment, sentry                                            |
| `Project Management` | asana, monday, trello                                               |
| `E-commerce`         | shopify                                                             |
| `Customer Support`   | intercom, zendesk                                                   |
| `Forms`              | typeform                                                            |

`Authentication`, `Developer Tools` and `Internal` are also valid categories, with no registry node in them today.

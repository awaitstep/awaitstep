# Architecture

AwaitStep is a visual builder that compiles a graph into one of two artifact kinds: **workflows** (durable, instance-based, a portable `defineWorkflow` module) or **functions** (stateless, request-scoped, a portable `runGraph` module). A provider adapter supplies the deploy bootstrap. Cloudflare is the only provider shipped today. <Badge type="warning" text="Cloudflare Only" /> The system has four layers: a browser frontend, an API, a set of shared packages, and the runtime that executes deployed artifacts.

## System overview

```mermaid
graph TD
    subgraph Browser
        Canvas["Canvas (XYFlow)"]
        Code["Code (browser IDE)"]
    end

    subgraph API ["API"]
        Routes["API routes"]
        SSE["SSE stream (deploy progress)"]
    end

    subgraph Packages
        SDK["@awaitstep/sdk<br/>(runtime source · run tracker)"]
        IR["@awaitstep/ir<br/>(types · validation · expressions)"]
        Codegen["@awaitstep/codegen<br/>(code generation · transpile)"]
        ProviderCF["@awaitstep/provider-cloudflare<br/>(deploy · run control · bindings)"]
        DB["@awaitstep/db<br/>(schema · queries)"]
    end

    subgraph Runtime ["Cloudflare runtime"]
        Worker["Worker (generated)"]
        WF["Workflows engine"]
    end

    Canvas -->|IR| Routes
    Code -->|IR + project files| Routes
    Routes --> IR
    IR --> Codegen
    Codegen --> ProviderCF
    ProviderCF -->|wrangler deploy| Worker
    Worker --> WF
    Routes --> SSE
    Routes --> DB
```

The browser has two views of one graph: **Canvas** and **Code**. Both edit the same IR. Code is the browser IDE: it shows the step modules, your own project files (`#app/` imports), library modules (`#modules/` imports), `package.json` and the `handlers/` folder. See [Code view](../building-workflows/code-view.md).

## Package dependency flow

Packages follow a one-way dependency graph. No circular dependencies are permitted.

```mermaid
graph LR
    SDK["@awaitstep/sdk"] --> IR["@awaitstep/ir"]
    SDK --> Codegen["@awaitstep/codegen"]
    SDK --> CF["@awaitstep/provider-cloudflare"]
    IR --> Codegen
    Codegen --> CF
    DB["@awaitstep/db"] -.->|standalone| API["apps/api"]
    CF --> API
    IR --> API
```

- `@awaitstep/sdk`: the runtime source copied into every bundle (`awaitstep/runtime.ts`), `StepConfig`, and the run tracker that reports a run's progress.
- `@awaitstep/ir`: IR types, Zod schemas, expression parser, IR validation, node registry, and all 13 built-in node definitions.
- `@awaitstep/codegen`: the `WorkflowProvider` interface, DAG traversal, variable name sanitization, per-node generators and TypeScript transpilation.
- `@awaitstep/provider-cloudflare`: the `WorkflowProvider` implementation for Cloudflare. It generates the bundle, detects bindings, deploys with wrangler, and controls runs.
- `@awaitstep/db`: Drizzle ORM schema and query helpers. Standalone.
- `@awaitstep/templates`: the workflow templates offered in the editor.
- `@awaitstep/node-cli`: the tooling behind `pnpm nodes:generate` and `pnpm nodes:build` for local nodes.

Authentication lives in the API app (`apps/api/src/auth`), not in a package.

## Provider model

The `WorkflowProvider` interface in `@awaitstep/codegen` abstracts over execution backends. The main methods:

| Method                                             | Purpose                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------- |
| `validate(ir)`                                     | Validate the IR against provider-specific constraints                           |
| `generate(ir, config)`                             | Produce a `GeneratedBundle`: the files to compile and deploy                    |
| `deploy(bundle, config, run?)`                     | Deploy the bundle. Never throws; a failure or a cancel comes back in the result |
| `trigger(deploymentId, params, config, opts?)`     | Start a run through the provider's API                                          |
| `sendEvent?(input)`                                | Send an event to a waiting run through the provider's API                       |
| `controlRun?(action, input)`                       | Pause, resume or terminate one run                                              |
| `flushRun?(request)` / `flushOwnRun?(run)`         | Ask a run's tracker to report now (used after a control button)                 |
| `hasInstance?(instanceId, config)`                 | Whether the provider has a run instance with that id                            |
| `callFunction?(request, fetcher?)`                 | Call a deployed function's URL from the server                                  |
| `destroy(deploymentId, config)`                    | Delete a deployed worker                                                        |
| `verifyCredentials` / `getDefaultDeploymentConfig` | Check an account's credentials, and give a deploy its starting settings         |

There is no status poll on the interface. A run's status comes from a run tracker inside the deployed code, which reports to AwaitStep's database (see [Run lifecycle](./run-lifecycle.md)).

Only the Cloudflare adapter exists. Node definitions list `inngest`, `temporal` and `stepfunctions` in their `providers` field, but no package implements them. Adding a provider means adding a `packages/provider-*` package that implements this interface.

## Data flow

1. You build an artifact on the canvas or in Code. When you save, the IR is stored as a new version.
2. On deploy, the API validates the IR (`@awaitstep/ir`), then calls the provider's `generate()`. Workflows compile to a portable workflow module (`flow.step` primitives) plus a provider entry that implements the runtime host. Functions compile to a `runGraph(env, event)` function called by your `handlers/fetch.ts`. A workflow that imports a provider-scoped primitive (`#awaitstep/cloudflare`) or needs a binding the target cannot supply is refused before generation.
3. The provider compiles every TypeScript file to JavaScript, detects the Cloudflare bindings needed, writes a `wrangler.json` (with or without a `workflows` entry, depending on kind), and runs `wrangler deploy` in a temporary directory (self-hosted) or in a build container (AwaitStep Cloud).
4. Deploy progress streams back to the browser as Server-Sent Events.
5. At runtime, Cloudflare executes the generated Worker. Workflows go through the Workflows engine with durable state. Functions answer HTTP requests directly with no persistent state.

## Key design decisions

**IR as the source of truth.** Generated code is never stored in the database. The IR is the only persistent representation of an artifact. Code is regenerated on every deploy.

**Single graph, two artifact kinds.** Workflows and functions share the same node graph and the same provider-neutral per-node generators. Only the wrapper differs (`defineWorkflow` or `runGraph`), and a few nodes (`sleep`, `sleep_until`, `wait_for_event`) are rejected for functions at validation time.

**Provider isolation.** Generation, deploy and run control go through `WorkflowProvider`. The entry points choose the Cloudflare deployer, and a few routes import Cloudflare's OAuth and token-scope helpers directly. Everything else Cloudflare-specific lives in `@awaitstep/provider-cloudflare`.

**Web-API-only templates.** Custom node templates for Cloudflare must use Web APIs only (`fetch`, `crypto`, `URL`). No Node.js APIs. This keeps templates running correctly in V8 isolates.

**Throw on errors.** Node templates and step code must throw on failure. In a workflow, every step is wrapped in `flow.step()` unless it is marked Inline, and an HTTP node unless its **Durable** switch is off. The provider host maps `flow.step()` to the platform's own durable step, with automatic retries. In a function, an error propagates to your `handlers/fetch.ts`, which decides the response.

---
title: Project Structure
---

# Project Structure

AwaitStep is a pnpm monorepo. The directories of the workspace:

```
awaitstep/
├── apps/
│   ├── api/                  ← Hono API server (Cloudflare Worker or Node.js)
│   ├── web/                  ← The dashboard: React SPA (Vite, TanStack Router)
│   ├── docs/                 ← This documentation site (VitePress)
│   └── www/                  ← The marketing site (Astro)
├── packages/
│   ├── ir/                   ← Workflow IR types, schema, validation, expressions, built-in node definitions
│   ├── sdk/                  ← The runtime source copied into every generated bundle, and the run tracker
│   ├── codegen/              ← Provider interface, code generator contract, graph code generation
│   ├── provider-cloudflare/  ← Cloudflare Workflows provider: code generation, deploy, run control
│   ├── db/                   ← Drizzle ORM schema, migrations and database adapters
│   ├── email/                ← Email templates and rendering
│   ├── storage/              ← Image storage and checks for uploaded images
│   ├── templates/            ← Workflow templates offered in the dashboard
│   ├── theme/                ← Shared CSS and fonts
│   ├── release-notes/        ← The "What's new" notes bundled into the app
│   └── node-cli/             ← CLI for creating and building local nodes
├── registry/                 ← The official nodes (registry/nodes/<id>/), with their scripts and validator
├── nodes/                    ← Generated bundles of your local nodes
├── skills/                   ← The Agent Skills pack (see For AI agents)
├── scripts/                  ← Install scripts and repository tooling
├── docs/                     ← Reference Markdown kept in the repository
└── tooling/
    └── tsconfig/             ← Shared TypeScript configs
```

The ESLint config is `eslint.config.js` at the repository root. To see the current list, run `ls apps packages`.

## apps/api

The API server is built with [Hono](https://hono.dev) and runs on Cloudflare Workers and on Node.js.

| Path                  | Purpose                                                                                                  |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| `src/app.ts`          | `createApp`: builds the Hono app from the dependencies it is given, and handles errors                   |
| `src/routes/`         | Route handlers, one file per resource group. `routes/index.ts` registers them with the keys' permissions |
| `src/middleware/`     | Auth, API key permissions, rate limiting, scope and access checks                                        |
| `src/lib/`            | Shared logic, such as `workflow-prepare.ts` (the deploy checks) and `provider-registry.ts`               |
| `src/entry/serve.ts`  | Node.js entry: reads env vars, creates the database connection, starts the server                        |
| `src/entry/dev.ts`    | Development entry (`pnpm dev`)                                                                           |
| `src/entry/worker.ts` | Cloudflare Worker entry                                                                                  |

Route files are thin. They call methods on the `WorkflowProvider` interface and return responses. Entry files are the only ones that read environment variables.

## apps/web

The dashboard. Key directories:

| Path              | Purpose                                             |
| ----------------- | --------------------------------------------------- |
| `src/routes/`     | TanStack Router file-based routes                   |
| `src/components/` | Components by domain (canvas, ide, deploy, runs, …) |
| `src/stores/`     | Zustand stores                                      |
| `src/lib/`        | API clients, helpers and type helpers               |

## packages/ir

The IR package defines the Workflow IR types and the logic that works on them:

| Path                     | Purpose                                                   |
| ------------------------ | --------------------------------------------------------- |
| `src/types.ts`           | `WorkflowIR`, `WorkflowNode`, `Edge` and related types    |
| `src/schema.ts`          | Zod validation schema                                     |
| `src/validate.ts`        | Semantic validation, such as cycles and unreachable nodes |
| `src/expressions/`       | Expression parsing, checking and resolving                |
| `src/node-definition.ts` | `NodeDefinition`, `ConfigField`, `OutputField` types      |
| `src/bundled-nodes/`     | Built-in node definitions                                 |
| `src/key-permissions.ts` | The API key resources and actions                         |

## packages/codegen

Defines the `WorkflowProvider` interface (`src/provider.ts`), the `CodeGenerator` contract (`src/code-generator.ts`) and the provider-neutral code generation for the graph (`src/graph/`). Provider packages implement the interfaces. See [Adding Providers](./adding-providers.md).

## packages/provider-cloudflare

The Cloudflare provider: generates the deploy bundle for Cloudflare Workflows and deploys it.

| Path                      | Purpose                                                      |
| ------------------------- | ------------------------------------------------------------ |
| `src/adapter.ts`          | `CloudflareWorkflowsAdapter`, the `WorkflowProvider`         |
| `src/codegen/generate.ts` | `CloudflareCodeGenerator`                                    |
| `src/codegen/generators/` | One file per node type                                       |
| `src/codegen/bindings.ts` | Detects the Cloudflare resource bindings a workflow needs    |
| `src/api.ts`              | Cloudflare REST client types for instance status and listing |
| `src/naming.ts`           | Worker names, from the workflow ID                           |
| `src/deploy/`             | The deploy steps                                             |

## packages/sdk

`@awaitstep/sdk` holds the runtime that generated code imports as `#awaitstep/runtime` (`src/runtime.ts`) and the run tracker that reports each run to AwaitStep. Its source is copied into every generated bundle.

## packages/db

Drizzle ORM schema and migrations. Never import the database client directly in app code. It is injected through the app factory.

## registry/ and nodes/

The official nodes live in `registry/nodes/<id>/`:

```
registry/nodes/weather/
├── icon.svg
├── base.json
└── 1.0.0/
    ├── overrides.json
    └── template.ts
```

A local node for one instance lives in `nodes/<id>/` as `node.json` and `template.ts`. The `nodes/` directory also holds the generated `nodes.local.json` and `registry.json`.

See [Adding Nodes](./adding-nodes.md) for how to create a node.

## Dependency rules

Packages must not have circular dependencies. The workspace dependencies between packages are:

```
sdk
ir       → sdk
codegen  → ir, sdk
provider-cloudflare → codegen, ir, sdk
release-notes → ir
templates → ir
node-cli  → ir
db, email, storage, theme  (no dependency on other AwaitStep packages)
```

App code (`apps/api`, `apps/web`) may import from any package. Packages must not import from apps.

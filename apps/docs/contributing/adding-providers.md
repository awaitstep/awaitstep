---
title: Adding Providers
---

# Adding Providers

A **provider** is a workflow execution backend. AwaitStep ships one, `cloudflare`. This guide says what a new provider implements, where it is registered and what to test. The Cloudflare provider in `packages/provider-cloudflare` is the working example for each step.

## Overview

Adding a provider takes:

1. A package `packages/provider-<name>` with a class that implements `WorkflowProvider`.
2. A `CodeGenerator` for the graph, if your provider generates code the way Cloudflare does.
3. Node templates for the provider in each registry node that supports it.
4. An entry in the API's provider registry.
5. An entry in the dashboard's list of providers an account can be connected from.
6. Tests.

Provider-specific logic (API calls, credential checks, deploy validation) lives in `packages/provider-<name>`. API routes call methods on the `WorkflowProvider` interface only, so a new provider must not need changes to route files.

## The WorkflowProvider interface

`WorkflowProvider` is defined in `packages/codegen/src/provider.ts` and exported from `@awaitstep/codegen`. Read that file for the exact types and the comment on each member. The members fall into groups.

**Required**

| Member                                            | What it does                                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `name`                                            | The provider's id. It must equal the key you register it under.                                                                    |
| `deploymentConfigSchema`                          | Validates a deploy's settings.                                                                                                     |
| `getDefaultDeploymentConfig(kind?)`               | The settings a deploy starts from, for a workflow or a function (`'script'`).                                                      |
| `buildDeploymentConfigPreview(config)`            | What the deploy page shows about those settings.                                                                                   |
| `validate(ir)`                                    | Checks an IR for this provider. It handles both workflows and functions, by `ir.kind`.                                             |
| `verifyCredentials(config)`                       | Checks that an account's credentials work.                                                                                         |
| `generate(ir, config?)`                           | Builds the deploy bundle (`GeneratedBundle`) for a workflow or a function.                                                         |
| `deploy(bundle, config, run?)`                    | Deploys the bundle. It never throws: a failure or a cancel comes back in the result.                                               |
| `trigger(deploymentId, params, config, options?)` | Starts a run through the provider's API and returns its `instanceId`. An `instanceId` already in use throws `InstanceExistsError`. |
| `destroy(deploymentId, config)`                   | Takes a deployment down.                                                                                                           |

**Optional.** A provider that lacks one has the matching feature switched off:

| Member                                                         | What it does                                                                                                                                     |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `capabilities`                                                 | Describes handler kinds, binding kinds and import schemes, so shared UI does not hardcode names. Without it a provider is treated as fetch-only. |
| `supportedBindingKinds`, `requirements`, `supportsRequirement` | Say what the provider can supply, so the deploy check can refuse the rest.                                                                       |
| `nodeProviders`                                                | Other providers whose nodes this one runs as its own.                                                                                            |
| `deploymentConfigUiSchema`                                     | Describes the deploy settings form.                                                                                                              |
| `deploymentName(workflowId)`                                   | The name of the deployed resource.                                                                                                               |
| `isInternalEnvVar(name)`                                       | Env names the provider uses itself and must not pass to user code.                                                                               |
| `validateCredentials`, `inspectCredentials`                    | Refuse a credential shape early, and report status, expiry and reachable accounts.                                                               |
| `controlRun(action, input)`                                    | Pause, resume or terminate one run.                                                                                                              |
| `sendEvent(input)`                                             | Send an event to a waiting run. An unknown instance throws `RunGoneError`.                                                                       |
| `hasInstance(instanceId, config)`                              | Whether the provider has that run instance.                                                                                                      |
| `callFunction`, `canCallUrl`, `runUrl`                         | Call a deployment's URL from the server, and decide which URLs are callable.                                                                     |
| `flushRun`, `flushOwnRun`, `tracksRuns`                        | Ask a run's tracker to report now.                                                                                                               |
| `convertHandlers`, `applyHandlerDeclarations`                  | Convert the older annotated entry-handler source into handler modules.                                                                           |

A run's status is not a provider method. The deployed code carries a run tracker that reports each run to AwaitStep (see [Run Lifecycle](../concepts/run-lifecycle.md)). The provider's part is to start runs, and to pause, resume, terminate and send events when asked.

A provider can also implement `LocalDevProvider` (`startLocalDev`, `stopLocalDev`, `triggerLocalDev`, `localDevInstance`, `readLocalDevLogs`). `supportsLocalDev` tells the two apart.

## The CodeGenerator interface

```typescript
// packages/codegen/src/code-generator.ts
interface CodeGenerator {
  readonly name: string
  generateWorkflow(ir: WorkflowIR): string
  generateScript(ir: ScriptIR): string
}
```

`generateWorkflow` is for a workflow (`kind: "workflow"`) and `generateScript` for a function (`kind: "script"`). `CloudflareCodeGenerator` in `packages/provider-cloudflare/src/codegen/generate.ts` implements both. The provider's `generate()` calls into the generator and returns a `GeneratedBundle`: an `entry` path and a list of `files`, each with a `path`, `source` and `role`.

## The runtime host

Generated workflow code is provider-neutral. It imports `#awaitstep/runtime` (`defineWorkflow`, `flow.step`, `flow.sleep` and so on), which comes from `packages/sdk/src/runtime.ts` and is copied into every bundle. The provider's `generate()` adds a bootstrap, which for Cloudflare is `worker.ts`, and the bootstrap gives the runtime a `WorkflowHost`:

```typescript
// packages/sdk/src/runtime.ts
interface WorkflowHost extends PlatformHost {
  mark?(name: string, what: InlineMark | 'failed', error?: unknown): void
  do<T>(name: string, config: StepConfig | undefined, fn: StepCallback<T>): Promise<T>
  sleep(name: string, duration: Duration): Promise<void>
  sleepUntil(name: string, at: Date | number): Promise<void>
  waitForEvent<T>(name: string, options: WaitForEventOptions): Promise<T>
}
```

`PlatformHost` adds the calls between workflows and functions: `startWorkflow`, `workflowStatus`, `getInstance` and `callScript`. Cloudflare maps these onto `step.do`, `step.sleep`, `step.sleepUntil` and `step.waitForEvent` of its own workflows runtime.

Provider-only capabilities are imported from `#awaitstep/<provider>`, today `#awaitstep/cloudflare`. The import is the declaration: a workflow that imports it can only be deployed to that provider. `prepareWorkflow` joins the shared analyzer's requirements with the provider's `requirements()` and checks them with `supportsRequirement` before `generate()` runs. An incompatible target is refused with `400` and a message that names the requirement.

## Step-by-step

### 1. Create the package

Copy the layout of `packages/provider-cloudflare`: a `package.json` with `build`, `test`, `type-check` and `lint` scripts, a `tsconfig.json` that extends `../../tooling/tsconfig/base.json`, and `src/index.ts`. Depend on `@awaitstep/codegen`, `@awaitstep/ir` and `@awaitstep/sdk` as `workspace:*`. Export your provider class and generator from `src/index.ts`.

### 2. Implement the code generator

Write a class that implements `CodeGenerator`, and have the provider's `generate()` return a `GeneratedBundle` built from it. Dispatch on `ir.kind` for workflow and function. A node's step code is its own module (`steps/<id>.ts`), and the generated workflow calls it, so the generator emits the calls and does not inline the code. Read the Cloudflare generators in `src/codegen/generators/` for each node type.

### 3. Implement the provider

Implement `WorkflowProvider` from the tables above. Start with the required members, and add the optional ones your runtime can support.

### 4. Add node templates

For each registry node the provider supports, add a `<version>/templates/<name>.ts` file (or `nodes/<id>/templates/<name>.ts` for a local node):

```typescript
// registry/nodes/weather/1.1.0/templates/myruntime.ts
export default async function (ctx) {
  const res = await fetch(ctx.config.url, { method: ctx.config.method })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return { status: res.status, body: await res.text(), headers: {} }
}
```

Add `"myruntime"` to the `providers` array in the node's `base.json`, or in the version's `overrides.json` when only that version supports it. The registry validator refuses a provider that has no template, and a provider id that does not match `^[a-z][a-z0-9-]*$`.

### 5. Register the provider in the API

In `apps/api/src/lib/provider-registry.ts`, add the provider to the `BUILT_IN` table, which maps an id to a `ProviderFactory`:

```typescript
const BUILT_IN: Readonly<Record<string, ProviderFactory>> = {
  cloudflare: (options) => new CloudflareWorkflowsAdapter({/* … */}),
  myruntime: (options) => new MyRuntimeProvider(/* … */),
}
```

Add `@awaitstep/provider-myruntime` to `apps/api/package.json` as `workspace:*`. The id must match `^[a-z][a-z0-9-]*$`, and the provider's `name` must equal it. Built-in providers accept account connections. A provider supplied by an extension is registered through the extension's `providers` instead, and is connectable only if the extension lists it in `connectableProviders`.

### 6. List it in the dashboard

The providers that **Add account** offers are the `NEW_ACCOUNT_PROVIDERS` list in `apps/web/src/components/connections/new-account/providers.ts`. A new one is one entry there: an `id`, a `name`, a `description`, an optional logo, the button label (`submitLabel`) and a `Connect` component that collects the account's details.

### 7. Add tests

- Test the generator and the bundle for each node type. The Cloudflare examples are in `packages/provider-cloudflare/src/__tests__/codegen/` (for example `generate.test.ts`, `generate-bundle.test.ts` and `generate-script.test.ts`).
- Test the provider's methods, as in `packages/provider-cloudflare/src/__tests__/adapter.test.ts`.
- Test the registration, as in `apps/api/src/__tests__/provider-registry.test.ts`.
- Run `pnpm --filter @awaitstep/registry validate` after you add templates to nodes.

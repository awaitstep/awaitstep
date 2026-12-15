# Generated modules

Everything under `awaitstep/` is generated and read-only. `worker.*` re-exports
`#awaitstep/entry`. Import a generated module through its `#awaitstep/` name.
A deploy bundle's exact exports are visible in its source; `GET /source` is the
presentation view and can omit provider helpers (see below).

| Import                  | Where                         | Exports / use                                                                                                                                                                                                                                                                                                                                                |
| ----------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `#awaitstep/runtime`    | every artifact                | Workflow and function primitives and handler contexts: `defineWorkflow`, `createWorkflowContext`, `createInlineHost`, `httpRequest`, `HttpError`, `waitForEventOrTimeout`, `stepArgs`, `sendInstanceEvent`, and types such as `WorkflowEvent`, `StepConfig`, `StepAttempt`, `FetchContext`, `QueueContext`, `ScheduledContext`, `WorkflowHost`.              |
| `#awaitstep/workflow`   | workflows                     | Deploy-bundle helpers `startWorkflow`, `workflowStatus`, `getInstance`, `sendEvent` and `AWAITSTEP_RETENTION`; handlers import these. The module's default export is the workflow definition.                                                                                                                                                                |
| `#awaitstep/function`   | functions                     | `runGraph` (the handler calls it); the deploy bundle also exports the `Env` interface here.                                                                                                                                                                                                                                                                  |
| `#awaitstep/env`        | every artifact                | The generated `Env` interface: env names as `string`, and each declared binding with its Worker type (`DB: D1Database`), the binding winning over a variable it shares a name with (a Function's deploy bundle also exports it from `#awaitstep/function`). The editor also declares `Env` globally, so step and handler code can name it without an import. |
| `#awaitstep/trigger`    | artifacts with a Trigger node | `type Inputs`, `readInputs(request)`, `runInputs(params)`, `runTrigger(env, params)` and the default HTTP trigger.                                                                                                                                                                                                                                           |
| `#awaitstep/inputs`     | artifacts with a Trigger node | `validateInputs`, the input types and the validator the trigger uses.                                                                                                                                                                                                                                                                                        |
| `#awaitstep/cloudflare` | code that imports it          | `defineCloudflare`, `binding`, the accessors `kv`, `d1`, `r2`, `queue`, `service`, `workflow`, `ai`, `vectorize`, `analyticsEngine`, `hyperdrive`, `browser`, and the Cloudflare binding types. Importing it makes the workflow Cloudflare-only.                                                                                                             |

Generated for the worker, not for your code: `#awaitstep/entry` (the provider
bootstrap), `#awaitstep/schedule` (schedule helpers), `#awaitstep/platform`
(the Cloudflare platform adapter) and the `awaitstep/run-tracker*` modules.

## What a source read shows

`GET /workflows/:id/source` is the provider-neutral presentation bundle: the
portable graph, its modules and the project files, without the provider entry
or platform adapters. It can lack `#awaitstep/cloudflare` and the workflow
helper exports, and its `requirements` omit provider-derived bindings. An
import diagnostic from that read can therefore disagree with
`POST /source/check`, which checks the deployable bundle and is the
authoritative check. Use the source read to read code; use the check to judge
it. The Code editor's TypeScript service has its own declarations for these
modules (see type-checking).

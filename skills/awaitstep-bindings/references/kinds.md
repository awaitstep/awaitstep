# Binding kinds

The declaration and the connection mapping use the same logical name. The kind
is one of these:

| Kind               | Profile declaration                    | Connection needs           | Required to deploy | Local test            |
| ------------------ | -------------------------------------- | -------------------------- | ------------------ | --------------------- |
| `kv`               | `{ kind: 'kv' }`                       | `resourceId`: namespace ID | yes                | emulated              |
| `d1`               | `{ kind: 'd1' }`                       | `resourceId`: database ID  | yes                | emulated              |
| `r2`               | `{ kind: 'r2', bucket: 'assets' }`     | `resourceName`: bucket     | no                 | emulated              |
| `queue`            | `{ kind: 'queue', queue: 'jobs' }`     | `resourceName`: queue      | no                 | emulated              |
| `service`          | `{ kind: 'service', service: 'api' }`  | `resourceName`: Worker     | no                 | not emulated          |
| `ai`               | `{ kind: 'ai' }`                       | —                          | no                 | not emulated          |
| `vectorize`        | `{ kind: 'vectorize', index: 'docs' }` | `resourceName`: index      | no                 | not emulated          |
| `analytics_engine` | `{ kind: 'analytics_engine' }`         | —                          | no                 | not emulated          |
| `hyperdrive`       | `{ kind: 'hyperdrive' }`               | `resourceId`: config ID    | yes                | needs a test database |
| `browser`          | `{ kind: 'browser' }`                  | —                          | no                 | not emulated          |

`workflow` is not a declaration: Call Workflow adds its own. A Call Function
adds a `service` binding the same way.

In the workflow itself, `runtime.resources` uses
`{ name, kind, provider: 'cloudflare', resourceName? }`; use `resourceName` for
r2/queue/vectorize/service. The accessor names are the same as the kinds,
except Analytics Engine, whose accessor is `analyticsEngine`.

## Where the name comes from

For R2, Queue, Vectorize and Service a missing mapping does not fail the deploy;
the Worker is wired to a name anyway. In order:

1. the connection mapping (`resourceName`, or `resourceId` for these kinds too);
2. the declaration's name field (`bucket`, `queue`, `index`, `service`, or
   `resourceName` in `runtime.resources`);
3. a default derived from the binding name: R2, Vectorize and Service lowercase
   it; a Queue drops a leading `QUEUE_` (or `QUEUE`), lowercases, then turns
   underscores into hyphens (`QUEUE_EMAILS` → `emails`, `QUEUE_FOO_BAR` →
   `foo-bar`). Because lowercasing happens first, camelCase is not split.

Declare the real name unless that default is exactly the resource's name;
Cloudflare's own naming rules still apply.

For KV, D1 and Hyperdrive a mapping (or the older `<NAME>_BINDING_ID` workflow
variable) is required; there is no default. A mapping whose `kind` differs from
the declaration fails the deploy: "Binding 'KV_USERS' is mapped as d1, but the
workflow declares kv".

## Local test

A test session runs without a connection or a mapping:

- KV, D1, R2 and Queues use wrangler's local emulation.
- Hyperdrive connects straight to a **test database** set for that binding on that
  workflow. Without one the session does not start:
  `422 "HYPERDRIVE needs a test database. Set one under Bindings, or test the deployed version."`
  You cannot set it with a key: ask the person to, in the dashboard
  (Bindings on the canvas → Set test database). It is a real database, usually
  production or a replica, so a test run's writes are real: say so before you
  trigger one that writes.
- Workers AI, Vectorize, Analytics Engine, Browser, Service and
  sub-workflow bindings are not emulated; calls to them may fail. A test session
  prints no warnings (local dev does), but its answer names the steps that call
  another workflow or function (`callsNotRun`). Those calls don't run, even if
  the step shows as complete: test them on the deployed version.
- A mapping is only read at deploy.

## What the checks say

`POST /source/check` reports each detected binding as a `binding` requirement;
its `id` is the kind and its `name` the binding name. The deploy refuses a
missing ID at `DETECTING_BINDINGS` with "Binding 'KV_USERS' is not mapped for
this deployment connection — map the KV namespace in Bindings" (the older path
adds "or set 'KV_USERS_BINDING_ID'"). A profile usage that disagrees with its
declaration reports `Binding "KV_USERS" is declared as kv but used as d1`. A
declaration in `runtime.resources` that disagrees with a profile reports
`Binding "KV_USERS" is declared as kv but the provider profile uses d1`.

A binding declared (in `runtime.resources` or a profile) as `WORKFLOW` or
starting with `AWAITSTEP_`, in any case, reports `Binding
"AWAITSTEP_DB" uses a name AwaitStep keeps for itself (WORKFLOW and names
starting with AWAITSTEP_); rename it`. Code may still read those names. A declared binding that
shares its name with one of the workflow's variables or secrets is reported
by `source/check`, and a deploy, test session or local run refuses it with "Binding 'DB' has the same name as a
variable or secret — rename one, both are read as env.DB". A name only the
legacy `env.` prefix scan found is not checked: when one of the workflow's
variables has that name it is the variable, and no binding is made for it.

## Types in Code

The generated `#awaitstep/env` module lists each declared binding with its
Worker type (`DB: D1Database;`, `KV_USERS: KVNamespace;`), plus `WORKFLOW` and
each Call Workflow or Call Function binding, so handler code
typed with `Env` from it can take `env` from its context and call `d1(env, 'DB')`
(the first argument must be written `env`). A name only the
legacy `env.` prefix scan finds stays a `string` there. A binding added but
not yet saved appears there after Save.

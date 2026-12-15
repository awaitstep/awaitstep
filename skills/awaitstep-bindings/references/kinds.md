# Binding kinds

The declaration and the connection mapping use the same logical name. The kind
is one of these:

| Kind               | Profile declaration                    | Connection needs           | Required to deploy | Local test   |
| ------------------ | -------------------------------------- | -------------------------- | ------------------ | ------------ |
| `kv`               | `{ kind: 'kv' }`                       | `resourceId`: namespace ID | yes                | emulated     |
| `d1`               | `{ kind: 'd1' }`                       | `resourceId`: database ID  | yes                | emulated     |
| `r2`               | `{ kind: 'r2', bucket: 'assets' }`     | `resourceName`: bucket     | no                 | emulated     |
| `queue`            | `{ kind: 'queue', queue: 'jobs' }`     | `resourceName`: queue      | no                 | emulated     |
| `service`          | `{ kind: 'service', service: 'api' }`  | `resourceName`: Worker     | no                 | not emulated |
| `ai`               | `{ kind: 'ai' }`                       | —                          | no                 | not emulated |
| `vectorize`        | `{ kind: 'vectorize', index: 'docs' }` | `resourceName`: index      | no                 | not emulated |
| `analytics_engine` | `{ kind: 'analytics_engine' }`         | —                          | no                 | not emulated |
| `hyperdrive`       | `{ kind: 'hyperdrive' }`               | `resourceId`: config ID    | yes                | not emulated |
| `browser`          | `{ kind: 'browser' }`                  | —                          | no                 | not emulated |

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
- Workers AI, Vectorize, Analytics Engine, Hyperdrive, Browser, Service and
  sub-workflow bindings are not emulated; calls to them may fail. A test session
  prints no warnings (local dev does).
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

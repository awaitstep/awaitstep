---
name: awaitstep-bindings
description: >-
  Declare, map and use Cloudflare bindings in an AwaitStep workflow through the REST API: KV namespace, D1 database, R2 bucket, Queue, Workers AI, Vectorize, Analytics Engine, Hyperdrive, Browser Rendering and service bindings. Covers providers/cloudflare.ts, runtime.resources, kv(env, 'NAME') accessors, per-connection resource IDs in the deployment config, env.NAME, local emulation and deploy errors. Use when a workflow reads a Cloudflare resource or a deploy says a binding is not mapped.
license: Apache-2.0
compatibility: Needs an AwaitStep instance and an access key with workflows:read and workflows:write, plus workflows:deploy for connection mappings and library:read for GET /source. Cloudflare provider only; the API does not list the account's Cloudflare resources. Read GET /workflows/:id/project, the current version and GET /workflows/:id/deploy-connections for the live contract.
---

# Cloudflare bindings

A binding is a name your code reads on `env` that the Worker is given as a
Cloudflare resource: a KV namespace, D1 database, R2 bucket, Queue, Workers AI,
Vectorize index, Analytics Engine dataset, Hyperdrive config, Browser Rendering
binding or service binding. Declare the name and kind with the workflow; map
the physical resource on the connection you deploy to. Declaring needs no
account; the mapping does.

Secrets and variables are read as `env.NAME` too, but they are environment
variables, not bindings — see the [variables reference](https://docs.awaitstep.dev/skills/awaitstep/references/variables.md).
Call Workflow and Call Function targets get their own `workflow`/`service`
binding from the node. Do not declare those.

Read `references/kinds.md` before choosing a kind: it has the declaration
field and required mapping for each, the name defaults, local-test behaviour
and the errors. Read `references/examples.md` for a complete D1 walkthrough
(declare, map, use and check).

## 1. Read the workflow

```bash
: "${AWAITSTEP_API_URL:?set AWAITSTEP_API_URL}"
: "${AWAITSTEP_API_KEY:?set AWAITSTEP_API_KEY}"
SCOPE="${AWAITSTEP_SCOPE:-}"
AUTH="Authorization: Bearer $AWAITSTEP_API_KEY"

curl -sS "$AWAITSTEP_API_URL/workflows/$WF/project$SCOPE" -H "$AUTH"
curl -sS "$AWAITSTEP_API_URL/workflows/$WF/full$SCOPE" -H "$AUTH" \
  | jq -r '.version.ir' | jq '.runtime'
curl -sS "$AWAITSTEP_API_URL/workflows/$WF/files/providers/cloudflare.ts$SCOPE" -H "$AUTH"
```

The project tree gives each project file's hash and whether
`providers/cloudflare.ts` exists; the file read is `404` when it does not, and
its `ETag` is the hash. `runtime.resources` in the current version may already
declare bindings — the canvas Bindings panel writes them there. Step code may
also declare one by calling an accessor. Keep every existing declaration and
kind: one binding name has one kind.

## 2. Declare the binding

Write it in one place. The provider profile in `providers/cloudflare.ts` is the
usual one:

```ts
import { defineCloudflare } from '#awaitstep/cloudflare'

export default defineCloudflare({
  bindings: {
    KV_USERS: { kind: 'kv' },
    DB_ORDERS: { kind: 'd1' },
    BUCKET_UPLOADS: { kind: 'r2', bucket: 'uploads' },
    QUEUE_EMAILS: { kind: 'queue', queue: 'emails' },
    AI: { kind: 'ai' },
  },
})
```

Keep any `wrangler` overrides and the other bindings in the file. The API takes
the whole file: create with `If-None-Match: *` when the read was `404`, else
replace with `If-Match` and the hash. After saving the file as
`cloudflare-profile.ts`:

```bash
curl -sS -X PUT "$AWAITSTEP_API_URL/workflows/$WF/files/providers/cloudflare.ts$SCOPE" \
  -H "$AUTH" -H 'Content-Type: application/json' -H 'If-Match: "<hash>"' \
  -d "$(jq -Rs '{source: .}' cloudflare-profile.ts)"
```

The profile is read statically: it takes object literals only. A binding name
is a JavaScript identifier (letters, digits and underscores, not starting with a
digit). The profile parser also accepts `$`; `runtime.resources` rejects it, so
use letters, digits and underscores in a name. `WORKFLOW` and names starting
with `AWAITSTEP_` are kept for AwaitStep: a declaration with one is refused.
Bindings, variables and secrets all land on one `env`, so a binding cannot
share its name with one of the workflow's variables or secrets: a check
reports the pair, and a deploy or test session refuses it. `id`/`resourceId` in a profile is refused — account-specific IDs belong
in the connection mapping in step 3. Only `r2` (`bucket`), `queue` (`queue`),
`vectorize` (`index`) and `service` (`service`) take a resource name there; the
other kinds take `kind` only. A `workflow` binding cannot be declared: a Call
Workflow node makes it.

The other two ways declare the same list:

- **The version's IR**: add
  `{ "name": "KV_USERS", "kind": "kv", "provider": "cloudflare" }` to
  `ir.runtime.resources` and save with `POST /workflows/$WF/versions` and
  `baseGraphHash`. Add `resourceName` for `r2`/`queue`/`vectorize`/`service` when
  the resource is not named after the binding; leave physical IDs out.
- **Step code**: import the accessor from `#awaitstep/cloudflare` and call it
  with `env` first and a string literal second — `kv(env, 'KV_USERS')`, `d1`,
  `r2`, `queue`, `service`, `ai`, `vectorize`, `analyticsEngine`, `hyperdrive`,
  `browser`. A call that imports an accessor but does not pass `env` first and
  a string literal second is a validation error (for example
  `Binding names must be string literals`). A method named `kv`, or an
  identifier not imported from `#awaitstep/cloudflare`, is not a declaration.
  The import makes the workflow Cloudflare-only.

Declare every binding the workflow uses. Reading `env.NAME` without a
declaration only works through the legacy name-prefix scan (`env.KV…`,
`env.DB…`, `env.BUCKET…`, `env.QUEUE…`, `env.AI`, …). It reads code only, never
comments or strings, and skips a name ending like a setting (`env.DB_URL`,
`env.AI_GATEWAY_TOKEN`) or one code calls a string method on
(`env.KV_PREFIX.trim()`). The scan is skipped as soon as
`runtime.resources` holds any declaration. Two declarations of one name with
different kinds are refused.

## 3. Map the resource on the connection

```bash
curl -sS "$AWAITSTEP_API_URL/workflows/$WF/deploy-connections$SCOPE" -H "$AUTH"
curl -sS "$AWAITSTEP_API_URL/workflows/$WF/deploy-config/$CONNECTION$SCOPE" -H "$AUTH"
```

`deploy-connections` gives the accounts (`connections`) and `defaultId`; ask
which one to use when the workflow is live on more than one. If there are no
connections, declarations can still be saved and tested locally, but a deploy
needs one the user adds in the dashboard.

Ask the user for the physical ID or name: the API cannot list the account's KV
namespaces, databases, buckets, queues or services. KV, D1 and Hyperdrive need
a `resourceId` before a deploy. R2, Queue, Vectorize and Service can carry
their name in the declaration; a mapping overrides it for one connection. Write
only the changed mapping — the server merges `bindings` by name and keeps every
other setting:

```bash
curl -sS -X PUT "$AWAITSTEP_API_URL/workflows/$WF/deploy-config/$CONNECTION$SCOPE" \
  -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"config":{"bindings":{"KV_USERS":{"kind":"kv","resourceId":"<namespace-id>"}}}}'
```

Use `resourceId` for KV/D1/Hyperdrive and `resourceName` for
R2/Queue/Vectorize/Service. Keep `kind` in the mapping so a binding whose kind
changed fails loudly. The save needs `workflows:deploy`; it changes the next
deploy's settings, not the live Worker. A workflow variable named
`<NAME>_BINDING_ID` is still read for KV/D1/Hyperdrive as the old fallback — do
not set both.

## 4. Check and test

```bash
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/source/check$SCOPE" -H "$AUTH" \
  | jq '.requirements'
```

Each declared binding appears as a
`{ "kind": "binding", "id": "<binding kind>", "name": "<binding name>" }`
requirement. One that does not appear will not reach the Worker. `source/check`
does not check whether the connection has the ID mapped: that surfaces at
deploy, in `DETECTING_BINDINGS`, as a failure naming the binding and asking you
to map it. A profile mistake (an unknown kind, an ID, a mismatched kind) is
reported as a validation error before that.

A test session needs no mapping. KV, D1, R2 and Queues are emulated locally;
Workers AI, Vectorize, Analytics Engine, Browser, Service and sub-workflow
bindings are not, so calls to them may fail. A Hyperdrive binding needs a test
database, which only a person can set (`references/kinds.md`). The session itself
prints no warnings (the local-dev route does). Do not deploy, take down or
change a secret unless the user asks.

## Finish

Report the binding names and kinds, where they were declared, which connection
mapping was saved, and what the user still has to supply. Say a deploy worked
only when its response said so.

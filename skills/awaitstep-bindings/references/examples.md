# Worked examples

## D1 database end to end

Binding a D1 database needs four things:

- a binding name for the code, `DB_ORDERS` here;
- a declaration of `kind: 'd1'`;
- the Cloudflare D1 **database ID** for the connection you deploy to (required;
  there is no default);
- code that reads the binding from `env`.

The database must already exist on the account: AwaitStep maps to it, it does
not create it, and its API cannot list the account's databases. Ask the user
for the database ID.

### 1. Declare it

In `providers/cloudflare.ts` (merge into an existing file if there is one):

```ts
import { defineCloudflare } from '#awaitstep/cloudflare'

export default defineCloudflare({
  bindings: {
    DB_ORDERS: { kind: 'd1' },
  },
})
```

Write the file with `PUT /workflows/$WF/files/providers/cloudflare.ts`: create
with `If-None-Match: *`, or replace with `If-Match` and the hash from the read
(step 2 of the skill). Equivalently, add the declaration to the version's IR
under `runtime.resources` and save a version:

```json
{ "name": "DB_ORDERS", "kind": "d1", "provider": "cloudflare" }
```

A `d1(env, 'DB_ORDERS')` call in step code declares the same binding.

### 2. Map the database on the connection

```bash
curl -sS -X PUT "$AWAITSTEP_API_URL/workflows/$WF/deploy-config/$CONNECTION$SCOPE" \
  -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"config":{"bindings":{"DB_ORDERS":{"kind":"d1","resourceId":"<database-id>"}}}}'
```

`resourceId` is required. Without it the deploy fails at
`DETECTING_BINDINGS` with "Binding 'DB_ORDERS' is not mapped for this
deployment connection — map the D1 database in Bindings". The old fallback is
a workflow variable named `DB_ORDERS_BINDING_ID`.

### 3. Use it in a step

```ts
import { d1 } from '#awaitstep/cloudflare'

export default async function load_order({
  env,
  inputs,
}: {
  env: Env
  inputs: Record<string, unknown>
}) {
  const id = inputs.order_id as string
  return d1(env, 'DB_ORDERS').prepare('SELECT id, status FROM orders WHERE id = ?').bind(id).first()
}
```

The import marks the workflow Cloudflare-only, and the call declares the
binding even without the profile entry. The name must match the declaration
and the mapping.

### 4. Check

```bash
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/source/check$SCOPE" -H "$AUTH" \
  | jq '.requirements'
```

Look for `{"kind":"binding","id":"d1","name":"DB_ORDERS"}`. `source/check`
does not know whether the connection has the ID mapped; a missing mapping only
fails at deploy. A test session emulates D1 locally and needs no mapping.

## KV, R2 and the rest

The same three parts — declare, map, read — apply to every kind;
`references/kinds.md` has the declaration field and the connection key for
each. KV uses the same shape as D1 with `kind: 'kv'` and `resourceId` set to
the namespace ID. R2, Queue, Vectorize and Service take a `resourceName`
mapping (or a name in the declaration), while AI, Analytics Engine and Browser
need no mapping.

---
title: Project Files
---

# Project Files

A workflow is a small TypeScript project. Beside the code the canvas
generates, you own files: handler modules, shared helpers, a `package.json`,
data files. This page is what a person or an agent needs to read, write and
verify them over the API.

Every path below is relative to your instance's API root, `<your address>/api`
(`http://localhost:8080/api` on a default install), and every request carries
`Authorization: Bearer ask_…`. Name the project with `?projectId=<id>`. A key
that reaches exactly one project may leave it out, and a workspace key that
reaches several workspaces names one with `?workspaceId=<id>` instead. See
[REST API](/api/rest#addressing) for the addressing rules, and for the full
reference of every endpoint.

## Permissions

An API key carries a grid of permissions, and a missing cell is the first
thing to go wrong. Project files are workflow work, so every call here needs
a cell of the `workflows` resource — on a project key or a workspace key
(an organization key never reaches a workflow):

| Cell               | What it covers                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| `workflows:read`   | Reading the tree and any file, and **`POST /source/check`**                                              |
| `workflows:write`  | `PUT` on files, `convert-handlers`, starting a test session                                              |
| `workflows:delete` | `DELETE` on files                                                                                        |
| `workflows:run`    | Triggering and stopping a test session, run control, and starting a run with `POST /api/run/:workflowId` |
| `workflows:deploy` | `deploy`, `takedown`                                                                                     |

So a key that only reads can still answer "is this workflow healthy?" — but
creating a file needs `workflows:write`, and running one `workflows:run`.
Reading the generated bundle (`GET /source`) needs `library:read` as well,
because it carries the Library code the workflow uses; a workspace key is
refused when the version uses a module or custom node from the project.
A workspace key sees only its own workspace's workflows; one elsewhere in
the project is `404`.

## The rules come from the API, not from this page

`GET /workflows/:id/project` returns the file tree **and the conventions
that govern it**: where you may write, how imports resolve, which extensions
are accepted, and the size limits.

```bash
curl -s "$API/workflows/$WF/project?projectId=$P" -H "Authorization: Bearer $KEY"
```

```json
{
  "importPrefix": "#app/",
  "generated": ["worker.*", "nodes/**", "awaitstep/**", "modules/**", "wrangler.*"],
  "rootConfigFiles": ["package.json", "tsconfig.json", "jsconfig.json"],
  "extensions": ["ts", "mts", "cts", "js", "mjs", "cjs", "json", "md", "…"],
  "library": { "importPrefix": "#modules/", "bundleDir": "modules/" },
  "limits": { "maxFiles": 100, "maxFileBytes": 512000, "maxTotalBytes": 2000000 },
  "files": [{ "path": "lib/retry.ts", "hash": "…", "size": 42, "updatedAt": "…" }],
  "version": { "id": "v_2b…", "graphHash": "…" }
}
```

**Read those values from the response rather than hard-coding what you see
here.** They are the same values the server enforces, so a limit that
changes changes in one place. The numbers printed above are an illustration,
not a contract.

Two rules are worth stating in prose because they explain refusals you will
otherwise find by trial:

- **`generated` paths are not yours.** The canvas rewrites them on every
  save. Writing one is refused; put your code in a file of your own and
  import it.
- **`steps/` is not yours either.** It is the view of the graph's step
  modules, so a write there is refused. Edit a step in the canvas or in Code.
- **Paths must not collide after compile.** `lib/a.ts` and `lib/a.js` become
  the same file, and so do `Env.ts` and `env.ts` on a case-insensitive disk.
  Either is refused with the name it would have overwritten.

## Reading and writing one file

```bash
# Read it — the ETag is the content hash
curl -si "$API/workflows/$WF/files/lib/retry.ts?projectId=$P" -H "Authorization: Bearer $KEY"

# Create it, and only if it does not exist yet
curl -s -X PUT "$API/workflows/$WF/files/lib/retry.ts?projectId=$P" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -H 'If-None-Match: *' \
  -d '{"source":"export const retry = 3\n"}'

# Replace it, and only if nobody changed it since you read it
curl -s -X PUT "$API/workflows/$WF/files/lib/retry.ts?projectId=$P" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -H 'If-Match: "<hash from the ETag>"' \
  -d '{"source":"export const retry = 5\n"}'
```

`201` created, `200` replaced, `204` deleted. A precondition that does not
hold is a `409` carrying `currentHash`, so you can re-read and retry rather
than guess. Any `If-None-Match` value means create only. Sending both
headers is a `400`. A path or a source the rules refuse — a bad path, a file
over the size limit, more than the file limit, a `package.json` that does not
parse, a handler rule — is a `422`. `DELETE` takes `If-Match` too.

:::tip
Send `If-Match` whenever you are changing a file you read earlier. A person
editing in the browser and an agent writing over the API are two writers; the
header is what stops the later one silently discarding the other's work.
:::

Writes are stored at once, and checks and test runs use them. They do not
create a new version, so a file edit is not a canvas save. To keep the current
files in the saved version, send `POST /workflows/:id/versions/commit`. A
deploy with no `versionId` does that first; a deploy of a `versionId` ships
that version as it was saved, without file changes made since.

## Importing your files

Any file can import any other with the prefix `GET /project` reports as
`importPrefix` — `#app/`, rooted at the project:

```ts
// handlers/fetch.ts
import { retry } from '#app/lib/retry'
```

It resolves the same from a handler, from a generated step module, and from
another file of yours. Extensionless specifiers find `.ts` and `.js`; JSON
needs its extension (`#app/data/countries.json`). Relative imports work too,
but `#app/` does not change meaning when a file moves.

Imports must stay inside the project. A relative import that climbs above
the project root (`'../../config.json'` from a top-level file) or an
absolute one (`'/etc/…'`) would have the bundler pick up a file from the
machine doing the build, so deploys, test sessions and local runs refuse it
with a `422` naming the file and specifier, and `source/check` reports it.
The scan is deliberately blunt — it reads the raw source, so the same
specifier inside a comment or a string is reported too.

A step on the canvas can import your code the same way, which is the usual
reason to create a file at all:

```ts
import { retry } from '#app/lib/retry'
return { attempts: retry }
```

## Library modules and custom nodes

Code you reuse across workflows lives in the workspace's or the project's
Library, not in a workflow. `GET /project` reports how to import it as
`library`: `{ "importPrefix": "#modules/", "bundleDir": "modules/" }`.

```ts
// steps/score-lead.ts, or any file of yours
import { score } from '#modules/lead-scoring'
```

- A workflow imports its own workspace's modules and the project's. When
  both have a module with that slug, the workspace's wins.
- A deploy always bundles the **latest published** version of every module
  and custom node the workflow uses, at `modules/<slug>/…`. Unpublished
  changes never ship. Redeploying an older workflow version also takes the
  latest library code.
- `modules/` is reserved for this. A workflow cannot write files there.
- `GET /workflows/:id/source` lists the bundled modules as `library`, each
  with the version it carries. Their files are read-only here: change them in
  the Library and publish.
- `GET /workflows/:id/custom-nodes` lists the custom nodes the workflow can
  place. Each one's node type is `custom:<itemId>`; put that in the IR's
  `nodes[].type`.
- `source/check` reports a module or node that is missing, unpublished, or
  out of this workspace's reach, as a `library` diagnostic.

## Handler modules

What starts a workflow is part of the workflow definition; the code that runs
when it starts is a file you own, under `handlers/`:

| File                             | Runs on                         |
| -------------------------------- | ------------------------------- |
| `handlers/fetch.ts`              | an HTTP request                 |
| `handlers/scheduled.ts`          | a cron trigger                  |
| `handlers/queue/<queue-name>.ts` | a message on that queue         |
| `handlers/shared.ts`             | nothing — code the others share |

Each exports a default function. The filename is the only thing the deploy
reads from it, so `handlers/queue/orders.ts` consumes the `orders` queue; the
queue binding and cron expressions stay in the workflow definition (the cron
expressions are the Trigger node's `trigger.schedules`). A queue name is
lowercase letters, digits and `-`, 1 to 63 characters.

With a Trigger node, saving writes `handlers/fetch.ts` (and, while the node has
schedules, `handlers/scheduled.ts`) so that it calls the node, but only over a
file that still holds the stock source. A file you changed is kept. A handler
that imports `#awaitstep/trigger` while the workflow has no Trigger node is
refused at deploy. See [Trigger node and handlers](/building-workflows/handlers).

One file per entry. A second file for the same entry is refused — including a
different extension for the same name — because nothing would say which one
runs:

```
Invalid handler path "handlers/fetch.mjs": would be a second fetch handler
beside "handlers/fetch.ts". Use one file per entry
```

A name that only looks like an entry is refused too, because it would never
run:

```
Invalid handler path "handlers/Fetch.ts": would never run. Did you mean handlers/fetch.ts?
```

If the real `handlers/fetch.ts` is already there, that same write is refused
one step earlier as a compile collision (`Fetch.ts` and `fetch.ts` become the
same file) — a different message for the same mistake.

:::warning
Older workflows carry a single annotated `handlers.ts` instead. It and the
`handlers/` folder are two models of the same thing and never coexist: while
`handlers.ts` is present, writing a handler module is refused. Convert first
with `POST /workflows/:id/project/convert-handlers`, which splits it into
modules in one request, or delete it. `GET` on the same path is a dry run: it
answers the `paths` it would write and the `declarations` it would move, and
changes nothing. A conversion that would break a project rule answers `422`.
`If-Match` guards against `handlers.ts` having changed (`409`).
:::

## Checking your work

`POST /workflows/:id/source/check` answers the question worth asking after
every write — _did that work?_ — without returning the code:

```bash
curl -s -X POST "$API/workflows/$WF/source/check?projectId=$P" -H "Authorization: Bearer $KEY"
```

```json
{
  "ok": false,
  "versionId": "v_2b…",
  "checked": ["ir", "provider", "env", "compile", "import"],
  "diagnostics": [
    {
      "source": "import",
      "path": "handlers/fetch.ts",
      "message": "Can’t resolve \"#app/lib/retyr\": no project file matches it"
    }
  ]
}
```

`checked` is what actually ran, so an empty `diagnostics` means "nothing
found **by these checks**". There is no type check yet, and `checked` never
claims one. `ok: false` is an answer, not an error: a cycle in the graph, a
file that will not parse and a missing secret are all `200`. A non-2xx means
the check could not run at all.

`?versionId=` checks a version other than the current one. The answer also
carries `requirements`. A workflow with no saved version answers `ok: false`
with a "no saved version" diagnostic, and candidate files need a saved
version (`400`).

A `read` key is enough, which makes it cheap to call in a loop.

### Checking files you have not written yet

Send candidates and they are judged in memory and discarded — nothing is
stored:

```bash
curl -s -X POST "$API/workflows/$WF/source/check?projectId=$P" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"files":[
        {"path":"lib/retry.ts","source":"export const retry = 3\n"},
        {"path":"lib/old.ts","source":null}
      ]}'
```

`source: null` asks what _deleting_ a file would break, which is the edit
most likely to orphan an import. The set is judged together, so two files
that are only valid as a pair pass as a pair. The rules are the ones the
matching write would apply, so a candidate the save path refuses is refused
here too — with the same reason, as a `422`.

This is how to avoid publishing a broken intermediate state: ask first, write
once.

## Generated files

The canvas owns `worker.ts`, `nodes/*`, `awaitstep/*` and `wrangler.*` (and
the Library owns `modules/*`): they are generated
from the graph on every read and every deploy, so a write to one is refused
and an edit would be overwritten regardless. Your own files live in the
project, which is everything above — put the code there and import it with
`#app/`.

The whole generated bundle is readable at any time through
`GET /workflows/:id/source`, project files folded in, which is what the code
workspace shows. It needs `library:read` as well as `workflows:read` (see
[Permissions](#permissions)).

## A complete pass

Create a file, import it from a handler, check it, and deploy — with a key
holding `workflows:write` and `workflows:run` (the Deploy & run preset plus
write does), and `workflows:deploy` for the last step:

```bash
# 1. A helper of your own
curl -s -X PUT "$API/workflows/$WF/files/lib/greeting.ts?projectId=$P" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -H 'If-None-Match: *' \
  -d '{"source":"export const greeting = \"hello\"\n"}'

# 2. A fetch handler that imports it
curl -s -X PUT "$API/workflows/$WF/files/handlers/fetch.ts?projectId=$P" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"source":"import { greeting } from \"#app/lib/greeting\"\nexport default async function ({ request, env }) {\n  return new Response(greeting)\n}\n"}'

# 3. Did that work?
curl -s -X POST "$API/workflows/$WF/source/check?projectId=$P" -H "Authorization: Bearer $KEY"
# → {"ok":true,...,"diagnostics":[]}

# 4. Run it without deploying: a test session (workflows:run to start it)
curl -s -X POST "$API/workflows/$WF/test-sessions?projectId=$P" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{}'
# → {"session":{"id":"c6Vg…","runtime":"node","status":"running",…},"reused":false}

# Send it a request (workflows:run). `payload` is optional and becomes the trigger input.
curl -s -X POST "$API/test-sessions/$SESSION_ID/trigger?projectId=$P" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"payload":{"name":"world"}}'

# Done with it
curl -s -X DELETE "$API/test-sessions/$SESSION_ID?projectId=$P" -H "Authorization: Bearer $KEY"

# 5. Or deploy it for real (workflows:deploy). The account is required.
curl -s -X POST "$API/workflows/$WF/deploy?projectId=$P" \
  -H "Authorization: Bearer $KEY_WITH_DEPLOY" -H 'Content-Type: application/json' \
  -d '{"connectionId":"'"$CONNECTION"'"}'
```

A second `POST /test-sessions` for the same workflow **reuses** the live one
rather than refusing (`"reused": true`, status `200`), so a retry is safe.
Sessions are reaped on a timer, which is why deleting one when you are done
is a courtesy rather than a requirement.

Step 3 is the one to repeat. Everything else is cheap to get wrong once;
shipping a broken file is not.

## Limits worth knowing before you hit them

The per-file and per-project limits come from `GET /project`. One more does
not, because it is not about files: **no API request body may exceed 1 MB**,
whatever the project total allows. A larger request is rejected with `413`
before any of the file rules are considered, so a project is built up over
several writes, and a single file close to the per-file limit travels alone.

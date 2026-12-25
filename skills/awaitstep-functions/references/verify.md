# Verify a Function

A Function is checked and saved like a workflow. What differs is how you run it
and what the response means.

## 1. Save

`POST /workflows/:id/versions` with `{ "ir": …, "baseGraphHash": "…" }` (omit
the hash for the first save). `400` lists the IR problems; `409` means the graph
moved. Both are handled as in `awaitstep-workflows`.

## 2. Check

```bash
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/source/check$SCOPE" -H "$AUTH"
```

Read `ok`, `checked` and each diagnostic. A missing export is not a diagnostic:
the response will simply not carry that key. `checked` has no type check;
`GET /source` is the presentation bundle and can omit provider modules or
helper exports the deploy has, so when the two disagree trust `source/check`.

## 3. Test session

A test session starts the Function's `fetch` handler locally; no deploy. It runs the real code with the project's variables and secrets, so its HTTP
calls and writes are real: ask the user before triggering one that charges,
sends or changes anything outside AwaitStep.

```bash
SESSION=$(curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/test-sessions$SCOPE" \
  -H "$AUTH" -H 'Content-Type: application/json' -d '{}' | jq -r '.session.id')
# → 201 { "session": { "id": "…", "status": "running" }, "reused": false }

curl -sS -X POST "$AWAITSTEP_API_URL/test-sessions/$SESSION/trigger$SCOPE" \
  -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"payload":{"orderId":"ord_1"}}'
```

The trigger body is `{ "payload": … }`; the handler sees it as
`event.payload`. The answer is `{ "status": …, "body": … }`: the Function's own
response, so `body` holds the exported values. That answer is the result; a
test call never appears under `/runs`. The default handler POSTs only; a GET
returns `200` with an empty body.

The test trigger is always a `POST` with a JSON body and only
`Content-Type: application/json`: it cannot set other headers or a method. A
handler that requires an auth header answers `401`/`403` there, so check that
path separately or deploy. One trigger a second per user; faster answers `429`.
Console output is in the stream's `logs` events (`GET /test-sessions/$SESSION/stream`).

Start the session again after a save or a file write: the live one is handed
back (`reused: true`) only while it runs the current code, and replaced
otherwise. Delete it when done (`DELETE /test-sessions/$SESSION`).

A `422 "HYPERDRIVE needs a test database…"` means the person sets one in the dashboard
(Bindings on the canvas); a key cannot. Test runs write to it for real.

## 4. Deploy

```bash
curl -sS "$AWAITSTEP_API_URL/workflows/$WF/deploy-connections$SCOPE" -H "$AUTH"
curl -sS -X POST "$AWAITSTEP_API_URL/workflows/$WF/deploy$SCOPE" -H "$AUTH" \
  -H 'Content-Type: application/json' -d '{"connectionId":"<connection id>"}'
```

Only `success: true` means live. A Function deploys a fetch Worker; there is no
durable Workflow instance, but each call is recorded as a run and listed under
Runs.

## 5. Invoke it

From an API key, **`POST /run/:workflowId`** is the recorded path. The body is
sent on as-is (bytes, with its `Content-Type`; JSON when none), the answer is
the Function's own status, `Content-Type` and body, and the run id is in
`X-AwaitStep-Run-Id`. A redirect's target comes as
`X-AwaitStep-Function-Location`, never `Location`.

```bash
curl -sS -X POST "$AWAITSTEP_API_URL/run/$WF" -H "$AUTH" \
  -H 'Content-Type: application/json' \
  -d '{"orderId":"ord_1"}'
```

- The body becomes `event.payload`; a body that is not JSON arrives as
  `undefined` (the default handler catches the parse failure).
- The response is your handler's; the default is
  `Response.json(graph)` of exported nodes.
- A thrown step becomes `{ "message": "…" }` with status `500` in the seeded
  default handler; the Trigger node's `httpTrigger` answers `{ "error": "…" }`
  instead (invalid inputs `{ "error", "fields" }` with `422`).
- `/run` requires an API key with `workflows:run`; the body must be under
  100 KB.
- A Function is called at its deploy's URL: a custom domain, else a route's
  URL, else its `workers.dev` address (`workersDev` is on by default). `/run`
  answers `400` when the deployment has no URL; the URL is never returned by the
  API. `409` means the account was taken from the project: say what the error
  says. A route or custom domain is public; calls made there directly are
  recorded as runs started outside AwaitStep.
- To give a Function a URL of its own before deploying, set `customDomains` or
  `routes` in the deploy config (`PUT /workflows/$WF/deploy-config/$CONNECTION`,
  needs `workflows:deploy`). A browser should call that URL, not `/run` (never
  ship an API key); the handler owns CORS headers and `OPTIONS`.
- `POST /workflows/:id/trigger` is session-only and refuses a key with `403`.

## What passing means

- `source/check` found no structural, import, provider or environment problem.
  It is not a type check; the editor's type check is separate (see the IDE
  skill's type-checking reference).
- A test session returned a response; check the body, not just the status.
- A deploy said `success: true`; the Worker answers at the reported name.

Report the Function id, version id, check result, the response you saw, and
whether it is deployed, and the run id when `/run` answered. A Function has no
trigger of its own; never call the deployment a trigger.

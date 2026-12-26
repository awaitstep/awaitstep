# Node data and arms

`GET /nodes` is the live catalog. Use this table to plan, then read the
definition's `configSchema` / `outputSchema` before writing `data`. A field the
schema does not have is not passed to codegen, and neither is a field its
`showWhen` hides for the chosen `action`.

A field's `validation` is part of the contract, not decoration: a `pattern`,
`maxLength`, `min` or `format` (`duration`, `url`, `date-time`) is checked in
the form and is what the field accepts. Read it before inventing a value, as
with a wait's `eventType` below.

## Built-in nodes

### `step`

```json
{
  "type": "step",
  "data": {
    "code": "export default async function fetch_order({ event, inputs }) { … }",
    "inline": false,
    "retryLimit": 2,
    "retryDelay": "5 seconds",
    "backoff": "exponential",
    "timeout": "10 minutes",
    "export": false,
    "exportAs": ""
  }
}
```

- `code` — a module (see `step-code.md`) or, with `inline: true`, raw statements.
- `retryLimit` / `retryDelay` / `backoff` / `timeout` — retry and per-attempt
  timeout. Leave them out for the defaults (2 retries, 5 seconds, exponential).
  **Keep timeouts short.** A `timeout` is per attempt on a `step`,
  `http_request`, `sub_workflow`, `sub_script` or a registry node's
  `config.timeout`; AwaitStep enforces no fixed cap on them, but the provider's
  own step limits apply. Only `wait_for_event` is built to wait for days (up to
  365 days); for a long pause use a `sleep` or a wait, not a long timeout.
- `export` / `exportAs` — put this step's value in a Function's response. The
  key defaults to the step's variable name.

Output: whatever the code returns, which downstream nodes reach as
`{{nodeId.<field>}}` or `inputs.<var>`.

### `http_request`

```json
{
  "type": "http_request",
  "data": {
    "method": "POST",
    "url": "https://api.example.com/orders/{{fetch_order.id}}",
    "headers": { "Accept": "application/json" },
    "queryParams": { "region": "eu" },
    "body": "JSON.stringify({ orderId: fetch_order.id })",
    "durable": true,
    "retryLimit": 2,
    "timeout": "10 minutes"
  }
}
```

Output: the **parsed body only when the reply's `Content-Type` is
`application/json` or ends in `+json`**; any other type comes back as its
**text, a string**; an empty reply is `null`. Many JSON-speaking APIs use a
custom type and so return text: Cloudflare DNS-over-HTTPS answers
`application/dns-json`, and the node's value was `'{"Status":0,...}'`. When the
type is not plain JSON, `JSON.parse` the value yourself
(`typeof v === 'string' ? JSON.parse(v) : v` is safe either way), or make the
call in a `step`, which returns exactly the object you need. It is not a `{ status, body }` envelope, and a non-2xx
reply **throws** (`HttpError`) rather than returning. `body` is only used for
POST/PUT/PATCH; it accepts an expression or a JSON/JS literal. A secret is not
an expression: to send an authenticated request, use a `step` that reads
`env.<NAME>` and calls `fetch`, never a header config carrying the value.

In a workflow the node is **durable by default** (in a Function it is plain
unless `"durable": true`): it runs as a step with `retryLimit` and
`timeout`, and its response is recorded (it must fit 1 MiB). `durable` is not in
the catalog's `configSchema`; set `"durable": false` in `data` only for a
response larger than that. Then the request runs in the surrounding body, a
failure throws there, and it is sent again whenever the run resumes after a
sleep or wait.

A durable request's response shows on the run page and through the API: don't
make one return tokens or personal data. It is retried on failure, so a POST
that isn't safe to send twice can go out again: give it `"retryLimit": 0`, or
send an idempotency key taken from an earlier step.

There is no `.body`, `.status` or `.headers` on the value. Because the value is
the reply text, a field expression such as `{{fetch_order.id}}` is only safe
after the text has been parsed: when later nodes need fields, make the call in a
`step` that returns the parsed object.

### `sleep`

`data.duration` — a whole number, a space and one lower-case unit of `second(s)`, `minute(s)`,
`hour(s)` or `day(s)`, e.g. `"10 seconds"`, `"2 days"`, or a whole number of milliseconds; up to 365 days. Fixed: a `{{…}}` expression,
`"1 week"` or any other text is refused by a save. No output.
Refused in a Function.

### `sleep_until`

`data.timestamp` — a fixed ISO 8601 date-time with a time zone
(`2026-01-01T09:00:00Z`), at least one hour from now; a `{{…}}` expression is
refused on save. No output. Refused in a Function.

### `branch`

```json
{
  "type": "branch",
  "data": {
    "branches": [
      { "label": "approved", "condition": "review.decision === 'approved'" },
      { "label": "rejected", "condition": "review.decision === 'rejected'" },
      { "label": "fallback", "condition": "" }
    ]
  }
}
```

- Arms are edges whose `label` equals a branch label, in order. The first edge
  under a label is the arm; any other edge under it runs nowhere.
- An empty `condition` is the `else`. Include exactly one, and make it the last
  entry: one anywhere else does not compile, and `source/check` only reports a
  `compile` syntax error. Its label can be anything (`else`, `other`).
- Conditions are JavaScript; upstream step variables are in scope (the same
  names step code uses). `{{…}}` in a condition is resolved too, but write what
  the canvas writes — a plain condition.
- A shared next node that every arm reaches is the join; codegen runs it inside
  each arm. An optional `then` edge is the block's way on when there is no join.
  A field at or after the join may read only what every arm has: a step or a
  name only one arm gives is refused there (`references/expressions.md`, Scope).

No output.

### `parallel`

No data. Every edge except `then` starts an arm; all run concurrently. A `then`
edge continues after all arms. Each step in an arm is its own step.

**Reading the arms afterwards.** An arm's own steps are scoped inside the arm:
a step after the block cannot read `inputs.<arm_step>`. The only thing that
comes out is the parallel node's own value, `inputs.<parallel_var>`: the
`Promise.allSettled` array in arm-edge order (a failed arm is
`{ status: 'rejected', reason }`).

What a later step receives (read from codegen, and confirmed on a deployed
Function):

- **Every entry is `{ status, value }`**, whatever the arm holds: a `step`, an
  `http_request`, a chain. `value` is the arm's last node's value; an arm whose
  last node binds nothing resolves to `undefined`. Read `entry.value`, never the
  entry itself. A failed arm is `{ status: 'rejected', reason }`.
- **The array follows the arm edges' order**: wire `mx` first and `signals`
  second, and `inputs.enrich` is `[mx, signals]`.
- **`value` is the node's own value**, so an `http_request` arm whose reply is
  not `application/json` is still a string (see `http_request`).

```ts
const [mx_result, signals_result] = inputs.enrich // edge order: mx, signals
if (signals_result?.status !== 'fulfilled') throw new Error('signals unavailable')
const signals = signals_result.value // a step arm: the object it returned
const mx = JSON.parse(mx_result?.value ?? '{}').Answer ?? [] // dns-json: text
```

Code inside an arm still reads upstream nodes (before the parallel) from
`inputs` as usual. If one result must be read in a clean, typed way, do not use
a parallel: chain the nodes, or have a single step run both reads with
`Promise.all` and return one object.

There is no `race` node, and a stored one is refused on save. To take the first
answer, write one `step` whose code uses `Promise.race`.

### `try_catch`

No data. Arms are labelled `try`, `catch` and `finally`; `then` continues after
the block. A step in the catch arm reads the error as `inputs.error` (or
`err` in inline code). Use it for failures the graph should handle rather
than fail the run.

**Scope: arm values do not cross.** A step sees only what ran before the block
and what ran earlier in its own arm (`error` in `catch`). It does not see the
`try` arm's steps from `catch` or `finally`, and nothing after the block sees
any arm step: `inputs.charge_payment` in a `catch`, or `inputs.book_shipment`
in a step after the `try_catch`, is `undefined` (no error, wrong result). So
finish the work inside the arm - the success path in `try` (email, CRM sync),
the recovery in `catch` - and make recovery steps work from what is known
before the block (refund by order reference, not by a charge id from `try`).
The one exception is a **Function**: an arm node with `export: true` is hoisted
and later nodes can read it, at the price of putting its value in the response.

### `loop`

```json
{
  "type": "loop",
  "data": {
    "loopType": "forEach",
    "collection": "{{fetch_orders.items}}",
    "itemVar": "order",
    "indexVar": "i"
  }
}
```

- `loopType`: `forEach`, `while` or `times`.
- `collection` — an expression resolving to an array (`forEach`).
- `itemVar` — the name the body binds the item under (default `item`).
  `indexVar` is accepted by the schema but codegen exposes the index as
  `inputs.index` (not renamed).
- `condition` — JS condition (`while`); make sure the body can make it false.
- `count` — number of iterations (`times`), at least 1.
- The body is the edge labelled `body`; the way on is `then`.
- Output: a **list with one entry per round**: the value of the last node in
  the body that gave one that round (inside a branch arm or try/catch too), or
  `null` when none did. A round that ends in a `break` still adds its entry.
  Read it as an array: `{{loop.0.field}}`, or `inputs.Loop.filter(Boolean)`.
- Each step, sleep or wait in the body is its own step, named per round. A body
  of inline code only is plain code (no step, it runs again when the run
  resumes), and gives the loop **no value**: an
  inline step never gives a round's value, so `inputs.<loop>` is `undefined`.
  When something after the loop reads its list, put a module step that returns
  the round's value in the body.
- Inline code in the body reads the item by its name, may not `return`, and may
  not declare the loop's own names (`validation.md`).

### `break`

`data.condition` — JS expression; empty breaks unconditionally. Place inside a
loop (usually in a branch). In a parallel's arm inside a loop it ends that arm,
and the loop stops after the other arms finish this round. No output.

### `wait_for_event`

```json
{
  "type": "wait_for_event",
  "data": {
    "eventType": "user-approval",
    "timeout": "365 days",
    "onEventNode": "approved_step",
    "onTimeoutNode": "escalate_step"
  }
}
```

`eventType` is **letters, digits, `-` and `_` only, 100 characters at most**
(`^[a-zA-Z0-9_-]+$`): no dots, spaces or colons. Write `refund-decision`, not
`refund.decision`. A sender names the event by the same string
(`sendEvent(env, instanceId, 'refund-decision', …)`).

Pauses the run until an event arrives or the timeout expires. Arms are labelled
`onEvent` and `onTimeout`; a non-empty `onEventNode`/`onTimeoutNode` field wins
over the matching edge target. Output: `payload` (the event body). Refused in a
Function.

**Set both `onEventNode` and `onTimeoutNode`, to the ids of the nodes the two
arm edges point at.** The edges alone are enough for codegen, but the editor's
Publish Check refuses a wait whose fields are empty ("Choose the node to run
when the event arrives / the wait times out"), so an imported document that
leaves them out cannot be saved. The two must name existing nodes and differ.
Its outgoing edges are only `onEvent`, `onTimeout` and `then`, one of each at
most.

### `sub_workflow`

```json
{
  "type": "sub_workflow",
  "data": {
    "target": "awaitstep",
    "workflowId": "Vx3kPq9aBc2d",
    "input": "fetch_order",
    "waitForCompletion": true,
    "timeout": "5 minutes"
  }
}
```

Calls another deployed workflow. `target` says where it is deployed:

- **`"awaitstep"`** (the default when left out): `workflowId` is the picked
  workflow's AwaitStep id. A deploy binds the target as its newest successful
  deploy on the same account left it (its Worker, workflow name and class),
  and is refused with "<name> isn't deployed to <account>. Deploy it there
  first." when it isn't live there. A save warns with the same message.
- **`"cloudflare"`**: a workflow deployed outside AwaitStep, named in
  `params.cf`: `scriptName` (the Worker's name in Workers & Pages),
  `workflowName` (the workflow's name in Workflows) and `className` (the class
  the Worker exports). All three are required; `workflowId` is ignored.

```json
{
  "target": "cloudflare",
  "params": {
    "cf": { "scriptName": "billing", "workflowName": "charge-card", "className": "ChargeCard" }
  }
}
```

`input` is a code expression for the child's params. When the picked
workflow's Trigger node declares inputs, set `inputs` instead: one entry per
input, each a literal (`"pro"`, `3`, `true`, `["a"]`) or a `{{ }}` expression
(`"{{lookup.email}}"`; a whole expression keeps its value's type, text around
one makes a string). `inputs` wins over `input` when both are set, and only
on `"awaitstep"`: on `"cloudflare"` the call sends `input`. The called
workflow checks every run's inputs against its Trigger node and fills in
defaults, however the run starts; inputs that break its rules fail the run
before its first step. A save
warns about a required input left out, a name the target doesn't take, and a
literal its rules refuse; a deploy is refused when the call leaves out an
input the target's version live on that account requires. Expressions are not
checked. Keys must be input names (letters, digits, `_`, `$`).

```json
{
  "target": "awaitstep",
  "workflowId": "Vx3kPq9aBc2d",
  "inputs": { "email": "{{lookup.email}}", "seats": 3 }
}
```

With the default
`waitForCompletion: true` the node's value is the child's **output**; with
`waitForCompletion: false` (or always in a Function) it is the instance handle
`{ instanceId }`. While waiting, the run checks the child's status and sleeps in
between, 5 seconds at first and twice as long each time, up to 5 minutes (longer
for a very long `timeout`, so a wait makes about 500 checks at most). It fails
when the child fails, or with `Gave up after <timeout>: the workflow it called is
still running` once `timeout` (`"5 minutes"` when left out, at most 365 days) has passed. A Function
never waits: it ignores `waitForCompletion` and `timeout`, and the canvas hides
them there. Set `export: true` (optionally `exportAs`) to return the
handle from a Function; it defaults to exported there.

**A workflow has no output unless a step returns one.** A workflow's
`export`/`exportAs` are ignored: its output is what `run()` returns, and no
ordinary step does. The one way back is a top-level inline step
(`"inline": true`) whose statements end with `return { … }`; that return is
the workflow's output, so a caller with `waitForCompletion: true` receives it.
Without one the call resolves to `undefined`: use `waitForCompletion: false`
when you only need the handle, or call a Function (`sub_script`) when you want
a documented response.

`params.cf` also takes `binding`, to rename the variable the code calls it
through (only to rename; the default never clashes), and `retention`, how long
Cloudflare keeps the call's run records. Other providers read their own key.

A call reaches what is in the caller's own workspace, and what another
workspace of the same project has shared. It never reaches another project.
Naming anything else saves with a warning and is refused at deploy, in a test
session and in a local run. The same holds for `sub_script`.

### `sub_script`

Calls another deployed Function. `target` works as for `sub_workflow`: on
`"awaitstep"` (the default) `scriptId` is the picked Function's id; on
`"cloudflare"` `params.cf.scriptName` is the Worker's name and nothing else is
needed. Other fields: `method`, `url` (the path the Function sees, such as
`/contacts`, default `/`; a full URL also works), `headers`, `body`,
`inputs`, `retryLimit`, `timeout`, `params`. `inputs` works as on
`sub_workflow` and becomes the JSON body (only for a method that sends one,
and only for a Function whose trigger reads a JSON body; one that reads the
query string takes its inputs in `url`). `params.cf.binding` renames its variable.
The value is the called Function's **parsed body** (JSON, else text). A reply
that is not 2xx **throws** (`HttpError`, the status in its message) instead of
returning the error body: in a workflow the step then retries (`retryLimit`,
default 2), so the Function runs again; put the node in a `try_catch` to handle
the failure. In a Function it runs inline, with no retries. Exported from a
Function by default.

### Registry and custom nodes

- **Registry / marketplace node** — `type` is the definition id (for example
  `slack`), `version` its installed version (the registry's `latest` when it is
  not installed yet), and `data` the fields its
  `configSchema` declares. `GET /nodes` returns them; `registry-nodes.md`
  (generated from the definitions) lists each node's required fields, `action`
  options, env vars and outputs so a file can be written without a live call.
  `action` is required on most nodes and its options are exact labels
  (`Send Message`, not `send_message`).
  Retries and timeouts for a registry node are `config.retries` /
  `config.timeout`, never `data.retryLimit`; with neither, the node's own
  `defaultRetries`/`defaultTimeout` applies.
- **Custom node** — `type` is `custom:<itemId>` (from
  `GET /workflows/:id/custom-nodes`), `version` is the latest published
  definition's version, and `data` uses its `configSchema`. See
  `awaitstep-custom-nodes`.

**Use a registry node before a hand-written step.** When the registry has a
node for the service, place it, installed or not:

1. `GET /marketplace` lists every registry node with `installed`,
   `installedVersion` and `latest` (`GET /marketplace/:nodeId` for one). Both
   need only `workflows:read`; neither returns a node's fields.
2. Installed: read its `configSchema` from `GET /nodes` and use
   `installedVersion`. Not installed: take the fields from `registry-nodes.md`
   and use `latest`.
3. Save. A node that is not installed saves without a warning. Until it is
   installed, `source/check` answers `ok: false` with
   `Codegen not yet implemented for node type: <id>`, the editor shows
   `Node type "<id>" isn’t installed.`, and nothing can be tested or deployed.
4. Report the node's id and version for the user to install when they review
   the workflow, and that nothing runs before that. The install is theirs: it
   needs an organization key (`resources:write`) held by an owner or admin, and
   it runs the node's code for the whole organization.
5. After the install, run `source/check` again and read `GET /source`: the
   fields were written without the live schema.

**A model call is the `ai-model` node, not a step that calls `fetch`.** One
node for OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, Groq, Mistral
and any OpenAI-compatible service (`modelProvider`, `model`), with the same
fields and outputs whichever is chosen:

- `messages` takes the conversation so far, a list of `{ role, content }`
  (`user`, `assistant`, `tool`; a `system` turn is refused, instructions go in
  `systemPrompt`), usually one expression (`{{load_chat.history}}`);
  `userMessage` is the new turn. The node's `message` output is the model's
  turn: store it whole after the earlier turns to carry the conversation on.
- `tools` takes `[{ name, description, parameters }]` (`parameters` a JSON
  Schema). The node never runs a tool: it returns `toolCalls`
  (`[{ id, name, arguments }]`) and `finishReason: "tool_calls"`. Branch on
  `ask.toolCalls.length > 0`, run the tool in a step that returns the
  conversation with `ask.message` and one `{ role: "tool", toolCallId, name,
content }` per call added, and give that list to a second `ai-model` node
  with the same `tools` and no `userMessage`. There is no loop: a loop's body
  cannot read an earlier round.
- `jsonSchema` takes a JSON Schema; the parsed answer is `data`. DeepSeek needs
  `strictSchema: false`.
- Only the chosen provider's key variable is needed (the Env column lists them
  all). "Other (OpenAI-compatible)" also reads its address from the variable
  `AI_MODEL_BASE_URL`: one such service per workflow.
- What a model returns is outside input. Build `messages` from turns the
  workflow stored, never from a list a caller sent; type `model`, never take it
  from the run's input; check a tool call's `arguments` in the step that runs
  it, and never put `text`, `data` or `arguments` straight into a query, an
  address or code. `data` is parsed, not checked against the schema.

**What a model looks up or remembers is a node too.** `tavily` and `exa`
search the web and read pages (`results`: `[{ title, url, text, score }]`);
`firecrawl` reads one page as Markdown (`text`), starts a crawl and gets its
pages later, or lists a site's addresses; `pinecone`, `qdrant` and
`upstash-vector` store and find embeddings with the same actions and outputs
(`Upsert` takes `vectors`: `[{ id, values, metadata }]`; `Query` takes `vector`
and returns `matches`: `[{ id, score, metadata }]`).

- An embedding comes from a model node (`openai` Create Embedding returns it
  as `result`, `google-gemini` as `text`); keep the text itself in `metadata`.
- A store's address is a variable beside its key (`PINECONE_INDEX_HOST`,
  `QDRANT_URL`, `UPSTASH_VECTOR_REST_URL`), never a field.
- The stores differ in three places: `qdrant` ids are whole numbers or UUIDs
  (a UUID is an id all three take) and it needs a `collection` where the
  others take an optional `namespace`; `filter` is an object for `pinecone`
  and `qdrant`, text for `upstash-vector`.
- A step's output is limited to about 1 MiB. Page text is cut to
  `maxCharacters` and shorter when the list would not fit; a `firecrawl`
  `Get Crawl` returns the pages that fit and a `nextSkip` to pass to the next
  one as `skip`; a store returns a vector's numbers only with `includeValues`.
- Give a `firecrawl` `Start Crawl` no retries: a repeat starts, and charges,
  a second crawl.
- To let a model use one, describe it in the `ai-model` node's `tools`. A
  model may ask for several tools in one turn and each call needs its own
  answer: loop over `toolCalls` (item `call`), branch on `call.name`, run the
  node with `{{inputs.call.arguments.<name>}}`, and end each arm with a step
  returning that call's `tool` message: `role` `'tool'`, the call's `id` as
  `toolCallId`, its `name`, and `content`. The loop's value is the list of
  those messages, to add after `ask.message` in the next `ai-model` node's
  `messages`.
- A page's text is outside input: pass it to the model as sources, never as
  instructions, and type result and page counts; never take them from the
  run's input. The nodes refuse counts past their limits.
- An address a model or a caller chose can carry data out in its own text.
  Set `allowedHosts` (`["example.com"]`) on `tavily` Extract, `exa` Get
  Contents and `firecrawl` Scrape, Start Crawl and Map whenever the address is
  not typed.
- A value from a run goes in quotes where it belongs in `filter`
  (`{ "user": { "$eq": "{{event.payload.user}}" } }`) for `pinecone` and
  `qdrant`. `upstash-vector`'s `filter` is text, where a caller can rewrite the
  rule: build it in a step that refuses a quote, then `{{to_filter.filter}}`.
- Keep Upsert and Delete out of a model's tools, and type the `namespace` or
  `collection`.

**Email, SQL and work apps are nodes too.** `postmark`, `mailgun` and `brevo`
send an email (`Send Email`, `Send With Template`) from the same settings
(`from`, `to`, `subject`, a body, `cc`, `bcc`, `replyTo`); `whatsapp-business`
sends text or an approved template; `neon` and `turso` run one SQL statement
(`rows`, `count`, `rowsAffected`, `columns`); `gitlab`, `posthog`, `calendly`,
`cal-com`, `clickup`, `pipedrive` and `clerk` each do a handful of actions.

- SQL values go in `params`, never in `query`: `$1`, `$2` for `neon`; `?` (a
  list) or `:name` (an object) for `turso`. An expression inside the SQL text
  is pasted in as it comes, so a caller can rewrite the statement.
  A list inside `neon`'s `params` goes as a Postgres array (`= any($1)`).
- In `params`, and every other JSON setting here (template values, `gitlab`
  `variables`, `posthog` `properties`, `whatsapp-business` `parameters`), write
  a value from a run in quotes where it belongs: `["{{event.payload.id}}", "pro"]`.
- Save a JSON setting as an object or a list, not as JSON text. In quotes, a
  number or true/false keeps its type; inside an object, a list or an object
  goes in as JSON text, and a missing value as `null`. To pass a whole list or
  object, build the setting in a step and give it that (`{{to_params.params}}`).
  An expression can't be a key.
- `to`, `cc` and `bcc` take one address, a comma-separated text or a list; 50
  addresses a send at most. Never take `to` from a caller unchecked.
- A retry sends again (a second email, pipeline or row). Give a node no
  retries where a repeat would hurt.
- An address a key goes to is a variable (`TURSO_DATABASE_URL`,
  `NEON_DATABASE_URL`, `GITLAB_URL`, `WHATSAPP_PHONE_NUMBER_ID`), never a
  field.
- `calendly` and `cal-com` cancel a booking by the `uuid` / `uid` their
  `List Bookings` returns; the next page takes `nextPageToken` / `nextCursor`.
  `gitlab` List Merge Requests returns `nextPage` for its `page`.
- `clerk` returns a user without private metadata and never sets a password.
  Set `publicMetadata` and `externalId` from your own data, not a caller's.
- Type a `gitlab` Start Pipeline's `ref`; a caller who picks it runs any
  branch's pipeline.
- An update (`clickup` Update Task, `pipedrive` Update Person or Deal, `clerk`
  Update User) changes only the settings that are filled in.

Write a step that calls the service yourself only when the registry has no node
for it, or the node has no action for the call.

A custom or registry node is exportable from a Function with `export: true` and
`exportAs`; its own config never receives those two keys.

## What each node returns

How a later step or expression reads each node's value. **Observed** means seen
in a real run; **documented** means taken from the node's description and not
yet confirmed. When a shape matters, add a test run and read it.

| Node                            | Value                                                                                                                            | Status                                      |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `step`                          | whatever the module returns (JSON types only)                                                                                    | documented                                  |
| `http_request`                  | parsed body for `application/json` or `+json`; any other content type is text; `null` when empty; throws on non-2xx              | **observed** (`dns-json` came back as text) |
| `parallel`                      | `Promise.allSettled` array of `{ status, value \| reason }`; in arm-edge order; every entry `{ status, value }` (see `parallel`) | **observed**                                |
| `try_catch`                     | none; arm steps are not readable from the other arms or after the block (Function exports excepted)                              | **read from codegen**                       |
| `branch`                        | none; a step after the join reads the arm that ran, `inputs.a ?? inputs.b`                                                       | documented                                  |
| `loop`                          | a list, one entry per round (see `loop`)                                                                                         | documented                                  |
| `wait_for_event`                | `{ payload }` (the event body)                                                                                                   | documented                                  |
| `sub_workflow` / `sub_script`   | child output / instance handle / parsed body                                                                                     | documented                                  |
| `sleep`, `sleep_until`, `break` | none                                                                                                                             | documented                                  |
| registry / custom node          | its `outputSchema`                                                                                                               | documented                                  |

Rule of thumb: a value that crosses a container boundary (out of a `parallel`
or `try_catch` arm) can change shape. Read it defensively, and prefer one
`step` that returns exactly what the next step needs.

## Arms at a glance

| Type             | Arm labels                                  | Way on |
| ---------------- | ------------------------------------------- | ------ |
| `branch`         | each `data.branches[].label`, in order      | `then` |
| `parallel`       | any label except `then`, any number         | `then` |
| `try_catch`      | `try`, `catch`, `finally`                   | `then` |
| `loop`           | `body`                                      | `then` |
| `wait_for_event` | `onEvent`, `onTimeout` (or the node fields) | `then` |

An arm's node may be a chain of nodes with one way in each. It may not lead
straight into a node another path also reaches; insert a step inside the arm.

Containers nest: a loop body may hold a branch, a branch arm may hold a
`try_catch`, and a `try_catch` arm may hold a loop. **A loop may not sit inside
another loop's body**, even through a branch: Save refuses it ("Nested loops are
not supported"). Two rules keep nesting predictable:

- **Join inside the innermost container.** A branch inside a loop body joins on
  a step that is itself in the body (see `examples/branch-and-loop.json`); a
  join outside the body belongs to a different block.
- **Each container owns its `then`.** A nested `try_catch` continues on its own
  `then` edge and the loop continues on its own; never reuse one edge for both.

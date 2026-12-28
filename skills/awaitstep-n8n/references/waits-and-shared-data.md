# Hand-drawn loops, waits and shared data

For an export in which a line leads back to an earlier node, a webhook answers
and the run then waits, or several chains read and write the same data. The
chat at the end has all three.

## A line drawn back to an earlier node

n8n lets a connection lead back to any node; an AwaitStep graph has no cycles.
When the node it leads to is not a Loop Over Items node, the nodes on the way
round are the body of a `loop`:

1. **The body starts at the node the line leads back to.** What ran before it
   stays before the loop.
2. **`"loopType": "while"` with no `condition`** repeats until a `break`. Use a
   `condition` only when a value from before the loop decides it: a condition
   cannot read a node in the body.
3. **Every arm that leaves the circle ends in a `break`**, one node per arm.
   What it led to goes on the loop's `then` edge. When arms leave to different
   nodes, put a `branch` there. It cannot read a node in the body, so declare
   `let exit = ''` in an inline step before the loop, set it (`exit =
'approved'`) in an inline step before each `break`, and compare `exit`.
4. **Drop each line that leads back.** An arm with nothing left to do ends
   there; an empty `branch` arm needs no edge.
5. n8n repeats without a limit. The loop stops with an error after
   `maxIterations` rounds (100,000 when absent), and Cloudflare limits the steps
   of one run: tell the user when a run could go round thousands of times.

**A round cannot read an earlier round's values.** To carry something along (a
history, a cursor, a count), declare it in an inline step before the loop and
change it in an inline step in the body:

```ts
const turns: { user: string; assistant: string }[] = []
```

```ts
turns.push(ask_model)
```

Step modules read it as `inputs.turns`. A `while` loop's `condition` can read it
too. A resumed run runs inline code again over the saved step values, so it ends
up the same: do nothing there but change variables. Read no clock and make no
call.

`$runIndex` is `inputs.index` in a step module and `{{inputs.index}}` in a
field. Both start at 0, so `$runIndex < 2` is true for three rounds. Inline code
does not have it.

## Answer first, then wait

A `respondToWebhook` node in the middle of a chain answers the caller, and the
chain goes on. With a Wait after it, build a **workflow**: it answers
`202 { "instanceId" }` as it starts.

- **An id made up for the caller** (a Crypto node, `$execution.id`) becomes the
  run's own: `event.instanceId` in a step. Drop the node that made it. A caller
  that must choose the id sends it as `instanceId`.
- **An answer made of anything else** cannot come from the graph. Write it in
  `handlers/fetch.ts`, or tell the user what the caller no longer gets.
- **`$execution.resumeUrl`** has no equivalent. n8n makes an address for each
  run; here the caller sends an event to one address and names the run:

  ```json
  {
    "action": "send-event",
    "instanceId": "<the id it was given>",
    "type": "chat-message",
    "payload": { "message": "Hello" }
  }
  ```

  The caller must change. Tell the user, with this body.

- **`$json.body` after the Wait** is `<wait>.payload`, and so is `$json.query`
  after someone clicks a link: it holds what your handler sends. A payload is not checked
  against `trigger.inputs`, so check its shape before use.
- **The If that asks "did it time out?"** (`$json.body` does not exist) goes.
  n8n's Wait has one output for both; `wait_for_event` has two, so the If's arms
  become `onEvent` and `onTimeout`.
- An event sent while the run is busy waits its turn. n8n refuses it with a 409.
- A Wait that answers its caller with a later node's value
  (`responseMode` other than `onReceived`) cannot: the caller reads the result
  from its own address, below.
- **n8n signs the resume address; a run's id is not a secret.** Whoever has the id
  can send the run an event and read its status, and whoever starts a run gets
  the id. So a person who asks for a refund could approve it. An id the caller
  chooses (`order-42`) can be guessed. Tell the user, and when the event is a
  decision, or the Wait has `incomingAuthentication`, build the check in
  `who-may-answer.md`.
- **A resume address in an email** needs a page of your own, because a link cannot
  send an event: same file.

## Chains that share data

Two chains that never meet but use the same Data Table, static data or store
can be one artifact. Fold a chain into the main one when it is:

- **A webhook that reads what the main chain wrote.** A path of
  `handlers/fetch.ts`, which answers it and passes every other request to the
  trigger. It has no steps and no retries.
- **A schedule that deletes old rows.** Nothing, when the data moves to KV and
  each write sets `expirationTtl`.

Any other chain is an artifact of its own, bound to the same KV or D1. Ask the
user before folding: they may count on two workflows.

## Data Tables

The `dataTable` node keeps rows in n8n's own database. Choose by how the rows
are used, declare the binding (`awaitstep-bindings`), and say which you chose:

| Rows are                                                             | Use                                                                                 |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Found by one key, and read as a whole or left to expire              | KV: the key column is the key, the row is the JSON value                            |
| Searched, sorted or counted by other columns, or changed by two runs | D1: a table with the same columns, plus `id`, `createdAt` and `updatedAt` when read |

- **KV may give an older value for a minute or more after a write**, and keeps
  the last of two writes. What a run needs back in a later step stays in the run
  (above); KV holds the copy others read. It takes one write a second for each key.
- `expirationTtl` is in seconds, 60 at least, and starts again with each write.
- `operation` (default `insert`): `insert`, `get`, `update`, `upsert`,
  `deleteRows`, and `rowExists` and `rowNotExists`, which are a read and a
  `branch`. An `update` changes only the columns it names, while a KV `put`
  replaces the value: write the whole record.
- **Conditions are joined by OR unless `matchType` is `allConditions`.** The
  export leaves out the default, `anyCondition`, so two conditions without a
  `matchType` find rows that meet either one. When that looks like a mistake (a
  customer's id and a status), ask the user: their n8n workflow does it today. It
  holds for `get`, `update`, `upsert` and `deleteRows`.
- A condition without an operator is `eq`. `get` returns 50 rows unless
  `returnAll` is on or `limit` is set. With `orderBy` on, the defaults are
  `createdAt` and `DESC`.
- `resource: "table"` (create, list, update, clear or delete a whole table) has
  no equivalent in a run: the user makes the table once. To clear one is a
  `DELETE` in a step.
- An operation belongs in the step that has the values. A `get` and the call
  that uses it can be one step; a write after a paid call is a step of its own.
- The rows do not move. When old ones matter, the user exports them.
- D1 needs its table before the first run. Give the user the `CREATE TABLE`.

## Worked example: a live chat

The n8n version has 24 nodes and three triggers. A POST starts a chat and gets
its id. The run waits up to five minutes for each message, asks a model, saves
the turn and goes back to the Wait. A second webhook reads a chat, and a
schedule deletes chats a day after their last change.
`examples/live-chat.json` is the document it becomes: one workflow.

| n8n node                                                        | Becomes                                                                                      |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `Start a chat` (Webhook), `Answer with the chat id`             | trigger: `http`, `POST`. It answers with `instanceId`                                        |
| `New chat id` (Crypto)                                          | dropped: the run's own id                                                                    |
| `Open the chat` (Data Table, insert)                            | node `open_chat`, a KV write that expires after a day                                        |
| the lines from `Save the turn` and `Is there text?` to the Wait | node `chat_loop`, a `while` loop; `history`, an inline step before it, holds the turns       |
| `Next message` (Wait), `Five quiet minutes?` (If)               | node `next_message`, `wait_for_event`; its `onTimeout` is the `break` `quiet_exit`           |
| `End the chat?`, `Is there text?` (If)                          | node `end_or_reply`, one `branch`: `end` (the `break` `end_exit`), `reply`, and an empty arm |
| `Message`, `Get the history`, `Ask DeepSeek`, `Reply`           | node `ask_deepseek`, one step, `retryLimit: 1` for `maxTries: 2`                             |
| the error output of `Ask DeepSeek`, `No answer`                 | node `answer`, a `try_catch`; its `catch` adds the failed turn                               |
| `Save the turn` (Data Table, update)                            | `add_reply` and `add_error` (inline), then node `save_turns`, a KV write                     |
| `Close the chat` (Data Table, update)                           | node `close_chat`, on the loop's `then` edge                                                 |
| `Read a chat` and the six nodes after it                        | folded into `handlers/fetch.ts`, below                                                       |
| `Every hour`, `Delete chats older than a day`                   | dropped: KV expires them                                                                     |

Keep the model the export names. This example's was retired, so it names a current
one and turns off thinking, which the old model didn't do. DeepSeek is also a
choice of the registry's `ai-model`. Here one step reads the
history, calls the service and refuses an empty reply, so that one is tried
again too: with `ai-model`, build `messages` in a step before it.

The handler is a project file, so write it after the first save, as
`awaitstep-ide` says:

```ts
import httpTrigger from '#awaitstep/trigger'
import { kv } from '#awaitstep/cloudflare'
import type { FetchContext } from '#awaitstep/runtime'
import type { Env } from '#awaitstep/env'

export default async function (context: FetchContext<Env>): Promise<Response> {
  const { env, request } = context
  const url = new URL(request.url)
  if (request.method === 'GET' && url.pathname === '/messages') {
    const chatId = url.searchParams.get('chatId') ?? ''
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(chatId)) {
      return Response.json({ error: 'chatId is required' }, { status: 400 })
    }
    const chat = await kv(env, 'CHATS').get(chatId)
    if (!chat) return Response.json({ error: 'Chat not found' }, { status: 404 })
    return new Response(chat, { headers: { 'content-type': 'application/json' } })
  }
  return httpTrigger(context)
}
```

Tell the user what changed: the start answers `202 { "instanceId" }`, messages
go to one address as events, a message sent during a reply waits instead of
being refused, an empty reply is tried again, a turn's `round` no longer counts
empty messages, and reading right after a reply may show the turn before it. The
start answers before `open_chat` has run, so a read just after it may get a 404:
the caller tries again. Anyone with a chat's id can read it and write in it.

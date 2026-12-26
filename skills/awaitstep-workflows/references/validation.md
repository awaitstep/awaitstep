# What a document must pass

A document is judged at three gates. A document built to pass only the first
saves over the API and then fails in the editor, which is where an imported
file is opened and saved.

| Gate               | When it runs                                       | What it does                                                 |
| ------------------ | -------------------------------------------------- | ------------------------------------------------------------ |
| **Save**           | `POST /workflows/:id/versions`                     | Refuses with `400 { details: [{ path, message, nodeId? }] }` |
| **Publish Check**  | The editor, when a person opens, edits or saves it | Errors block Save; warnings do not                           |
| **Check / deploy** | `POST …/source/check`, test sessions, deploy       | Refuses what generated code cannot run                       |

Save refuses a broken shape and what the generated code could not run (see
"What the generated code cannot run" below). **It does not run the rest of the
Publish Check.** A document can save over the API and still show red errors in
the editor. So build to the Publish Check, which is the strictest of the three:
the rules below are what it enforces, and each says whether Save enforces it
too. You cannot run the Publish Check from a key. Walk the list yourself before
saving, and say in your report that you did, not that it passed.

## Walk the whole graph

Refused by Save **and** the Publish Check:

- `entryNodeId` names a node; node ids are unique; every edge's `source` and
  `target` name nodes.
- No cycle. Every node is reachable from the entry, or it would never run.
- An arm may not lead straight into a node another path also reaches. Put a
  step in the arm first (`references/ir.md`).
- A function (`kind: "script"`) has no `sleep`, `sleep_until` or `wait_for_event`.
- The trigger block's own rules: it needs `http` or a schedule; input names are
  identifiers, declared once, never `instanceId`; a required input has no
  `default`; a GET or DELETE trigger takes no object or list input; a schedule
  is not listed twice, and its `params` pass the inputs or it has
  `"paramsFrom": "handler"` and no `params` (`references/operate.md`).

Refused by the Publish Check (the editor):

- **A step with one outgoing edge at most.** `step`, `sleep`, `sleep_until` and
  `http_request` have a single way on. To go two ways, use a `branch` or
  `parallel`.
- A node's `name` and a step's `code` are not empty.
- A registry or custom node whose type is not installed:
  `Node type "<id>" isn’t installed.` Save accepts it, and `source/check` then
  reports `Codegen not yet implemented for node type: <id>`. For a registry
  node this is the expected state until the user installs it (`node-data.md`).

## What the generated code cannot run

Refused by Save, the Publish Check, `source/check`, a test session and a
deploy, all with the same message. The person who asked for the workflow does
not know these rules, so they are yours to keep:

- **An inline step does not `return` while more is still to run.** Inline code
  is pasted into the body, so its `return` leaves the run, the loop or the
  parallel path it sits in. It may `return` only as the last step of the run or
  the last of a parallel's path, and **never straight in a loop's body**: there
  it would end the loop on the first round (in a Function, the whole run). To
  give a round a value, use a module step that returns it. In a Function it may
  not return the response while any node has "Return this value" on.
- **An inline step does not declare a name the generated code uses.** At its top
  level it may not declare or import `env`, `event`, `flow`, `step`, `stepArgs`,
  `waitForEventOrTimeout`, `createWorkflowContext`, `createInlineHost`,
  `createAwaitstepPlatform` or `platform`; nor `$<name>` for any node's name as
  code reads it, nor `<name>__instance` for a `sub_workflow`'s. Inside a loop's body add `_loop_i`,
  `_loop_turns`, `_loop_exit`, `_results` and `_round`; inside a catch arm add
  `err`. Pick a domain name (`total`, `invoiceCount`).
- **An inline step does not declare a name another node binds in its scope**: a
  step's variable name, or a name another inline step declares in the same
  block. The same name in a sibling arm is fine.
- **A loop's `itemVar` is not the name of a step inside that loop** whose
  variable holds a value.
- **A node connected inside a container runs inside it.** A node reached from a
  loop's body, or from only some paths of a `branch` or `try_catch`, and also
  joined from elsewhere would run after the container instead: "… is connected
  inside … but would run after it instead". Connect it to one node inside the
  container, or to the container's `then`. A node an inner branch's arms meet
  at that an outer arm also leads to counts as joined from elsewhere: it runs
  after the outer branch, so every path through that branch must reach it. A
  node every way through a nested block meets at, and only those ways lead
  to, is fine: it runs right after that block, inside the same arm. Any other
  node that only one arm of a `parallel` leads to is refused: after the
  parallel it would wait for the other arms and run even when its arm failed.
- **The size limits** in `references/ir.md`: containers 50 deep, each rejoin in
  a row counting as a level.

## Node by node

Each rule is for the node's `data` unless it says edges. A rule marked
**(Save)** is also refused by the API; the others are the Publish Check's alone,
which means the API accepts the document and the editor then blocks it.

### `loop`

- Needs a `body` edge **(Save)**.
- **No loop inside a loop body (Save):** "Nested loops are not supported". A loop inside a `branch` arm inside a body is the same thing. To
  work through a list of lists, flatten it in a step first, or call a
  `sub_workflow` per outer item.
- `loopType` is `forEach`, `while` or `times` **(Save)**. `forEach` needs
  `collection`; `times` needs `count` of 1 or more **(Save)**.
- `itemVar` is a plain identifier: not a keyword, not starting with `$`, and
  not one a generated body already binds: `env`, `event`, `inputs`, `step`,
  `ctx`, `flow`, `stepArgs`, `waitForEventOrTimeout`, `err`, `index`, `Promise`,
  `_loop_i`, `_loop_turns`, `_loop_exit`, `_results`, `_round` **(Save)**. `item`
  or a domain word (`invoice`, `order`) is the safe choice.
- A body of inline steps only gives the loop **no value**: `inputs.<loop>` is
  `undefined` after it. A round's value comes from a node in the body that gives
  one: a module step with a `return`, an `http_request`, a registry node. A
  module step with no `return` gives none either.

### `try_catch`

- Needs both a `try` edge and a `catch` edge **(Save)**. `finally` and `then`
  are optional. Any other label is refused **(Save)**.

### `branch`

- At least one entry in `data.branches`; labels are unique.
- Every branch **with a condition** has an edge whose `label` equals it. A
  branch with an empty condition is the `else`; it needs no edge only if nothing
  should happen in that case.
- The last entry should be the empty-condition `else`. Otherwise the Publish
  Check warns: "Add a last branch with no condition to cover every other case."

### `parallel`

- A `parallel` with no outgoing edge is refused. With one it warns: connect at
  least two arms, or use a plain chain.
- There is no `race` node: a stored one is refused on save.

### `wait_for_event`

All of these are Publish Check errors, so an imported document fails on them:

- `eventType` is not empty and is **letters, digits, `-` and `_` only**
  (`^[a-zA-Z0-9_-]+$`, 100 characters at most). Dots are refused:
  `refund-decision`, not `refund.decision`.
- `timeout` is set, is a valid duration and is at most 365 days. A save refuses
  one it can't read **(Save)**; the Publish Check also wants it set.
- **`onEventNode` and `onTimeoutNode` are both set**, to existing nodes, and are
  **different nodes**. The edges labelled `onEvent` and `onTimeout` are not
  enough on their own: set the two fields to the same two target ids.
- Its outgoing edges are only `onEvent`, `onTimeout` and `then`, each used at
  most once.

### `sleep`

- `duration` is a fixed duration (see Durations below), above zero and at most
  365 days **(Save)**, with `Sleep "<name>": Duration …`.

### `sleep_until`

- `timestamp` is a fixed ISO 8601 date-time with a zone, at least an hour away.
  A `{{…}}` expression is refused **(Save)**.

### `http_request`

- `url` is not empty and `method` is set.
- `method` is written in capitals (`POST`, not `post`) **(Save)**, here and on
  `sub_script`. `body` is sent only for `POST`, `PUT`, `PATCH` and `DELETE`.

### `sub_workflow` and `sub_script`

- On `target: "awaitstep"` (the default) `sub_workflow` needs `workflowId` and
  `sub_script` needs `scriptId` **(Save)**: "Pick a workflow to call." / "Pick a
  function to call." On `target: "cloudflare"`, `params.cf.scriptName` is needed,
  and for `sub_workflow` also `params.cf.workflowName` and `params.cf.className`
  **(Save)**.
- A picked id that no longer exists, a target out of reach, a target of the
  other kind (a function picked by `sub_workflow`), or a Worker or workflow
  name AwaitStep deployed typed on the Cloudflare side saves with a warning and
  is refused at deploy, in a test session and in a local run.
- A picked target not deployed where the caller is saves with a warning; a
  deploy to an account where it isn't live is refused **(Deploy)**.

### Registry and custom nodes

- Every required field that shows for the node's `action` is set. Missing ones
  are warnings in the editor and a refusal at deploy and `source/check`. A
  field whose `showWhen` condition does not hold is hidden, so it never counts
  as missing, and its value is not sent to the node. A secret field is left out
  of `data`; its env var is one of the workflow's variables (mirrored in
  `runtime.env`).
- A select holds one of its exact options. Any other value (`send_message`
  for `Send Message`) hides the fields that depend on it, so it is a warning in
  the editor and at deploy ("Action isn't one of its options").

## Values that look right and are not

- **Durations** are a whole number, a space, then one of `second`, `seconds`,
  `minute`, `minutes`, `hour`, `hours`, `day`, `days` in lower case:
  `"90 seconds"`, `"2 days"`, exactly as the canvas writes them. Every duration
  follows it: a sleep's `duration`, a wait's `timeout`, a Call Workflow's
  `timeout`, a workflow step's `retryDelay` and `timeout` (`data` or
  `config.timeout` / `config.retries.delay`), and a custom node's fields with
  `format: "duration"`. A save refuses a bare `"30"`, `"5 min"`, `"30s"`,
  `"10 Minutes"`, `"1 week"`, `"1day"` or a `{{…}}` expression with
  `… can’t be read: write a number, a space and seconds, minutes, hours or days
in lower case, like 30 seconds`: Cloudflare would read those as milliseconds
  or not at all. A custom node's field is refused on Check, deploy and test
  runs. A Function's step settings are read by its own runtime and not held to
  this.
- **Timeouts** on a step, a durable HTTP request, a Call Function or a registry
  node are at most 30 minutes; a save refuses a longer one. A Sleep, a wait's
  `timeout` and a Call Workflow's `timeout` go up to 365 days.
- **Event types** carry no dots or spaces (see the wait above).
- **`exportAs`** is a plain identifier (`^[A-Za-z_$][A-Za-z0-9_$]*$`).
- **Expressions** name only nodes whose value is in scope where the node runs
  (earlier in its block or one around it, on every path into a join), never
  the node itself, and `{{inputs.name}}` only a name in that same scope
  (`references/expressions.md`). Save does not check this; the Publish
  Check and `source/check` do.
- **Step code** is a module whose function is named exactly the step's variable
  name, and never calls `step.*` (`references/step-code.md`).

## Before you save

1. Count the outgoing edges of every `step`, `sleep`, `sleep_until` and
   `http_request`: one at most.
2. Every `branch` condition has an edge under its label; the `else` is last.
3. Every `try_catch` has `try` and `catch`; every `loop` has `body` and no loop
   inside it.
4. Every `wait_for_event` has a clean `eventType`, a `timeout`, an `onEvent`
   and an `onTimeout` edge, and both `onEventNode` / `onTimeoutNode` fields set
   to those targets.
5. Every duration uses the units above.
6. No node can be reached by two paths unless a step sits inside each arm.
7. Names do not clash: a loop's `itemVar` is not a step name inside it, and no
   inline step declares a name from the list above.
8. No inline step has a `return` unless it is the last step of the run or of a
   parallel's path. None straight in a loop's body.
9. Whatever reads `inputs.<loop>` follows a loop whose body has a node that
   gives a value (a module step that returns one).

Then save, fix every `details[].message` the answer carries, run
`source/check`, and report what was checked and what could not be (the
Publish Check).

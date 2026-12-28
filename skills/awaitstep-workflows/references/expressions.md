# Expressions

An expression passes a value from one node to another without glue code. The
canvas resolves it at code-generation time.

## Grammar

```
{{nodeId.property}}
{{nodeId.nested.property}}
{{nodeId.arrayField[0].name}}
{{nodeId.headers["content-type"]}}
{{nodeId.property ?? "fallback"}}
{{inputs.name}}
{{inputs.name.nested.property}}
{{event.payload.field}}
{{env.NAME}}
```

- `nodeId` is the **node id** (or its generated variable name; the validator
  accepts either, the id is stable).
- `inputs.name` is a value by its **name** where the node runs (see Scope).
  It is the only way a field reads what an inline step declares: an inline
  step has no value of its own, so `{{inline_step.message}}` reads nothing.
- `event.payload.field` is what the run was started with, and `env.NAME` an
  ordinary variable of the workflow (a channel id, an address), so neither needs
  a step to pass it on. A secret never goes in a field this way.
- The path is property access, `[n]` for an array index, `["key"]` for a key
  that is not an identifier.
- `?? literal` supplies a default when the value is `null` or `undefined`;
  the literal is a string, number, `true`, `false` or `null`.
- The text between the braces is at most 256 characters.

To keep literal braces in text, put a space after them: `{{ name }}` is text.

`${…}` in a settings field is text and is sent as typed; a save says so under
`warnings`. Never write code there, in either form. Compute the value in a step
and insert the step's result. In an older workflow you may meet
`{{${btoa(env.KEY)}}}`: code a field once ran. It is refused until it is moved to
a step the same way.

## Where it works

| Field type      | Expressions                                                  |
| --------------- | ------------------------------------------------------------ |
| `string`        | Yes, embedded: `Hello {{user_step.name}}`                    |
| `expression`    | Yes, the whole value                                         |
| `textarea`      | Yes, embedded                                                |
| `number`        | No — compute it in a step                                    |
| `select`        | No — options are fixed at design time                        |
| `secret`        | No — secrets bind to env vars                                |
| `code` / `json` | Only well-formed expressions are read; other braces are code |

Branch conditions and loop collections are expressions too. They are JavaScript
conditions over upstream variable names; the canvas writes bare names
(`review.decision === 'approved'`), and `{{…}}` is resolved if you write it.
They run again on every replay, so `Date.now()`, `new Date()`, `Math.random()`
and `crypto.randomUUID()` are refused in them; compute those in a step.

## Scope

- A node may name a node whose value is **in scope where it runs**: one that
  ran before it in the same block or in a block around it, and that holds a
  value (a step with a `return`; never a sleep, a branch or an inline step).
  The generated code writes the name as a variable, so scope is the code's:
  - a node inside a branch arm, a loop body, a try/catch path or a parallel
    branch is out of reach once that block has ended, and from a sibling arm;
  - a node after the join of a branch or a wait runs at the end of every arm,
    so it may read only what **every** arm into the join has. To use a value
    one arm makes, read it inside that arm, or declare it before the branch in
    an inline step (`let message = "none"`) and assign it in the arm.
  - in a Function the same holds for a returned value: it is read only where
    it is set, though the code declares it at the top so it can be returned.
    A later node, a missing node, the node itself or one out of scope is an
    error, but **the API save does not check it**: a `POST /versions` with one
    succeeds. `source/check` reports it, and deploys and test runs refuse it.
    Run the check after every save.
- `{{inputs.name}}` reads a value by the name it has where the node runs: an
  earlier node's variable name, a name an earlier **inline** step declares at
  its top level (`const message = …` → `{{inputs.message}}`), or what the
  node's container binds (`{{inputs.<itemVar>}}` and `{{inputs.index}}` in a
  loop body, `{{inputs.error}}` on a catch path). It is the same value a step's
  code reads as `inputs.name`. Only a name that holds a value counts: not a
  step with no `return`, and not an inline step's own name. The same scope
  holds: a name nothing before the node gives, or one only some arms into a
  join set, is an error.
- `event`, `env` and `trigger` are always in scope. `event.payload` is the
  trigger body. The reliable way to pass trigger data downstream is a step that
  returns the fields you need, then reference that step.
- Expressions are resolved for references, not type-checked: `event.payload`
  has no inferred fields here. For typed trigger data, write a step whose
  `event` is typed with the generated `Inputs` from `#awaitstep/trigger` (or a
  local payload type), narrow it, and return the fields downstream.
- Only upstream nodes appear in autocomplete.

## What it becomes

| Expression                     | Generated code               |
| ------------------------------ | ---------------------------- |
| `{{create_user.email}}`        | `create_user.email`          |
| `{{list[0].id}}`               | `list[0].id`                 |
| `{{user.name ?? "anonymous"}}` | `(user.name ?? "anonymous")` |

Inside a text value — a step name, a message body, an HTTP node's URL, header
or query value, a sub-script's URL or header — it becomes `${…}` in a template
string.

## Node id or variable name?

- In a settings field, `{{…}}` accepts the node id or the generated variable
  name. Prefer the **id**: it does not move when a display name changes.
- In step code and in a branch/loop condition, use the **variable name** — the
  sanitized display name (see `step-code.md`). There is no `{{}}` there.
- When a display name is ambiguous (duplicates, reserved globals), read
  `GET /workflows/:id/source` and use the variable the generated call uses.

## Validation messages

| Message                                                     | Meaning                              |
| ----------------------------------------------------------- | ------------------------------------ |
| `“{{}}” isn’t a valid expression…`                          | Empty or not in the grammar          |
| `“{{x.y” is never closed with }}.`                          | Missing closing braces               |
| `… is too long for an expression (256 characters at most).` | Shorten it                           |
| `There’s no step called “x” in this workflow.`              | No node has that id or variable name |
| `“x” runs after this node…`                                 | A forward reference                  |
| `“x” is this node itself…`                                  | A node cannot read its own output    |

On the canvas the message appears under the field (or below the node's form);
Save waits for it to be fixed. Deploy and test runs refuse a workflow with one.

## Examples

```json
{ "url": "https://api.example.com/users/{{fetch_user.id}}" }
{ "to": "{{create_user.email}}", "subject": "Welcome, {{create_user.name ?? \"friend\"}}" }
{ "condition": "charge.success === true" }
{ "collection": "{{list_orders.items}}" }
```

To pass trigger data to several nodes, extract it once:

```ts
export default async function parse_trigger({
  event,
}: {
  event: { payload?: { orderId?: string; userId?: string } }
}) {
  return {
    orderId: event.payload?.orderId,
    userId: event.payload?.userId,
  }
}
```

Then use `{{parse_trigger.orderId}}` downstream.

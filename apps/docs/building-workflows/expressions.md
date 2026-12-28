---
title: Expressions
---

# Expressions

Expressions let you pass data from one node to another without writing glue code. They use a <code v-pre>{{ref.property}}</code> syntax that is resolved at code generation time.

## Syntax

```
{{ref.property}}
{{ref.nested.property}}
{{ref.arrayField[0].name}}
{{ref.headers["content-type"]}}
{{ref.property ?? "fallback"}}
```

- `ref`: what the value comes from. It is one of four kinds:
  - a node that runs earlier, by its ID or by its variable name (the node's name in lowercase with spaces turned into `_`, such as `get_user`). An ID wins if both match.
  - `event`, the run's trigger data: <code v-pre>{{event.payload.orderId}}</code>
  - `env`, an environment variable: <code v-pre>{{env.REGION}}</code>
  - `inputs`, a value by the name it has where the node runs: <code v-pre>{{inputs.message}}</code>. The name is an earlier node's variable name, a name an earlier inline step declares (`const message = …`), or what a loop or a catch path gives the nodes inside it (the item, `index`, `error`). A step's code reads the same value as `inputs.message`.
- `property`: a dot-separated path into the value
- `[0]`: array index access; `["key"]`: quoted keys for properties that are
  not valid identifiers (hyphens, spaces)
- `?? literal`: a default applied when the value is `null`/`undefined`;
  literals may be a `"string"`, number, `true`/`false`, or `null`

In a node's settings, anything inside <code v-pre>{{ }}</code> that does not
match this grammar is an error (see [Validation](#validation)). To keep braces
as text (a template for a service further on), put a space after them:
<code v-pre>{{ name }}</code> stays as it is. In code and JSON fields, and in a
step's code, braces are the language's own. Only a well-formed expression there is read, and other braces are left as they are (code kept from an older workflow is the one
exception, below).

Only <code v-pre>{{ }}</code> inserts a value. A `${price}` typed in a setting is sent as those characters, and saving says so in case you meant a value. Code goes in a step: work the value out there, and insert that step's result.

Until workflow format 4, a `${…}` in an HTTP node's URL, headers and query values, or in a marketplace or custom node's settings, ran as code. A workflow saved before that is converted when it is next opened, saved or deployed: `${env.REGION}` becomes <code v-pre>{{env.REGION}}</code>. Code such as `${btoa(env.KEY)}` becomes <code v-pre>{{${btoa(env.KEY)}}}</code>, which is marked as a problem. Until you move it to a step, the workflow can't be saved in the editor or deployed.

## Where expressions can be used

Expressions work in config fields of type `string`, `expression` and `textarea`, and in the Loop **Collection** and **Condition** and the Exit **Condition**. Branch conditions are plain JavaScript, and a <code v-pre>{{...}}</code> in one is resolved too.

A value that is only one expression keeps its type, so an array or an object stays an array or an object. An expression mixed with other text becomes a template string. An HTTP node's URL, header values and query values are always template strings.

| Field type   | Expression support                                                                         |
| ------------ | ------------------------------------------------------------------------------------------ |
| `string`     | Yes: embedded in the value, e.g. <code v-pre>Hello {{user_step.name}}</code>               |
| `expression` | Yes: the entire value is an expression                                                     |
| `textarea`   | Yes: embedded in multi-line text                                                           |
| `json`       | Yes: in any value, at any depth (see [JSON settings](#json-settings))                      |
| `secret`     | No: it is a fixed environment variable name                                                |
| `code`       | Yes: in a step's code, <code v-pre>{{get_user.plan}}</code> becomes `inputs.get_user.plan` |

### JSON settings

A setting of type `json`, such as a filter or a list of parameters, takes expressions in its values. Write each one in quotes:

```json
{ "column": "user_id", "op": "eq", "value": "{{event.payload.user}}" }
```

A value only fills the place its expression has. Whatever it holds, it can't end the text, add a key or add an entry.

- In a saved list or object, an expression on its own keeps a number or `true`/`false` as it is, and a missing value is `null`.
- There, a value that is a list or an object goes in as JSON text. To pass a whole one, build the setting in a step and give the setting that value alone: <code v-pre>{{to_filter.filter}}</code>.
- When the setting itself is a list, its entries, and the values directly in an object in it, are passed as they are, lists and objects included.
- An expression can't be a key.

A setting sent through the API as JSON text also takes an expression without quotes (<code v-pre>{"limit": {{event.payload.limit}}}</code>), which passes the value itself. The text `10`, `true` or `null` becomes a number, true/false or null. In quotes there, it is always text, and a missing value is the text `undefined`.

## Examples

### Passing an email address

In a **Send Email** node's "To" field:

```
{{create_user.email}}
```

This resolves to the `email` property of the value the `create_user` node returned. You can use the node's variable name too, such as <code v-pre>{{create_user.email}}</code>.

### Nested property access

```
{{parse_webhook.body.order.id}}
```

### Reading a name an inline step declares

An inline step has no value of its own, but the names it declares are handed to the nodes after it. With an inline step that holds `const message = …`, a **Slack** node's "Message Text" field reads it as:

```
{{inputs.message}}
```

### Embedding in text

In a message body field:

```
Hello {{user.firstName}}, your order {{place_order.orderId}} has been confirmed.
```

## How expressions resolve

At code-generation time, <code v-pre>{{ref.property}}</code> is replaced with a JavaScript property access on the node's variable. An ID and a name give the same result. If a node's ID is `g` and its name is **Get user**:

```txt
{{g.plan}}                            →  get_user.plan
{{get_user.plan}}                     →  get_user.plan
{{get_user.items[0].id}}              →  get_user.items[0].id
{{get_user.name ?? "anonymous"}}      →  (get_user.name ?? "anonymous")
{{event.payload.id}}                  →  event.payload.id
{{env.REGION}}                        →  env.REGION
{{inputs.message}}                    →  message
```

Inside text fields such as an HTTP node's URL, an expression is wrapped in `${}`:

```typescript
const Call = await flow.inline('Call (h)', () =>
  flow.http({ url: `https://api.example.com/${get_user.plan}/${event.payload.id}` }),
)
```

A node's name is not resolved, so an expression in a node's name stays as written.

## Autocomplete

In config fields that support expressions, the UI provides autocomplete. After typing <code v-pre>{{</code>, a dropdown shows every node that runs earlier and its typed output fields. Navigate with arrow keys and press Enter to insert.

The autocomplete tree mirrors the `outputSchema` of each node definition.

## Validation

AwaitStep checks every expression in a node's settings: on the canvas, in
Code and before a deploy:

| Error                                                             | Cause                                                                |
| ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| <code v-pre>“{{}}” isn’t a valid expression…</code>               | Empty, or not in the grammar above                                   |
| <code v-pre>“{{x.y” is never closed with }}.</code>               | <code v-pre>{{</code> with no <code v-pre>}}</code> of its own       |
| <code v-pre>“${btoa(env.KEY)}” is code…</code>                    | A text setting takes a value, not code. Work it out in a step        |
| `… is too long for an expression (256 characters at most).`       | The text between the braces is too long to read                      |
| `There’s no step called “x” in this workflow.`                    | No node has that id or name                                          |
| `“x” runs after this node…`                                       | The node runs later, so its value isn't there yet                    |
| `“x” is this node itself…`                                        | A node can't read its own output                                     |
| `“x” doesn’t run on every path to this node…`                     | The node is after a join, and only some paths into it run `x`        |
| `“x” isn’t in reach of this node…`                                | `x` runs on another path, or inside a loop or block that has ended   |
| `“x” holds no value to read.`                                     | `x` returns nothing: a sleep, a branch, a step with no `return`      |
| `Nothing before this node is called “x”…`                         | <code v-pre>{{inputs.x}}</code> names a value no earlier node gives  |
| `“x” isn’t set on every path to this node…`                       | <code v-pre>{{inputs.x}}</code> after a join, set on some paths only |
| <code v-pre>Name the input to read, as in {{inputs.name}}.</code> | `inputs` with no name after it                                       |

- In a node's settings, the message shows under the field as you type. Forms
  with their own layout (a branch, a loop, a break, an HTTP request, a step's
  code) list them under the form instead. Expression editors underline the
  expression.
- On the canvas, a card at the bottom right lists them, and Save waits until they
  are fixed (as it always has for a step that isn't there).
- In Code, the button that adds the step waits until they are fixed. In a
  node's details, a value with one stays on screen and is kept as a change
  once it is fixed. Problems lists them.
- A deploy or a test run refuses a workflow with one.

:::tip
A node's ID is 12 random characters, such as `k3m9_x0q7a2z`. It never changes, and the node's panel shows it as `ID <id>`. You can refer to a node by its ID or by its variable name. A node's variable name changes when you rename the node, so a reference by name needs updating then.
:::

## Accessing the trigger payload

The trigger payload is `event.payload`. In a step's code it is a parameter of the module. In a settings field, write <code v-pre>{{event.payload.orderId}}</code>:

```typescript
// steps/parse_trigger.ts
export default async function parse_trigger({ env, event, inputs, ctx }) {
  return { orderId: event.payload?.orderId, userId: event.payload?.userId }
}
```

Environment variables work the same way: <code v-pre>{{env.NAME}}</code> in a settings field, and `env.NAME` in a step's code.

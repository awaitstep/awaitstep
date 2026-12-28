# n8n expressions and code

An n8n parameter whose value starts with `=` is an expression: text with
JavaScript inside `{{ }}`. Any other value is a literal and is copied as it is.

An AwaitStep `{{ }}` holds a **path**, not JavaScript: a node id, then
properties, `[0]`, `["key"]` and an optional `?? literal`. The full grammar is
the workflow skill's
[expression reference](https://docs.awaitstep.dev/skills/awaitstep-workflows/references/expressions.md).
So every n8n expression becomes one of two things: a path, or a `step` that
computes the value and a path to its result.

**Write `{{node.field}}` with no space inside the braces.** n8n writes
`{{ $json.field }}`; AwaitStep reads braces followed by a space as plain text
and sends them as they are.

## Expressions in a field

| n8n                                                                                                   | AwaitStep                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{ $json.price }}`                                                                                   | `{{<id of the node that produced the item>.price}}`. `$json` is the item this node received: follow `connections` back past the nodes that only pass items on (If, Switch, Filter, Merge, Wait, Loop Over Items) to the node that made it. In a loop's body it is the loop's item, read by its `itemVar` |
| `{{ $('Get price').item.json.price }}`, `$('Get price').first().json.price`, `$node["Get price"]…`    | `{{get_price.price}}`: the id you gave that node                                                                                                                                                                                                                                                         |
| `{{ $json.body.email }}` after a `webhook`                                                            | `{{event.payload.email}}`. Declare `email` in `trigger.inputs`                                                                                                                                                                                                                                           |
| `{{ $json.query.page }}` after a `webhook`                                                            | `{{event.payload.page}}` when the trigger's method is `GET` or `DELETE`: those read the query string as the payload                                                                                                                                                                                      |
| `{{ $json.headers… }}` after a `webhook`                                                              | Not in the payload. Read the header in `handlers/fetch.ts` (`awaitstep-ide`)                                                                                                                                                                                                                             |
| `{{ $env.NAME }}`, `{{ $vars.name }}`                                                                 | `{{env.NAME}}`, with `NAME` declared as a variable                                                                                                                                                                                                                                                       |
| A call or an operator: `.toFixed(2)`, `.toUpperCase()`, `a + b`, `a ? b : c`, `.map()`, `$jmespath()` | A `step` that returns the finished value, then `{{that_step.field}}`                                                                                                                                                                                                                                     |
| `{{ $json.body.message }}` after a `wait` for a webhook                                               | `{{<wait>.payload.message}}`                                                                                                                                                                                                                                                                             |
| `$execution.id`                                                                                       | `event.instanceId` in a step                                                                                                                                                                                                                                                                             |
| `$execution.resumeUrl`                                                                                | No equivalent: the caller sends an event with the run's id. See `waits-and-shared-data.md`                                                                                                                                                                                                               |
| `$now`, `$today`, `$workflow.name`, `$itemIndex`, `$runIndex`                                         | A `step`. A step in a loop's body reads the round or index as `inputs.index`                                                                                                                                                                                                                             |

One step can prepare several values for the node after it: return an object and
read each field. The same holds for trigger data: a first step that returns the
fields of `event.payload` the graph reads, typed, is more reliable than
`{{event.payload.…}}` in every field.

A field of type `number`, `select` or `secret` takes no expression. When the
n8n value there was one, tell the user.

## Conditions

A `branch` entry's `condition` and a loop's `collection` are JavaScript over
**variable names**, written without braces: `get_price.change24h >= 5`.

| n8n `operator.operation`                             | JavaScript                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------ |
| `equals`, `notEquals`                                | `===`, `!==`                                                             |
| `gt`, `gte`, `lt`, `lte`                             | `>`, `>=`, `<`, `<=`                                                     |
| `contains`, `notContains`                            | `.includes(x)`, `!….includes(x)`                                         |
| `startsWith`, `endsWith` (and `notStartsWith`, …)    | `.startsWith(x)`, `.endsWith(x)`                                         |
| `regex`, `notRegex`                                  | `/…/.test(x)`, `!/…/.test(x)`                                            |
| `exists`, `notExists`                                | `x != null`, `x == null`                                                 |
| `empty`, `notEmpty`                                  | `x == null \|\| x.length === 0` (an object: no keys), and its opposite   |
| `true`, `false`                                      | `x === true`, `x === false`                                              |
| `after`, `before`, `afterOrEquals`, `beforeOrEquals` | Compare two ISO strings in a step: a condition may not call `new Date()` |
| `lengthEquals`, `lengthGt`, `lengthLt`, …            | `x.length === n`, `x.length > n`, …                                      |

- `combinator` `and` joins with `&&`, `or` with `||`.
- Case is ignored when `conditions.options.caseSensitive` is `false` (the
  node's own `options.ignoreCase` sets it): lower-case both sides.
- With `conditions.options.typeValidation: "loose"` (the node's
  `looseTypeValidation`, or `options.looseTypeValidation` before typeVersion
  2.1) n8n converts the types; convert them yourself (`Number(x)`, `String(x)`).
- A condition runs again on every replay, so `Date.now()`, `new Date()`,
  `Math.random()` and `crypto.randomUUID()` are refused in one. Compute them in a step.

## Code nodes

A `code` node's `jsCode` becomes a step module:
`export default async function <var>({ env, event, inputs, ctx })`, named
exactly as the step's variable. The contract is the workflow skill's
[step code reference](https://docs.awaitstep.dev/skills/awaitstep-workflows/references/step-code.md).

| n8n                                                | Step                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------- |
| `$input.all()`, `items`                            | `inputs.<var>`: the value of the node before, a list when that node returns one |
| `$input.first().json`, `$input.item.json`, `$json` | `inputs.<var>`                                                                  |
| `$('Get price').all()`, `.first().json`            | `inputs.get_price`                                                              |
| `return [{ json: { … } }]`, `return items.map(…)`  | Return the plain object or list: no `json` wrapper, JSON types only             |
| `$env.NAME`                                        | `env.NAME`                                                                      |
| `this.helpers.httpRequest(…)`                      | `fetch`                                                                         |
| `$getWorkflowStaticData('global')`                 | No equivalent: a KV or D1 binding (`awaitstep-bindings`)                        |
| `require('x')`                                     | An import, with the package in `package.json` (`awaitstep-ide`)                 |
| `DateTime`, `$now` (Luxon)                         | `Date` and `Intl`, or add `luxon` to `package.json`                             |

Type the step's `inputs` with the shape each upstream node returns, as in
`examples/price-alert.json`. An n8n item list of one entry is one value in
AwaitStep: read `inputs.<var>.field`, not `inputs.<var>[0].json.field`.

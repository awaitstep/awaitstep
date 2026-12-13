# The custom node definition

`node.json` is a `NodeDefinition`. Its top level is strict: a misspelt
definition key is refused. Keys inside a tab or a field that this version does
not know are ignored, so a newer node still loads. `author`, `license` and
`providers` have defaults, so a small node can omit them.

## The object

```json
{
  "id": "weather",
  "name": "Weather",
  "version": "1.0.0",
  "description": "Read current weather for a city",
  "category": "Data",
  "tags": ["weather"],
  "docsUrl": "https://api.example.com/docs",
  "author": "awaitstep",
  "license": "Apache-2.0",
  "configSchema": {},
  "outputSchema": {},
  "providers": ["cloudflare"],
  "dependencies": { "zod": "^4.0.0" },
  "runtime": { "defaultRetries": 2, "defaultTimeout": "30 seconds" }
}
```

| Field                                            | Required | Rules                                                                        |
| ------------------------------------------------ | -------- | ---------------------------------------------------------------------------- |
| `id`                                             | yes      | `^[a-z][a-z0-9_-]*$`; keep it the slug (the deploy forces `custom:<itemId>`) |
| `name`                                           | yes      | Palette label                                                                |
| `version`                                        | yes      | Must equal the version folder (`1.0.0`)                                      |
| `description`                                    | yes      | At most 120 characters                                                       |
| `category`                                       | yes      | One of the palette categories                                                |
| `tags`                                           | no       | Search tags                                                                  |
| `icon`                                           | no       | Ignored for Library nodes; the item's `icon.svg` is served                   |
| `docsUrl`                                        | no       | Must be a URL                                                                |
| `author`                                         | no       | Defaults to `custom`                                                         |
| `license`                                        | no       | Defaults to `UNLICENSED`                                                     |
| `configSchema`                                   | yes      | Config tabs, below                                                           |
| `outputSchema`                                   | yes      | Output fields, below                                                         |
| `providers`                                      | no       | Defaults to `["cloudflare"]`; name only platforms with a template            |
| `dependencies`                                   | no       | npm package name → version range; the template may import these              |
| `runtime`                                        | no       | `defaultRetries`, `defaultTimeout`, `idempotent`, `streaming`                |
| `deprecated`, `deprecationMessage`, `replacedBy` | no       | Marks an older node                                                          |

Categories: `Payments`, `Email`, `Messaging`, `Database`, `Storage`, `AI`,
`Authentication`, `HTTP`, `Scheduling`, `Notifications`, `Data`, `Utilities`,
`Control Flow`, `Internal`, `CRM`, `Analytics`, `Developer Tools`,
`Project Management`, `E-commerce`, `Customer Support`, `Forms`.

## Config tabs

`configSchema` maps a tab id to a tab: a `label` and its `fields`. Tabs appear
in the order written. Name each tab after the node's own subject (`Message`,
`Account`), not a generic set, and keep keys and tokens in a tab of their own.
Two to four tabs is the shape; a node with one tab shows no tab bar.

```json
{
  "configSchema": {
    "weather": {
      "label": "Weather",
      "fields": {
        "action": {
          "type": "select",
          "label": "Action",
          "required": true,
          "options": ["Current weather", "Forecast"],
          "default": "Current weather"
        },
        "city": {
          "type": "string",
          "label": "City",
          "required": true,
          "description": "City name",
          "placeholder": "Amsterdam",
          "validation": { "minLength": 1, "maxLength": 80 }
        },
        "days": {
          "type": "number",
          "label": "Days",
          "default": 3,
          "showWhen": { "field": "action", "in": ["Forecast"] }
        }
      }
    },
    "account": {
      "label": "Account",
      "fields": {
        "apiKey": {
          "type": "secret",
          "label": "API key",
          "required": true,
          "envVarName": "WEATHER_API_KEY"
        }
      }
    }
  }
}
```

Field names are unique across every tab. The node's saved data stays one flat
object, so a saved workflow, a template or an expression never changes when a
field moves between tabs. Publishing refuses one field name on two tabs, a
`showWhen` naming a field the node does not declare, and a tab named `retries`
or `output` (those two are added for you).

Each field is:

| Type          | UI control        | Notes                                            |
| ------------- | ----------------- | ------------------------------------------------ |
| `string`      | Text input        |                                                  |
| `textarea`    | Multi-line text   | `language`: `sql` or `json`                      |
| `number`      | Numeric input     | `validation.min` / `max`                         |
| `boolean`     | Toggle            |                                                  |
| `select`      | Dropdown          | `options` required, non-empty                    |
| `multiselect` | Multi-select      | `options` required, non-empty                    |
| `secret`      | Masked input      | `envVarName` required; reads `ctx.env.<NAME>`    |
| `code`        | Monaco TypeScript | `language`: `json` when the text is JSON         |
| `json`        | Monaco JSON       | `flatObject: true` when it holds key–value pairs |
| `expression`  | Expression picker | `{{…}}` resolved before the template             |

`validation` is `{ min, max, minLength, maxLength, pattern, format }`, with
`format` one of `email`, `url`, `uuid`, `date`, `date-time`, `duration`.

`showWhen` is `{ "field": "<another field>", "in": [<values>] }`: the field shows
only while that field holds one of those values. Put the action picker in the
first tab and give each field that only some actions use a `showWhen`, instead
of writing "Used by: …" in its description. A hidden field is never required,
and codegen does not pass it to the template; its saved value stays on the node.

`flatObject` on a `json` field says it holds an object of plain key–value pairs,
so the editor can draw rows rather than raw JSON.

`inline`, `export` and `exportAs` are reserved and may not be config fields:
codegen uses them for placement and response export.

## Output fields

```json
{
  "temperature": { "type": "number", "description": "Degrees Celsius" },
  "data": { "type": "object", "description": "Full provider response" },
  "message": { "type": "string", "nullable": true },
  "items": {
    "type": "array",
    "items": { "type": "object", "properties": { "id": { "type": "string" } } }
  }
}
```

Types: `string`, `number`, `boolean`, `object`, `array`, `null`. `items` and
`properties` are recursive; mark a field `nullable: true` when it can be
missing. Downstream expressions and `inputs` see these fields.

List actions return the provider's full response under `data` rather than a bare
array, so a later field addition is not a breaking output change.

## Dependencies

```json
{ "dependencies": { "zod": "^4.0.0" } }
```

- Names and ranges are validated (npm registry ranges only).
- The deploy installs them with the consumer's; a conflict names both sides.
- Import only what is declared.

## Runtime hints

```json
{ "runtime": { "defaultRetries": 2, "defaultTimeout": "30 seconds", "idempotent": true } }
```

A placed node with no explicit retry/timeout config uses these. Keep
`defaultRetries` at 2 unless the integration needs otherwise. `defaultTimeout`
is per attempt and at most `30 minutes`; a longer or unreadable one is refused.

## Validation

`POST /library/items/:id/check` parses the manifest, checks the version folder,
the paths, the file sizes and the imports. Publishing applies the same rules.
An unknown key is an error, not a warning.

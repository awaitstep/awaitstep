---
title: Secrets & Environment Variables
---

# Secrets & Environment Variables

A deployed worker reads its variables from `env`. Only the workflow's own variables are injected into its worker. A variable set at a higher level reaches a workflow when the workflow links to it.

## Levels

Variables exist at three levels, plus the workflow's own:

| Level        | Where you manage it                             |
| ------------ | ----------------------------------------------- |
| Organization | **Resources**, **Variables** tab                |
| Project      | The project's **Variables** page                |
| Workspace    | The workspace's **Settings**, **Variables** tab |
| Workflow     | **⋮ → Environment variables…** in the editor    |

A name is capital letters, digits and underscores, starting with a letter, and matching `^[A-Z][A-Z0-9_]*$`. Names starting with `AWAITSTEP_REPORT_` are used by AwaitStep and refused. A name can be up to 255 characters, and a value 1 to 10,000.

### Creating a variable at a higher level

1. Open the page for the level you want, from the table above.
2. Add a variable and enter its name and value.
3. Turn on the **Secret** switch if the value should be masked and never returned by the API.

### Secrets vs plain variables

|                   | Plain variable                           | Secret                      |
| ----------------- | ---------------------------------------- | --------------------------- |
| Visible in UI     | Yes                                      | Masked                      |
| Returned by API   | Yes                                      | Never                       |
| Encrypted at rest | No                                       | Yes                         |
| Use case          | Non-sensitive config (region, base URLs) | API keys, tokens, passwords |

:::warning
Once a value is saved as a secret, it cannot be read back. It can only be overwritten or deleted. Store it somewhere safe before saving.
:::

## Workflow variables

A workflow variable either holds its own value or links to a higher-level variable. A workflow variable does not override a higher-level one with the same name.

### Adding a workflow variable

1. In the editor, open the **⋮** menu and choose **Environment variables…**.
2. Choose **Add variable**, or **Import from .env** to add several from a `.env` file.
3. Enter the name and value.

A name starting with `SECRET_` is encrypted. A plain variable cannot use that prefix.

### Linking to a higher-level variable

Use the link button on a row, **Link to a global variable of this name**, to point it at the variable with the same name. Its value is then <code v-pre>{{global.env.NAME}}</code>, which is resolved when the workflow is deployed. The workspace's variable is used first, then the project's, then the organization's.

A deploy fails if a variable it needs has no value: "Missing or unresolved environment variables: NAME".

## Using secrets in nodes

A node that needs an API key has a `secret` field. The field is a fixed variable name declared by the node, such as `RESEND_API_KEY` for the Resend node. The panel shows it read-only, as coming from the environment. You create a variable with that exact name on the workflow, or link one.

A node's template reads it as `ctx.env.NAME`, which is rewritten to `env.NAME` in the generated code.

## Using variables in steps and settings

A step's code receives `env` as a parameter of its module:

```typescript
// steps/charge_card.ts
export default async function Charge_card({ env, event, inputs, ctx }) {
  const res = await fetch('https://api.stripe.com/v1/charges', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` },
  })
  return await res.json()
}
```

A settings field can read a variable with <code v-pre>{{env.NAME}}</code>. See [Expressions](./expressions.md).

## Encryption

Secret values are encrypted with AES-256-GCM before they are stored in AwaitStep's database. The key is `TOKEN_ENCRYPTION_KEY` in your instance configuration, given as 64 hex characters. When a workflow is deployed, its secrets are passed to the worker as secrets, and they never appear in the generated source code.

:::danger
Never hard-code secret values in a step's code. Use a variable. Code in your step files is stored with the workflow and its versions.
:::

## Moving workflows between projects

The move happens first. If the workflow has variables that link to a project or organization variable (<code v-pre>{{global.env.NAME}}</code>) that the target project and its organization do not have, the response carries a warning that lists them. Variables that hold their own value are not checked.

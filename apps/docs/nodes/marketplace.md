# Marketplace

The AwaitStep marketplace is a public registry of custom nodes. Browse integrations, install them for your organization, and contribute your own nodes back.

## Browsing nodes

Open the marketplace with **Browse Marketplace** at the bottom of the canvas's node palette. It also opens from the Code view (**Add node → Custom node → Browse marketplace**), and the same list is the **Resources → Nodes** page.

The dialog is titled **Marketplace**: "Nodes installed here are available in every project."

![The Marketplace over the canvas: the installed nodes, then the ones you can install](/images/marketplace.png)

Use the search box ("Search nodes"), the **Show** filter (All, Installed, Available) and the **Category** filter to narrow the list. Each node card shows:

- The name and description
- The category, the version and the author, as `category · v1.1.0 · by awaitstep`
- For an installed node, how many workflows use it ("Used in 3 workflows", or "Not used yet")
- An **Update available** badge when a newer version exists

## Installing a node

1. Open the marketplace and find the node you want.
2. Click **Install**.
3. The node is fetched from the registry, validated and added to your organization.

There is no version to choose: **Install** adds the latest version. The install is per organization: once installed, the node is in the palette of every project in the organization, and a workflow in any of them can use it. Installing a node that is already installed answers `409`.

:::tip
An installed node stays on the version it was installed at, for every workflow in the organization, until someone clicks **Update** on its card. See [Versioning](./versioning.md).
:::

## Uninstalling a node

1. Go to **Resources → Nodes**.
2. Find the installed node and click **Uninstall**.

A node that is in use can still be uninstalled. The dialog says how many workflows use it: "Deployed versions keep running, but the next deploy fails until you reinstall the node or remove it from those workflows." Click **Uninstall anyway** to confirm.

## Using a custom registry

By default AwaitStep fetches nodes from the official registry at `https://raw.githubusercontent.com/awaitstep/awaitstep/main/registry`. There are two ways to use a private registry:

- Set the `REGISTRY_URL` environment variable in the deployment's environment.
- Set **Registry URL** in the instance settings. See [Instance settings](../installation/instance-settings.md).

```
REGISTRY_URL=https://registry.your-company.com
```

A custom registry serves the same static layout:

| Path                                      | Description                                        |
| ----------------------------------------- | -------------------------------------------------- |
| `GET /index.json`                         | Node summaries, latest version, versions/checksums |
| `GET /nodes/:id/:version/node.json`       | The merged `NodeDefinition` for one version        |
| `GET /nodes/:id/:version/template.ts`     | The default template                               |
| `GET /nodes/:id/:version/templates/:p.ts` | An optional provider-specific template             |

The client verifies a version's checksum from `index.json` against the definition and templates it fetched. Each version carries two:

- `stableChecksum`: SHA-256 over the definition with its keys sorted, plus the templates. Current releases check this one.
- `checksum`: SHA-256 over `node.json` exactly as written, plus the templates. Releases before `stableChecksum` existed check this one, so the index keeps it.

A custom registry may publish only `checksum`; current releases fall back to it. The definition types come from `@awaitstep/ir`.

:::info
The registry override applies to all node installs and update checks. It does not affect built-in nodes, which are always bundled with AwaitStep.
:::

## Contributing nodes

Anyone can propose a node for the official registry. To contribute:

### 1. Author the node

Follow the [Adding nodes](../contributing/adding-nodes.md) guide. A registry node lives in `registry/nodes/<node_id>/` with a shared `base.json` and one directory per version containing `overrides.json` and `template.ts`.

### 2. Validate

```bash
pnpm --filter @awaitstep/registry validate
pnpm --filter @awaitstep/registry test
```

The validator checks the base/overrides merge, semver order, the `NodeDefinition` schema, action/config/env agreement, template parsing, imports, forbidden APIs, and output shapes. CI runs it on every pull request that touches `registry/`.

### 3. Submit a pull request

Open a pull request against `dev` in [awaitstep/awaitstep](https://github.com/awaitstep/awaitstep). CI runs the registry validator and tests. On merge to `main`, the registry-index workflow regenerates `<version>/node.json` and `registry/index.json` in an auto-merge PR.

### 4. Review and publish

A maintainer reviews the node for correct secret handling, current provider endpoints, thrown errors, and accurate output schemas. Once merged and the index is rebuilt, the version is available in the marketplace.

### Updating a published node

Add a new version directory instead of editing a published one. Put only the changed fields in its `overrides.json` and copy the previous template before applying the change. Old versions remain available. Installed organizations are not updated automatically: someone clicks **Update** on the node's card.

## Nodes in the official registry

The official registry currently includes:

`activecampaign`, `airtable`, `anthropic`, `asana`, `convertkit`, `datadog`, `direct-mail`, `discord`, `elevenlabs`, `firebase-firestore`, `github`, `google-calendar`, `google-gemini`, `google-sheets`, `hubspot`, `intercom`, `jira`, `lemon-squeezy`, `linear`, `mailchimp`, `microsoft-teams`, `monday`, `notion`, `openai`, `paddle`, `pagerduty`, `paypal`, `perplexity`, `replicate`, `resend`, `s3`, `salesforce`, `segment`, `sendgrid`, `sentry`, `shopify`, `slack`, `stripe`, `supabase`, `telegram`, `trello`, `twilio`, `typeform`, `upstash-redis`, `zendesk`.

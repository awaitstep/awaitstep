# Node Versioning

Registry nodes use semantic versioning (semver). A registry node keeps shared fields in `base.json`, and each version is a directory with an `overrides.json` that declares `version` and `description`.

## Semver in the version directory

```
registry/nodes/stripe/
├── base.json
├── 1.0.0/
│   ├── overrides.json   # { "version": "1.0.0", "description": "..." }
│   └── template.ts
└── 1.1.0/
    ├── overrides.json   # only changed fields
    └── template.ts
```

The generated `<version>/node.json` is owned by CI. Edit the overrides, not the generated file.

Follow standard semver conventions when you pick the next version. This table is guidance: the registry validator checks only that versions are valid semver and in order, and the install API accepts only plain `major.minor.patch` versions.

| Change                                                                       | Version bump | Example           |
| ---------------------------------------------------------------------------- | ------------ | ----------------- |
| Backwards-compatible new feature (new optional config field/action)          | Minor        | `1.0.0` → `1.1.0` |
| Adding `nullable: true` to an output field (a value may now be null)         | Minor        | `1.0.0` → `1.1.0` |
| Bug fix, internal change                                                     | Patch        | `1.0.0` → `1.0.1` |
| Breaking change (required field added, output field removed/renamed/retyped) | Major        | `1.0.0` → `2.0.0` |
| Existing list action moved from an array to the object envelope              | Major        | `1.0.0` → `2.0.0` |

## Which version your workflows use

An organization installs one version of a marketplace node. Every workflow in the organization that uses the node gets that version. The node stays on it until someone clicks **Update** on its card in **Resources → Nodes**.

Each node in a workflow's IR records a `version`, but code generation does not read it. The generator takes the node's definition and template from the version installed for the organization. If an organization updates a node, deploying the same IR again produces different code.

[Library](./library.md) nodes work differently: a deploy always uses the latest published version of a Library node.

## Updating a node

When a newer version of an installed node is out, its card in **Resources → Nodes** shows an **Update available** badge and the line "v1.2.0 is out. Update to move workflows to it when they're next deployed."

1. Open **Resources → Nodes**.
2. Find the node and click **Update**.
3. Deploy the workflows that use it.

:::warning
Updating is an organization-wide action. It moves every workflow that uses the node to the new version the next time each one is deployed. Workflows that are already deployed keep running the code they were deployed with until you deploy them again.
:::

Nothing on the canvas shows that an update is available, and there is no per-workflow update.

## After an update

If the new version adds a required field, the node shows it as a warning on the canvas ("City is required", for example). The workflow still saves, but Deploy refuses it until the field is filled. **Check workflow** and Deploy also report an expression that points at an output the new version no longer has. Fix those before you deploy. There is no separate check for breaking (major) versions.

## Deprecating a node

Node authors can set `deprecated`, `deprecationMessage` and `replacedBy` in `base.json` or in a version's overrides:

```json
{
  "id": "my_old_node",
  "deprecated": true,
  "deprecationMessage": "Use my_new_node instead. It supports OAuth 2.0.",
  "replacedBy": "my_new_node"
}
```

`version` lives in the version's `overrides.json`. `deprecated` may live in `base.json` or in a version override. The fields are recorded in the definition; the dashboard does not act on them yet.

## Local node versioning

Local nodes (in your repo under `nodes/`) are not installed. They are bundled when the app builds, and always use their current definition. Changing a local node changes it for every workflow that uses it, on the next deploy of each.

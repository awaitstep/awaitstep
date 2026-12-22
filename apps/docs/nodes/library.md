---
title: Library
---

# Library

The Library holds code your workflows share: modules, which other code imports, and custom nodes, which you place on the canvas. This page covers where to find it, how to publish a version, who owns an item, and what a deploy checks.

## What it holds

| Kind            | What it is                                                                | How a workflow uses it                                        |
| --------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Module**      | Reusable TypeScript. It starts as `index.ts` and a `package.json`.        | `import { ... } from '#modules/<slug>'` in any workflow file. |
| **Custom node** | A node you write. It starts as `1.0.0/node.json` and `1.0.0/template.ts`. | It appears in the palette's **Custom nodes** group.           |

Each item has a name and a slug. The slug is lowercase letters, digits and inner hyphens, up to 64 characters, and AwaitStep makes one from the name if you give none. A module is imported by its slug.

A place holds up to 200 items, and an item can import up to 100 modules. AwaitStep keeps the last 3 published versions of each item.

A custom node has the same shape as a node in the registry. See [Custom Nodes](./custom-nodes.md) for its definition and template rules. A node may also have an `icon.svg` at the root of the item.

## Open the Library

The Library is the **Scripts & nodes** page. Open it from the sidebar of a project or of a workspace:

- The project's page lists what the project owns, and below it **From the marketplace**: the nodes installed for the organization, read-only.
- A workspace's page lists what the workspace owns, and below it **From** the project's name: the project's items, read-only.

Each row shows the name, its kind (**Module** or **Node**), the version, how many consumers use it, and when it changed. An item that has never been published shows **draft**. Use the **All**, **Modules** and **Nodes** filter to narrow the list.

A row's menu has **Open in IDE**, **Version history**, **Rename**, **Duplicate**, **Delete** and, for a module, **Copy import path**. In a workspace it also has **Copy to project** and **Move to project**.

## Create an item

1. Click **Open IDE** on the Scripts & nodes page. If the place is empty, click **New module** or **New node** instead.
2. Under **Files**, click **New module** or **New node**.
3. Type a name and press Enter. The item opens with its starter files.

Edit the files, then click **Save all**, which appears while something is unsaved. **Show details** in the status bar opens a side pane: what the item is (**About**), its **Versions**, the **Packages** and modules it uses, who it is **Used by** and, for a node, how it looks **On the canvas**. Problems in your files show in the **Problems** panel.

Saving changes the item's working copy. Nothing that uses the item sees it until you publish.

## Publish a version

**Publish** makes an immutable version from the working copy. The button names the version it would make, such as **Publish v1.0.0**. It is off until the item is ready, and its tooltip says why:

| Tooltip               | What to do                                |
| --------------------- | ----------------------------------------- |
| **Save first**        | Save your unsaved files.                  |
| **N problems to fix** | Open the **Problems** panel and fix them. |

The dialog **Publish** names who uses the item: "Each picks up v1.0.1 on its next deploy." Confirm with **Publish v1.0.1**.

### Module versions

A module publishes the `version` in its `package.json`, written as `major.minor.patch`. If that is the version already published, AwaitStep publishes the next patch instead and writes it back to `package.json`. A lower version is refused: "Version 1.0.0 is lower than the latest published version 1.0.1".

### Node versions

A node publishes its one unpublished version folder, such as `1.0.1/`. The folder must be above the latest published version, and the `version` in its `node.json` must match the folder name. A published folder is read-only.

To change a published node, open the item's menu under **Files** and choose **New version**. It starts a new folder from the latest version. Only one unpublished folder can exist at a time. With none, **Publish** is off and its tooltip says "Nothing to publish. Start a new version first".

### What blocks a publish

A publish is refused with "Fix these problems before publishing" when:

- a module has no `package.json` or no `index.ts`, or a node folder has no `node.json` or `template.ts`
- a file breaks the file name or size limits that a workflow's project files have
- the code imports a module that does not exist here or in the project's library, or one that has no published version yet
- a module's `package.json` has no valid `version`

### Restore a version

In the side pane's **Versions** list, **Restore** copies an older version's code into the working copy as the next version after the latest. A module's whole working copy is replaced, and a node gets a new unpublished folder. Unpublished changes are lost, so the dialog asks first. Restoring does not publish. Publish it when it is ready.

**Version history** on a row or in the **Versions** list opens all kept versions.

## Who owns an item

An item belongs to a workspace or to the project.

| Owner       | Who can use it                               | Who can change it                     |
| ----------- | -------------------------------------------- | ------------------------------------- |
| A workspace | Workflows in that workspace only.            | Editors and admins of that workspace. |
| The project | Workflows in every workspace of the project. | Members and admins of the project.    |

A workspace never sees another workspace's items. When a workspace and the project both have a module with the same slug, a workflow in that workspace gets the workspace's. A project item can import only the project's modules.

Someone who can open a workspace but is not a member of the project can use the project's items and cannot add to them. A Viewer can read and cannot change anything: the page says "Changing library items needs an Editor". Org owners and admins can change everything. See [Teams and access](../concepts/teams.md) for roles.

### Copy or move to the project

In a workspace, a row's menu offers two ways to share an item with the whole project. They need an Editor of the workspace who is also a member of the project.

- **Copy to project** makes a new item in the project's library. It starts at 1.0.0 and is not published. Give it a name and click **Copy**.
- **Move to project** hands the same item to the project. Its versions, history and users stay, so workflows that use it keep working. There is no move back.

A move is refused when the project already has an item of that kind and slug, when the project's library is full, or when the item imports a module that only the workspace has. The message names the modules to move first.

### Duplicate, rename and delete

- **Duplicate** makes a copy beside the item. It starts at 1.0.0 and is not published.
- **Rename** changes the name and the slug. A module's slug cannot change while anything uses it, because `#modules/<slug>` imports would break. A node's slug can change freely, since workflows place a node by its id.
- **Delete** removes the item, its code and every published version. It is refused while anything uses it: "Can't delete: used by ...". Remove the item from those workflows first.

## Use an item in a workflow

### Modules

Import a module by its slug in a step, a handler or any file:

```typescript
import { scoreLead } from '#modules/lead-scoring'
```

The module shows under **Scripts & nodes** in Code once a step imports it, and its files are read-only there. See [Code view](../building-workflows/code-view.md#imports).

### Custom nodes

A published custom node appears first in the node palette, in the **Custom nodes** group, and in **Add step → Custom node** in Code. Pick it, fill its fields and place it like any node.

A workflow always uses the **latest published version** of a Library item. There are no pins and no per-workflow update. This differs from a marketplace node, which stays on the version your organization installed. See [Versioning](./versioning.md).

A custom node has a Cloudflare template only.

## Deploy checks

A deploy bundles the latest published version of everything the workflow reaches, and refuses to start when the Library is not in order. Each message names the item. The checks are:

- **Published.** "Module "dates" has no published version yet; publish it to use it", or "Custom node "Post to Slack" has no published version yet; publish it to use it".
- **Resolves.** "Cannot resolve "#modules/dates": no module of that name in this workspace or the project", and "Unknown custom node ...: it is not in this workspace or the project".
- **No conflicts.** If two modules with one slug would both ship, the message says which is meant where, for example `"#modules/dates" means the project’s module for this workflow, but this workspace’s module for Report; rename one of them`.
- **Reserved folder.** A workflow's own files cannot live under `modules/` when it bundles a module.
- **Dependencies.** Two items that want one npm package at different versions give "Dependency conflict: ...".
- **Limits.** A workflow can reach up to 100 Library items.

The other deploy checks are on [Deploy](../deploying/deploy.md#checks-before-a-deploy).

## Updates after a deploy

A deployed workflow keeps running the Library versions it was deployed with. When an item has a newer published version, the workflow's Overview says so: "Dates 1.0.1 is published. Production runs 1.0.0." People who can deploy get a **Redeploy** link. See [Versions](../deploying/versions.md).

## Agents and the API

Everything here is also available through the API for keys that hold the Scripts & nodes permissions. See [Library in the REST API](../api/rest.md#library) and [Agent skills](../agents/index.md).

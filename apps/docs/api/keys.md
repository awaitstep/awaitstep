---
title: Access keys
---

# Access keys

An access key lets a script, a CI job or an agent call the AwaitStep API without a person signed in. This page covers the key levels, how to create one, what its permissions mean and how to retire it.

## Levels

A key is made at one level. The level decides which permissions the key can hold and what it can reach.

| Level        | Reaches                                                                  | Made in                                                                               |
| ------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Organization | The organization's own settings. Never a workflow.                       | **Access keys** in the organization sidebar                                           |
| Project      | One project, or a set of projects you pick. Every workspace in each.     | **Access keys** on the project, or **Access keys** at the organization                |
| Workspace    | One workspace, or a set of workspaces you pick, all in the same project. | **Settings**, **Access keys** tab of the workspace, or **Access keys** on the project |

A project key covers workspaces created later. A workspace key does not reach the project's other workspaces.

An organization key never reads, changes, deploys or runs a workflow, even with every permission ticked. A project or workspace key never manages organization resources.

A key acts with the standing of the person who created it. A key made by a [Viewer](../concepts/teams.md#workspace-roles) cannot edit workflows. It stops working with `401` when its creator can no longer open the key's project or workspace. When its creator leaves or is removed from the organization, the key is revoked for good, even if they come back later.

## Create a key

Creating a key needs the right to manage keys where it is made. Organization keys are for owners and admins. Project and workspace keys are for the admins of that project or workspace.

1. Open the page for the level you want (see the table above).
2. Click **New access key** (**New workspace key** on a workspace's Keys tab).
3. In **Create an access key**, enter a **Name** and choose **Expires**.
4. Under **Where it works**, choose what the key reaches. At the organization: **Organization**, or **Specific projects** and pick the projects. At a project: the project itself (every workspace), or **Specific workspaces** and pick them. At a workspace, the key is for that workspace.
5. Set the permissions. Click **Create key**.
6. Copy the key, then click **Done**.

Creating and regenerating keys from the dashboard is limited to 5 a minute per person.

### Permissions

Permissions are a grid of resources and actions. Each cell is written `resource:action`, such as `workflows:run`. A key with no cell ticked cannot be created.

The actions are **Read**, **Write**, **Delete**, **Deploy** and **Run**. Only some resources offer all five.

| Resource              | Actions                          | Organization | Project | Workspace |
| --------------------- | -------------------------------- | :----------: | :-----: | :-------: |
| Projects              | read, write, delete              |     yes      |         |           |
| Members               | read                             |     yes      |   yes   |           |
| Connections           | read, write, delete              |     yes      |         |           |
| Resources             | read, write, delete              |     yes      |         |           |
| Audit log             | read                             |     yes      |         |           |
| Workspaces            | read, write, delete              |              |   yes   |           |
| Workflows & functions | read, write, delete, deploy, run |              |   yes   |    yes    |
| Runs                  | read                             |              |   yes   |    yes    |
| Variables             | read, write, delete              |              |   yes   |    yes    |
| Library               | read, write, delete              |              |   yes   |    yes    |

Each endpoint in the [REST API](./rest) names the cell it needs. A key without it gets `403` `Access key lacks permission: resource:action`. Starting a run needs `workflows:run`, and reading its status needs `runs:read`.

A workflow can use [Library](../nodes/library.md) items from its own workspace and from the project, never from another workspace. A key that can write and run workflows can therefore read that code without a Library permission. A step it writes can return what a module holds when it runs.

A key that can only read workflows can still check one. The check can name the items the workflow uses, with their versions, imports, packages and bindings. It doesn't send their files, but a finding can quote text from the code that reads like an import. Listing, opening or changing an item always needs a Library permission.

Three presets fill the grid. **Custom** is what you get when you change a cell by hand.

| Preset       | Grants                                                               | Offered at            |
| ------------ | -------------------------------------------------------------------- | --------------------- |
| Read only    | Read on every resource                                               | Every level           |
| Deploy & run | Read on every resource, plus deploy and run on workflows & functions | Project and workspace |
| Full access  | Every cell the level offers                                          | Every level           |

A new organization key starts on **Read only**. A project or workspace key starts on **Deploy & run**. Give a key only what it needs.

### Expiry

**Expires** offers **In 1 hour**, **In 12 hours**, **In 1 day**, **In 7 days**, **In 30 days** (the default), **Custom…** and **Never**. **Custom…** opens a calendar; the date must be in the future.

An expired key answers `401` `Access key expired`.

AwaitStep warns the key's creator in the [Inbox](../monitoring/alerts.md) 7 days and 1 day before it expires. The notice appears in the Inbox only, not by email.

### The key is shown once

AwaitStep shows the full key once, when you create it. It starts with `ask_`. Copy it and store it somewhere safe. Closing the dialog before you copy asks you to confirm.

Afterwards the keys list shows only the start of the key, and the last four characters to the people who manage keys there. A lost key cannot be recovered. [Regenerate it](#regenerate-a-key) to get a new one with the same access.

### The second step

If your account has an [authenticator app or a passkey](../concepts/teams.md#passkeys-and-authenticator-apps), creating, editing, regenerating and revoking a key asks you to **Confirm it's you** first. You are not asked again for 10 minutes after you confirm. Someone with neither, signed in normally, is not asked.

## Use a key

Send the key as a bearer token.

```bash
curl http://localhost:8080/api/workflows \
  -H "Authorization: Bearer ask_your_api_key"
```

Use your instance's `<your address>/api` in place of `http://localhost:8080/api`. To start a run, see [Run endpoint](./run).

A key works from any origin, so a page that holds one shows it to everyone who loads the page. Give such a key only what the page needs.

### Keys that reach several places

A project key made for one project, or a workspace key made for one workspace, needs no extra parameter. A key that reaches several must say which one a request is for. Without it the request is `400`. A place outside the key's set is `404`.

| The key reaches     | Add to the request                                |
| ------------------- | ------------------------------------------------- |
| Several projects    | `?projectId=<project id>`                         |
| Several workspaces  | `?workspaceId=<workspace id>`                     |
| An organization key | `?org=<organization slug>` on organization routes |

The run endpoint names the workflow by its id, so it needs none of these. See [Addressing](./rest#addressing) for every form.

## Edit a key

Click **Edit** on a key's row to change when it expires and what it may do. The key itself stays the same, so the apps that use it keep working. You can't change the places it works in. Make a new key for that.

Only the person a key belongs to can add permissions to it. Anyone else who manages keys there can take permissions away and change the expiry, or [regenerate the key](#regenerate-a-key) to make it theirs. If you take away a permission, calls that need it are refused.

An expired key can't be edited. Regenerate it instead.

## Regenerate a key

Regenerating gives you a new key with the same name, places and permissions. Use it when a key is lost, leaked or expired.

1. Open the menu on the key's row and click **Regenerate key**. An expired key has **Regenerate** on the row itself.
2. Change **Expires** if you want to. A working key keeps its date. An expired key gets 30 days.
3. Click **Regenerate key**, copy the new key and update the apps that use it.

The old key stops working right away, and so do any keys it made (older versions of AwaitStep allowed that). The new key is yours, even if someone else made the old one. It works only while you have access to its places.

You can edit or regenerate a key only where it was made, not in the other places it reaches.

## Revoke a key

Revoke a key where it was made: open the menu on its row, click **Revoke key** and confirm. It stops working right away, and this cannot be undone. The dialog shows when the key was last used.

A key that reaches several projects or workspaces can be revoked in two ways:

- **Where it was made:** revoking there ends the whole key, for every place it reaches.
- **From one project or workspace it reaches** (**Revoke access**): that place drops its own part. The key keeps working for the others. When the last part is dropped, the key is revoked.

Revoking asks for the [second step](#the-second-step) too.

## What a key cannot reach

A key can call the endpoints listed in the [REST API](./rest). Everything else belongs to the dashboard and answers `403` `This endpoint is not available to access keys`. That includes:

- creating, listing, editing, regenerating and revoking keys, so a key cannot make another key
- instance settings
- sign-in, the account, the Inbox, members and invites
- the data behind each dashboard page

A few routes take an access key only, and a signed-in session gets `401` there. `POST /run/:workflowId` is one.

## Key errors

| Status and message                                                      | Meaning                                                                                                 |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `401` `Invalid access key`                                              | The key is wrong or was revoked. Leaving or being removed from the organization revokes a person's keys |
| `401` `Access key expired`                                              | Its expiry has passed                                                                                   |
| `403` `Access key lacks permission: resource:action`                    | The grid has no such cell                                                                               |
| `403` `An organization-level access key can’t access project resources` | An organization key called a workflow or workspace route                                                |
| `403` `A project-scoped access key can’t manage organization resources` | A project or workspace key called an organization route                                                 |
| `403` `This endpoint is not available to access keys`                   | A dashboard-only route                                                                                  |

More cases are in [Token errors](../troubleshooting/token-errors.md#awaitstep-access-key-errors).

---
title: Teams and access
---

# Organizations, projects and workspaces

AwaitStep groups work in three levels, and people get a role at each. This page covers how the levels nest, what each role may do, how to bring people in, and how to see who did what.

## How they nest

```
Organization
└── Project
    └── Workspace
        └── Workflows, functions and runs
```

- An **organization** is the top level. It holds the people, the Cloudflare connections, the installed marketplace nodes, the organization's access keys and the [audit log](#the-audit-log).
- A **project** belongs to one organization. It holds workspaces, its own members, variables, connections, access keys and [Library](../nodes/library.md).
- A **workspace** belongs to one project. Workflows, functions and their runs live here. A workspace has its own members, variables, keys and Library.

A new project starts with one workspace called **Default**. The person who creates a project becomes its admin.

Variables and access keys can be set at more than one level. See [Access keys](../api/keys.md) for how keys reach the levels. The Library lives at the project and the workspace.

## Roles

Each level has its own roles. A person's role in a workspace is the higher of the one the project gives them and any role given to them in the workspace itself.

### Organization roles

| Role       | What it may do                                                                                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Owner**  | Everything an admin may do. Also makes or changes owners, and deletes the organization once it has no projects left.                                                                                                                             |
| **Admin**  | Manages members and invites, the audit log, Cloudflare connections, installed marketplace nodes, [notification channels](../monitoring/notification-channels.md) and the organization's access keys. Is an admin of every project and workspace. |
| **Member** | Sees only the projects and workspaces they were given. Can create a project, and becomes its admin.                                                                                                                                              |

An organization always keeps one owner. Only an owner can make someone an owner, change an owner's role or remove one.

Once you own 20 organizations, you can't create another. Being a member or admin of others doesn't count.

### Project roles

| Role               | What it may do                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Project admin**  | Changes project settings, creates workspaces, manages members, access keys and variables, turns the deletion lock on or off, and deletes the project. |
| **Project member** | Opens every workspace in the project as an Editor.                                                                                                    |

Organization owners and admins count as admins of every project. Moving a project to another organization is for organization owners and admins only.

### Workspace roles

| Action                                        | Viewer | Editor | Admin |
| --------------------------------------------- | :----: | :----: | :---: |
| Open the workspace, read workflows and runs   |  yes   |  yes   |  yes  |
| Run a workflow                                |  yes   |  yes   |  yes  |
| Edit and save workflows, functions and files  |        |  yes   |  yes  |
| Deploy, redeploy and take down                |        |  yes   |  yes  |
| Share a workflow with the project             |        |  yes   |  yes  |
| Turn the workspace's deletion lock on or off  |        |  yes   |  yes  |
| Change workspace settings, move workflows out |        |        |  yes  |
| Manage members, access keys and variables     |        |        |  yes  |
| Delete the workspace                          |        |        |  yes  |

A Viewer who opens an editing action sees why it is off: "Building, deploying and sharing need an Editor". The Library follows the same roles. An Editor or Admin of a workspace changes its items; see [Library](../nodes/library.md#who-owns-an-item).

A project member is an Editor in every workspace of the project. Someone with no project role opens only the workspaces they were added to. A workspace nobody gave you is not found, never "forbidden".

### Deletion locks

A project and a workspace each have a **Deletion lock**, in their **General** settings. While it is on:

- a workspace cannot be deleted, and the project's lock covers every workspace in it. The workspace page then says "On because ... is locked" and links to **Manage in project**.
- a project cannot be deleted or moved to another organization.

Project admins turn the project's lock on and off. Admins and Editors of a workspace turn its lock on and off. A blocked delete is recorded in the audit log.

A workspace also cannot be deleted while it is the project's last workspace, or while other workspaces call its shared workflows.

## Bring people in

### Invite to the organization

Organization owners and admins invite people from **Settings → Members** with **Invite people**.

1. Enter up to 20 email addresses, separated by commas.
2. Choose the role in the organization: **Member** or **Admin**. To make an owner, invite them first, then an owner changes their role with **Edit access**.
3. For a Member, pick where they can work: a whole project (as **Project member** or **Project admin**) or single workspaces (as **Editor**, **Viewer** or **Workspace admin**).
4. Click **Send N invites**.

Each person gets an email from AwaitStep with a subject such as "Ama Mensah invited you to Northwind on AwaitStep". It shows the organization, the project or workspace and role they are joining, the invited address and the expiry date, and has an **Accept invite** button. They open the link signed in with the address you invited, then click **Accept and open ...** or **Decline**. An invite works for 7 days.

- **Pending invites** on the Members page lists open invites. **Resend** sends the email again with a fresh 7 days, at most once every 10 minutes for each invite. **Cancel invite** stops the link working.
- A person whose invite expired can click **Ask ... for a new invite**, and the sender is told.
- An address that is already a member, or already invited, is refused. So is an address the instance does not let sign up. See [Instance settings](../installation/instance-settings.md).

Self-hosted, invite emails need a mail provider. See [Environment variables](../installation/environment-variables.md).

### Add people from a project or workspace

Project admins use **Add people** on the project's **Members** page. Workspace admins use it on the **Members** tab of **Workspace settings**. You can pick people already in the organization, or invite a new address. A new address becomes an invite to the organization as a Member, limited to that place. Only organization owners and admins see other people's email addresses.

A role given in a workspace must be above the one the person already has through the project. Otherwise it is refused, for example "They already have editor access through the project".

### Change or remove access

Organization owners and admins open **Edit access** on a member's row. It sets their organization role and their role in each project or workspace, with **Save access**. **Remove from** the organization takes away every role they have in it.

Removing a member, or changing someone's access, asks for the [second step](#passkeys-and-authenticator-apps) first.

### Ask for edit access

A Viewer in a workspace sees **Ask for edit access**. The request goes to one of the workspace's admins, in their Inbox and by email, and any admin there can **Approve** or **Decline** it from the Inbox. Approving makes the person an Editor. The Viewer is told either way.

### Leave an organization

Open your account, then **Profile**. **Organizations** lists the organizations you belong to, each with **Leave**. You lose access to its projects right away, and someone has to invite you again to come back. Access keys and agent apps you added there stop for good, even if you come back later (see [access keys](../api/keys.md)). The only owner cannot leave: make someone else an owner first.

## The audit log

The audit log lists who changed what in the organization. Open **Audit log** in the organization sidebar. Only organization owners and admins can see it.

Each row shows who acted (a person or an access key), what they did, the target, the place (**Organization**, **Project** or **Workspace**) and where from. It records:

- deletions of projects, workspaces, workflows and versions, and blocked attempts at them
- invites, joins, leaves, role changes and edit-access answers
- Access keys created or revoked, connections, notification channels and variables changed (never their values)
- deploys, takedowns, rollbacks and marketplace node installs
- deletion locks turned on or off
- sign-ins, session changes, and passkeys or authenticator apps added or removed
- instance setting changes

Narrow the list with the search box ("Search people, actions, targets"), the **Level** filter and **Period**: **Last 24 hours**, **Last 7 days** (the default), **Last 30 days** or **Last 90 days**. **Export CSV** downloads the events that match the filters.

Entries are kept for 90 days. The address is masked: an IPv4 address shows only its first three parts (`81.2.69.x`), and an IPv6 address its first three groups. See [Visitor addresses](../installation/visitor-addresses.md) for how AwaitStep learns the address.

Self-hosted, an instance owner can turn recording off with **Record audit events**. See [Instance settings](../installation/instance-settings.md#features). Organization access keys with the **Audit log** read permission can read it through the [REST API](../api/rest.md#audit-log), acting as their creator.

## Passkeys and authenticator apps

A passkey or an authenticator app is the second step. It confirms sensitive changes. A passkey can also sign you in.

Add them under your account, in **Sessions and sign-in**, in **Passkeys and authenticator app**:

- **Add a passkey** registers one on your device. You can rename or remove it.
- **Turn on** next to **Authenticator app** shows a QR code to scan, asks for a 6-digit code, and shows your recovery codes once.

With either set, these actions ask you to **Confirm it's you** first, and not again for 10 minutes:

- creating or revoking an access key
- inviting people, adding members, changing someone's access or removing them
- changing a workspace member's role
- creating, changing or deleting a Cloudflare connection, or a variable
- deleting a project or a workspace
- signing other sessions out

Someone with neither a passkey nor an authenticator app is not asked. Access keys are never asked: a key is its own credential.

An instance owner can require everyone to add one. See [Instance settings](../installation/instance-settings.md#general). While it is required, a person without one is told to add one before they can do anything else.

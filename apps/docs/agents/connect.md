---
title: Connect an agent app
---

# Connect an agent app

Claude Code, Cursor and other agent apps can connect to AwaitStep over [MCP](https://modelcontextprotocol.io). You sign in once in the browser and choose what the app may reach. No API key is copied anywhere.

## Add the server

The MCP endpoint is your AwaitStep address followed by `/api/mcp`.

```sh
# Claude Code
claude mcp add --transport http awaitstep https://awaitstep.example.com/api/mcp

# Codex (it signs in with its own command)
codex mcp add awaitstep --url https://awaitstep.example.com/api/mcp
codex mcp login awaitstep

# Gemini CLI
gemini mcp add --transport http awaitstep https://awaitstep.example.com/api/mcp

# VS Code
code --add-mcp '{"name":"awaitstep","type":"http","url":"https://awaitstep.example.com/api/mcp"}'
```

In Cursor and other apps, add an HTTP (streamable) MCP server with the same URL. When you have no apps connected, **Your account → Connected apps** shows the line for each app with your own address filled in.

The first time the app connects, it opens your browser:

1. Sign in to AwaitStep, if you aren't already.
2. On the page titled **… wants access to AwaitStep**, pick the organization, then where the app may work: one workspace, a project, or the whole organization.
3. Pick what it may do: **Read only**, **Deploy & run**, **Full access** or **Custom**.
4. Click **Allow**. The browser hands control back to the app.

Approving the same app again in an organization replaces what it had from you there.

## What the app can do

The app acts as you, never above your role where it works:

| Your role there    | What you can let the app do             |
| ------------------ | --------------------------------------- |
| Admin              | Everything at that level                |
| Editor (or member) | Workflow work, never settings or people |
| Viewer             | Read workflows, runs and the Library    |

Every request is checked against your role at the time. If your role goes down, so does what the app can do. If you leave the organization, or the access is revoked, the app stops working, and it can't refresh its way back in.

The app also sees your name and email address.

## Tools

With these tools an app can build a workflow, deploy it, run it, take it down and delete it, each within what you allowed. It doesn't need the [agent skills](./index.md) installed: the server lists them when the app connects, and the app reads the one that fits the request. Approve it at a project or workspace: an app approved for the whole organization can't work on workflows.

| Tool                                                                          | What it does                                                                                                                     | Needs                     |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `whoami`                                                                      | Where the connection works, its permissions and when it ends                                                                     | nothing                   |
| `list_places`                                                                 | The projects and workspaces it reaches, by name                                                                                  | nothing                   |
| `list_workspaces`                                                             | A project's workspaces, to pick where a workflow goes                                                                            | Read (workspaces)         |
| `list_skills`, `read_skill`, `read_skill_file`                                | The agent skills: how to build workflows and Functions, convert from n8n, and the rest                                           | nothing                   |
| `list_nodes`, `get_node`                                                      | The nodes a workflow can use, and one node's settings                                                                            | Read                      |
| `list_workflows`, `get_workflow`                                              | The workflows and functions it can read                                                                                          | Read                      |
| `get_workflow_graph`                                                          | A workflow's newest graph, to change it                                                                                          | Read                      |
| `create_workflow`                                                             | A new, empty workflow or function                                                                                                | Write                     |
| `save_workflow`                                                               | Saves a graph as the next version, with the canvas's checks                                                                      | Write                     |
| `list_project_files`, `read_project_file`                                     | The files a workflow keeps beside its graph: entry handlers, its own modules, `package.json`                                     | Read                      |
| `write_project_file`, `delete_project_file`                                   | Writes or deletes one of those files. It changes a file only against the copy it read, and never writes over one it has not read | Write, Delete             |
| `commit_project_files`                                                        | Keeps the files as they are now in the newest version, for history and rollback                                                  | Write                     |
| `check_workflow`                                                              | Checks the saved project the way a deploy builds it                                                                              | Read                      |
| `test_workflow`, `get_test_run`                                               | Tests the saved version once with a payload, and reads each step's result and the logs                                           | Run                       |
| `test_schedules`, `stop_test`                                                 | Fires the Trigger node's schedules in a test, and ends the test                                                                  | Run                       |
| `list_variables`, `list_workflow_variables`                                   | The variables at a place, and the ones a workflow can use                                                                        | Read (variables)          |
| `set_variable`, `delete_variable`                                             | Adds or changes a variable or a secret, or deletes one                                                                           | Write, Delete (variables) |
| `use_shared_variables`                                                        | Hands shared variables to a workflow's code                                                                                      | Write                     |
| `list_library`, `get_library_item`, `read_library_file`, `check_library_item` | Library modules and custom nodes, their files and versions                                                                       | Read (library)            |
| `create_library_item`, `write_library_file`, `publish_library_item`           | Creates, edits and publishes Library items                                                                                       | Write (library)           |
| `delete_library_file`, `delete_library_item`                                  | Deletes a file, or an item nothing uses                                                                                          | Delete (library)          |
| `list_deploy_targets`                                                         | The accounts it can deploy to                                                                                                    | Read                      |
| `get_deploy_preview`                                                          | What a deploy to one account would set, schedules included                                                                       | Read                      |
| `map_binding`                                                                 | Points one binding at a resource on one account, for the next deploy there                                                       | Deploy                    |
| `deploy_workflow`                                                             | Deploys to one of those accounts                                                                                                 | Deploy                    |
| `run_workflow`                                                                | Starts a deployed workflow, or calls a function                                                                                  | Run                       |
| `list_runs`, `get_run`, `get_run_steps`, `get_run_step`                       | Runs, and what each step did and returned                                                                                        | Read (runs)               |
| `take_down_workflow`                                                          | Takes a workflow down from one account                                                                                           | Deploy                    |
| `delete_workflow`                                                             | Deletes a workflow that's deployed nowhere, and names the workflows that call it                                                 | Delete                    |

`deploy_workflow`, `run_workflow`, `take_down_workflow`, `test_workflow` and `test_schedules` are marked as acting for real, on your account and the services your workflow calls, so apps ask you before each one. A test runs your code with the workspace's variables, so its calls and writes happen too. Deleting, saving over a version, writing or committing a project file and mapping a binding are marked as replacing, so apps ask before them too; creating is marked as a change. A locked version stops a take down or delete, and only you can unlock it, in the dashboard. Tests need a server that runs test sessions, and an Editor or Admin of the workspace.

An app maps a binding only to the id or name you give it: it can't list or create the resources on your account, and the rest of an account's deploy settings (routes, custom domains, logging) stay yours, in the dashboard. A file it writes or deletes is stored at once, with no save; what is live changes only on a deploy. The app commits the files once its changes are whole, so the version in your history carries them, and a deploy of the newest version commits any that are left first: the version a deploy names always holds the files that went out.

An app can set a secret you give it, but never reads one back: lists show variables by name, without values. It hands a shared secret to a workflow only once you agree, since the workflow's code can then read it. Setting variables needs the same role as in the dashboard (an admin where they're set), and an app approved by an editor reads variables only.

## How long access lasts

Access lasts 30 days, then the app asks you to approve it again. Signing in again with an app whose access ended, or was revoked, opens the browser the same way.

To see the apps you connected, open **Your account → Connected apps**. Each shows where it works, what it may do and when it was last used. **Disconnect** cuts it off right away: its next call is refused.

Admins also see agent apps in **Access keys** where they work, marked **Agent app** with who connected them, and can revoke them there. When an admin revokes your app, your Inbox tells you.

## Self-hosting

Agent apps need the instance at one fixed HTTPS address, set as `BETTER_AUTH_URL` (see [Environment Variables](../installation/environment-variables.md)). `http://localhost` also works for a local install.

When the address doesn't qualify, the server logs `Agent apps can't sign in:` with the reason at startup, and everything else keeps working.

To turn agent apps off, untick **Agent apps** under [Instance Settings](../installation/instance-settings.md#features). Apps already connected stop working until it is ticked again.

# AwaitStep CLI

Keep your AwaitStep workflows as files in your own repository. Your edits
stay there until you run `push`.

## Set up

Add `awaitstep.config.json` at the root of your repository:

```json
{ "instance": "https://awaitstep.example.com", "dir": "awaitstep" }
```

`dir` is where the workflow folders go (default `awaitstep`). The address must start with
`https://`; `http://` works only for an instance on your own computer. Then sign in:

```sh
awaitstep login
```

Your browser opens the instance and lists what the CLI will be able to do in your projects. It asks
for everything on workflows, functions and Library items, including deploying and running, and to
see your workspaces. The commands below only pull and push workflows for now; later ones will use
the rest. Click **Allow**. The sign-in is kept in your own config folder (`~/.config/awaitstep/`),
never in the repository.

Back in the terminal, tick the projects this repository uses. With only one project, there is
nothing to tick. `pull` copies only the ticked projects' workflows. Your choice is saved as
`projects` in `awaitstep.config.json`. Tick them all and `projects` is left out: the repository
then uses every project the sign-in can reach, also ones you add later.

- To pick other projects, run `awaitstep project use`. Folders you already pulled stay.
- To change what the sign-in can reach, run `awaitstep login` again.

## Commands

| Command                             | What it does                                                          |
| ----------------------------------- | --------------------------------------------------------------------- |
| `awaitstep login`                   | Sign in on this computer                                              |
| `awaitstep logout`                  | Forget the sign-in on this computer                                   |
| `awaitstep project ls`              | List the projects and workspaces this sign-in can reach               |
| `awaitstep project use`             | Pick the projects this repository uses                                |
| `awaitstep project use <name>…`     | Pick them by name, as `organization/project`                          |
| `awaitstep project use --all`       | Use every project this sign-in can reach                              |
| `awaitstep workflow status`         | Show what you changed since the last pull (offline)                   |
| `awaitstep workflow check [folder]` | Find problems in your files before you push (offline)                 |
| `awaitstep workflow dev [folder]`   | Open your workflows on a local canvas (offline)                       |
| `awaitstep workflow fetch`          | Show which pulled workflows changed on the instance (changes no file) |
| `awaitstep workflow pull`           | Copy the picked projects' workflows into folders                      |
| `awaitstep workflow pull --force`   | The same, but discard your edits and added files                      |
| `awaitstep workflow push [folder]`  | Save your changes to the instance                                     |
| `awaitstep node add <id>[@version]` | Install a node from the registry into this repository                 |
| `awaitstep node install`            | Install the nodes listed in `awaitstep.lock.json`                     |
| `awaitstep node ls`                 | List the installed nodes                                              |
| `awaitstep node rm <id>`            | Remove an installed node                                              |

You can leave out `workflow`: `awaitstep pull` does the same as `awaitstep workflow pull`.

## The files

```
awaitstep/<organization>/<project>/<workspace>/<workflow>/
  workflow.json   the steps, how they connect, and their inputs
  layout.json     where each step sits on the canvas
  state.json      what the last pull or push left (commit it, don't edit it)
  steps/*.ts      the code of each step
  modules/        Library modules the code imports (copies, see below)
```

Any other file you add to a workflow's folder, such as `handlers/fetch.ts`, becomes one of its
project files and is pushed too. The CLI doesn't follow symbolic links.

The CLI ignores hidden files, such as `.DS_Store`, and files AwaitStep can't keep, such as an
image, a lockfile or `node_modules`. It never pushes or removes them.

A pull removes every other file the instance doesn't have. With `--force`, that includes files you
added and haven't pushed, so commit them first.

Commit `state.json` with the rest. The CLI uses it to see what you changed. If it is lost or
damaged, restore it from git, or take the instance's copy with `awaitstep pull --force`.

## Nodes

The CLI installs Marketplace nodes into your repository. They come from the node registry, not
from your instance:

```sh
awaitstep node add slack
```

This writes two things beside `awaitstep.config.json`:

- `awaitstep.lock.json` lists each installed node with its version and checksum. Commit it. The CLI
  refuses a node whose copy in the registry no longer matches the checksum.
- `.awaitstep/` holds the nodes themselves. Git ignores it. After a fresh clone, run
  `awaitstep node install` to get them back.

A pull also installs the nodes the pulled workflows use. It leaves nodes already in
`awaitstep.lock.json` at the version listed there.

Each `workflow.json` starts with a `$schema` line that points into `.awaitstep/`. With it, your
editor completes a node's inputs and marks values the node doesn't accept, even offline. The line
is never pushed.

A node you install here isn't installed on your instance. If a workflow uses a node your
organization hasn't installed, the push is refused and names the node.

To use another registry, set `"registry"` in `awaitstep.config.json` to its address.

## What comes from your Library

A pull also brings what a workflow uses from your organization's Library, so its files read and
check offline:

- The modules its code imports as `#modules/<name>` are copied to the workflow's `modules/` folder,
  at the published version a deploy would use.
- The custom nodes on its canvas are kept in `.awaitstep/` with the installed nodes.

These are copies to read. A push never sends them, and the next pull or fetch replaces them, so
change a module or a custom node in the dashboard. `awaitstep fetch` brings them up to date without
touching the workflow's own files.

If your sign-in can't read the Library, the pull says so and brings the workflow without them.

## Check before you push

`awaitstep check` checks your workflow folders with the same rules the instance uses when it saves a
workflow. It works offline. Add a folder to check only that one.

```
problems flows/acme/sales/eu/order-paid
  error    steps/charge.ts › Charge order: The function must be named `charge_order`, …
  warning  workflow.json: Tell Slack: Action isn’t one of its options
```

- **error**: the instance would refuse the push. The command exits with 1.
- **warning**: you can push the workflow, but not deploy it until this is fixed.

The CLI checks a node's inputs only if the node is installed in this repository
(`awaitstep node add`). Otherwise it skips them, and a warning says so. That one doesn't stop a
deploy.

Some things only the instance can check: which nodes are installed there, what the Library holds,
and what your sign-in may do. A push can still be refused for those.

## See a workflow on the canvas

`awaitstep dev` opens a page on this computer that draws your pulled workflows as the dashboard
does. Give it a folder to open only the workflows in it. The page reads your files and draws again
when one changes.

You can move nodes. Nothing is written until you press Save (or Ctrl+S, ⌘S on a Mac): then the
moved nodes are written to that workflow's `layout.json`, and nothing else is ever written. To add a node or change its inputs, edit the files or use the dashboard.

The page is served on this computer only (`127.0.0.1`) and contacts nothing. Press Ctrl+C to stop.

## When both sides changed

If the workflow, or a file you changed, was saved on the instance after your pull, the push is
refused. To go on:

1. Commit your edits with git.
2. Run `awaitstep pull --force` to take the instance's copy.
3. Bring your edits back with git (`git diff`, `git checkout -p`), then push.

If a push stops halfway, the CLI lists what was saved before that.

## What is never pulled

Secrets and variable values stay on the instance.

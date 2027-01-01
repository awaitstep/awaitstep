# AwaitStep CLI

Keep your AwaitStep workflows as files in your own repository. Your edits
stay there until you run `push`.

## Set up

At the root of your repository, run:

```sh
awaitstep init https://awaitstep.example.com
```

This creates `awaitstep.config.json` with your instance's address. The address must start with
`https://`. Only an instance on your own computer can use `http://`.

Your workflows go in the folder `awaitstep/`. To use another folder, add `"dir"` to the file. Then
sign in:

```sh
awaitstep login
```

Your browser opens the instance and lists what the CLI will be able to do in your projects. It asks
for everything on workflows, functions and Library items, including deploying and running, and to
see your workspaces. For now, the commands below pull and push workflows and copy the Library items
they use; later ones will use the rest. Click **Allow**. The sign-in is kept in your own config
folder (`~/.config/awaitstep/`), never in the repository.

Back in the terminal, tick the projects this repository uses. With only one project, there is
nothing to tick. `pull` copies only the ticked projects' workflows. Your choice is saved as
`projects` in `awaitstep.config.json`. Tick them all and `projects` is left out: the repository
then uses every project the sign-in can reach, also ones you add later.

- To pick other projects, run `awaitstep project use`. Folders you already pulled stay.
- To change what the sign-in can reach, run `awaitstep login` again.

## Commands

| Command                             | What it does                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `awaitstep init [address]`          | Create `awaitstep.config.json` in this folder (offline)                       |
| `awaitstep login`                   | Sign in to your instance in the browser                                       |
| `awaitstep logout`                  | Forget the sign-in on this computer (offline)                                 |
| `awaitstep project ls`              | List the projects and workspaces this sign-in can reach                       |
| `awaitstep project use`             | Pick the projects this repository uses                                        |
| `awaitstep project use <name>…`     | Pick them by name, as `organization/project`                                  |
| `awaitstep project use --all`       | Use every project this sign-in can reach                                      |
| `awaitstep workflow status`         | Show what you changed since the last pull (offline)                           |
| `awaitstep workflow check [folder]` | Find problems in your files before you push (offline)                         |
| `awaitstep workflow types`          | Write the types your editor needs for workflow code (offline)                 |
| `awaitstep workflow dev [folder]`   | Open your workflows on a local canvas (offline)                               |
| `awaitstep workflow fetch`          | Show which pulled workflows changed on the instance (leaves your files alone) |
| `awaitstep workflow pull`           | Copy your workflows from the instance into folders                            |
| `awaitstep workflow pull --force`   | The same, but discard your edits and added files in every workflow            |
| `awaitstep workflow push [folder]`  | Save your changes to the instance                                             |
| `awaitstep node add <id>[@version]` | Install a node from the registry into this repository                         |
| `awaitstep node install`            | Install the nodes listed in `awaitstep.lock.json`                             |
| `awaitstep node ls`                 | List the installed nodes (offline)                                            |
| `awaitstep node rm <id>`            | Remove an installed node (offline)                                            |

You can leave out `workflow`: `awaitstep pull` does the same as `awaitstep workflow pull`.

To see every command and where to start, run `awaitstep`. For one command's options and examples, add
`--help`: `awaitstep pull --help`. `awaitstep node` lists the commands for nodes, and
`awaitstep --version` shows the version.

## The files

```
awaitstep/<organization>/<project>/<workspace>/<workflow>/
  workflow.json   the list of nodes and how they connect
  nodes/*.json    one file per node: its kind, name and inputs
  layout.json     where each node sits on the canvas
  state.json      what the last pull or push left (commit it, don't edit it)
  steps/*.ts      the code of each step
  modules/        copies of the Library modules the code imports (don't edit them)
```

To change a node's inputs, edit its file in `nodes/`. To add a node, add a file there, list its path
under `nodes` in `workflow.json`, and connect it under `edges`.

A node's file and a step's code file are named after the node: "Fetch order" is
`nodes/fetch-order.json` and `steps/fetch-order.ts`. The name is for you. The CLI goes by the `id`
inside the node's file, and by the paths in `workflow.json` and in the node's `code`. So you can
rename a file: change its path there too, and `check` tells you if one is missing. A file keeps its
name on later pulls, also when the node is renamed on the instance. A file still named by its
node's id, as earlier versions of the CLI named them, is renamed after the node, and a step's code
file moved into a folder under `steps/` is put back in `steps/`.

One step's code can import another's only by that step's id: `import { total } from './k1.js'`. The
instance keeps each step's code under its id, so the file of a step that is imported keeps the id
as its name here too.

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

Each `workflow.json` and each file in `nodes/` starts with a `$schema` line that points into
`.awaitstep/`. With it, your editor completes a node's inputs and marks values the node doesn't
accept, even offline. The line is never pushed.

A node you install here isn't installed on your instance. If a workflow uses a node your
organization hasn't installed, the push is refused and names the node.

To use another registry, set `"registry"` in `awaitstep.config.json` to its address.

## What comes from your Library

A pull also copies the Library items a workflow uses, so you can read and check its files offline:

- Modules its code imports as `#modules/<name>` go in the workflow's `modules/` folder, at the
  published version a deploy would use.
- Custom nodes on its canvas go in `.awaitstep/`, with the installed nodes.

Don't edit these copies. A push never sends them, and the next pull or fetch updates them. Change
the module or custom node in the dashboard instead. To update only the copies, run
`awaitstep fetch`: it leaves the workflow's own files alone.

If you change or add a file in `modules/`, a pull or fetch leaves the whole folder as it is and
tells you. `status` and `push` list the file as ignored. To get fresh copies, copy what you need to
another place, then delete `modules/` and run `awaitstep fetch`. `awaitstep pull --force` also
replaces the folder, but discards your edits in every workflow.

If your sign-in can't read the Library, the pull tells you and brings the workflow without new
copies.

## Check before you push

`awaitstep check` checks your workflow folders with the same rules the instance uses when it saves a
workflow. It works offline. Add a folder to check only that one.

```
problems flows/acme/sales/eu/order-paid
  error    steps/charge.ts › Charge order: The function must be named `charge_order`, …
  warning  nodes/tell_slack.json: Tell Slack: Action isn’t one of its options
```

- **error**: the instance would refuse the push. The command exits with 1.
- **warning**: you can push the workflow. An empty or wrong input stops a deploy until you fix it.

The CLI checks a node's inputs only if the node is installed in this repository
(`awaitstep node add`). Otherwise it skips them, and a warning says so.

Some things only the instance can check: which nodes are installed there, what the Library holds,
and what your sign-in may do. A push can still be refused for those.

## Types in your editor

A pull or fetch also writes types for the code in your workflow folders, so your editor can check it
offline. They cover the `#awaitstep/*`, `#app/*` and `#modules/*` imports, and each workflow's `Env`:
the variables and resources its `workflow.json` declares.

- `.awaitstep/types/` holds the types. Git ignores it, and a push never sends it.
- `tsconfig.json` in the folder that holds your workflows (`awaitstep/` by default) points your
  editor to the types. Commit it. If you already have your own there, the CLI leaves it as it is and
  tells you what to add.

Run `awaitstep types` after a fresh clone, and after you change the variables or resources in a
`workflow.json`.

The CLI doesn't install npm packages. Install the ones your code imports yourself.

## See a workflow on the canvas

`awaitstep dev` opens a page that draws your pulled workflows as the dashboard does. Add a folder to
open only the workflows in it. The canvas updates when a file changes.

You can move nodes. Click a node to change its name and inputs, in the same settings as in the
dashboard. Then click **Save**, or press Ctrl+S (⌘S on a Mac). The page writes only two things:
positions to `layout.json`, and a node's name and inputs to its file in `nodes/`, or to `workflow.json` if the node is kept there.

For anything else, such as adding or connecting nodes, a branch's paths or a step's code, edit the
files or use the dashboard.

If a node's file changes while you have unsaved changes to that node, you can't save until you click
**Reload**. That loads the files again and drops all your unsaved changes on the page.

The page runs only on this computer (`127.0.0.1`) and works offline. Press Ctrl+C in the terminal to
stop it.

## When both sides changed

If the workflow, or a file you changed, was saved on the instance after your pull, the push is
refused. To go on:

1. Commit your edits with git.
2. Run `awaitstep pull --force` to take the instance's copy.
3. Bring your edits back with git (`git diff`, `git checkout -p`), then push.

If a push stops halfway, the CLI lists what was saved before that.

## What is never pulled

Secrets and variable values stay on the instance.

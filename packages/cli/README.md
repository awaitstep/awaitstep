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

| Command                                 | What it does                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------- |
| `awaitstep init [address]`              | Create `awaitstep.config.json` in this folder (offline)                       |
| `awaitstep login`                       | Sign in to your instance in the browser                                       |
| `awaitstep logout`                      | Forget the sign-in on this computer (offline)                                 |
| `awaitstep project ls`                  | List the projects and workspaces this sign-in can reach                       |
| `awaitstep project use`                 | Pick the projects this repository uses                                        |
| `awaitstep project use <name>…`         | Pick them by name, as `organization/project`                                  |
| `awaitstep project use --all`           | Use every project this sign-in can reach                                      |
| `awaitstep workflow new <name>`         | Start a new workflow in its own folder (offline)                              |
| `awaitstep workflow status`             | Show what you changed since the last pull (offline)                           |
| `awaitstep workflow check [folder]`     | Find problems in your files before you push (offline)                         |
| `awaitstep workflow lowercase <folder>` | Move an older workflow to lowercase names in code (offline)                   |
| `awaitstep workflow types`              | Write the types your editor needs for workflow code (offline)                 |
| `awaitstep workflow dev [folder]`       | Open your workflows on a local canvas (offline)                               |
| `awaitstep workflow fetch`              | Show which pulled workflows changed on the instance (leaves your files alone) |
| `awaitstep workflow pull`               | Copy your workflows from the instance into folders                            |
| `awaitstep workflow pull --force`       | The same, but discard your edits and added files in every workflow            |
| `awaitstep workflow push [folder]`      | Save your changes to the instance                                             |
| `awaitstep node add <id>[@version]`     | Install a node from the registry into this repository                         |
| `awaitstep node install`                | Install the nodes listed in `awaitstep.lock.json`                             |
| `awaitstep node ls`                     | List the installed nodes (offline)                                            |
| `awaitstep node rm <id>`                | Remove an installed node (offline)                                            |

You can leave out `workflow`: `awaitstep pull` does the same as `awaitstep workflow pull`.

To see every command and where to start, run `awaitstep`. For one command's options and examples, add
`--help`: `awaitstep pull --help`. `awaitstep node` lists the commands for nodes, and
`awaitstep --version` shows the version.

## The files

```
awaitstep/<organization>/<project>/<workspace>/<workflow>/
  workflow.ts     the workflow: its settings, its nodes and the order they run in
  layout.json     where each node sits on the canvas
  state.json      what the last pull or push left (commit it, don't edit it)
  steps/*.ts      the code of each step
  modules/        copies of the Library modules the code imports (don't edit them)
```

### workflow.ts

```ts
import { defineWorkflow, branch, node, step } from '@awaitstep/cli'
import close from './steps/close'
import fetchOrder from './steps/fetch-order'
import remind from './steps/remind'

export default defineWorkflow({
  name: 'Order follow-up',
  flow: [
    step('fetch_order', { name: 'Fetch order', code: fetchOrder }),
    branch(
      'paid',
      {
        name: 'Paid?',
        branches: [
          { label: 'yes', condition: 'fetch_order.paid' },
          { label: 'no', condition: '' },
        ],
      },
      {
        yes: [
          node('slack', 'tell_team', {
            name: 'Tell the team',
            version: '1.1.0',
            channel: '#orders',
          }),
        ],
        no: [step('remind', { name: 'Send a reminder', code: remind })],
      },
    ),
    step('close', { name: 'Close the order', code: close }),
  ],
})
```

- `flow` lists the nodes in the order they run. To add a node, write it where it runs. To move a
  node, move it in the list.
- Write each node with its helper. For built-in nodes: `step`, `branch`, `loop`, `parallel`,
  `tryCatch`, `waitForEvent`, `sleep`, `sleepUntil`, `httpRequest`, `breakLoop`, `subWorkflow` and
  `subScript`. For a node you installed: `node('<id>', …)`.
- Next comes the node's own id. Other nodes read its output by that id:
  `'{{fetch_order.total}}'`. Don't change the id of a node that has run, because its run history is
  kept under it.
- Then come its settings: its `name` and its inputs.

Some nodes also take paths, each a list of nodes:

| Node           | Its paths                                |
| -------------- | ---------------------------------------- |
| `branch`       | one for each label in `branches`         |
| `loop`         | `body`                                   |
| `tryCatch`     | `try`, `catch` and `finally`             |
| `waitForEvent` | `onEvent` and `onTimeout`                |
| `parallel`     | any names you choose, or a list of lists |

After the paths, the workflow goes on with the next node in the list. To stop a path of a branch or
a wait instead, end it with `end()`.

A step's code is the default export of its file. Import it at the top and use that name as the step's
`code`. Your editor can then open the file from there, and marks an import whose file is missing. You
can also write the path instead: `code: './steps/close.ts'`.

A step with `inline: true` is part of the workflow itself. It has no retries and no saved result, so
its code runs again when a run resumes. Use it for small logic, such as adding up a total, and not
for calls to other services. Its file holds the code inside `inline()`:

```ts
import { inline } from '@awaitstep/cli'

export default inline(async () => {
  const total = fetch_order.price * fetch_order.amount
})
```

The code can read `env`, `event` and earlier nodes by name. Later nodes can read the variables it
declares: here `total`, or `inputs.total` in a step's code. Use `return` only if nothing runs after
the step.

Put only imports and comments above `inline()`. Your own comments there are saved as the first lines
of the code.

The CLI reads this file but never runs it. Apart from the imports, use only the helpers and plain
values: text, numbers, `true`, `false`, `null`, lists and objects. Anything else, such as a variable
or an imported package, stops `check` and `push`, and they name the line.

If the workflow is the same on the instance, a pull leaves `workflow.ts` as you wrote it. If it
changed there, the pull writes the file again and your comments in it are lost, because the instance
doesn't keep them.

Some workflows have paths that cross, so they can't be written as one list. A pull writes those with
`entry`, `nodes` and `edges` in place of `flow`.

### Start a new workflow

`awaitstep new "Order follow-up"` makes a folder with a `workflow.ts` and the code of one step. It
works offline:

```ts
import { defineWorkflow, step } from '@awaitstep/cli'
import firstStep from './steps/first-step'

export default defineWorkflow({
  name: 'Order follow-up',
  flow: [step('first_step', { name: 'First step', code: firstStep })],
})
```

The new folder goes in a workspace's folder. Run the command inside that one, or add it at the end:
`awaitstep new "Order follow-up" awaitstep/acme/billing/default`. With only one workspace folder,
you can leave it out.

To start a Function, add `--function`. Its `workflow.ts` then has `kind: 'script'`. Choose now: a
workflow can't become a Function later, or the other way round.

The workflow isn't on the instance until you push. `awaitstep push` creates it in that workspace,
and copies back any files the instance adds, such as `handlers/fetch.ts`. Until then,
`awaitstep status` shows the folder as new.

### Step files

A pull names a step's code file after the step: "Fetch order" becomes `steps/fetch-order.ts`. You can
rename the file if you also change its path in `workflow.ts`. It then keeps that name, even if the
step is renamed on the instance. Keep these files directly in `steps/`: a pull moves them back out of
a subfolder.

To use code from another step, import it by that step's id: `import { total } from './k1.js'`. A
step that others import keeps its id as its file name.

### Other files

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

Your editor then knows the node's inputs. In `workflow.ts`, it completes them in `node('slack', …)`
and marks values the node doesn't accept, even offline.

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
  warning  workflow.ts › Tell Slack: Action isn’t one of its options
```

- **error**: the instance would refuse the push. The command exits with 1.
- **warning**: you can push the workflow. An empty or wrong input stops a deploy until you fix it.

The CLI checks a node's inputs only if the node is installed in this repository
(`awaitstep node add`). Otherwise it skips them, and a warning says so.

Some things only the instance can check: which nodes are installed there, what the Library holds,
and what your sign-in may do. A push can still be refused for those.

## Older workflows and names in code

In a workflow made today, a node named "Sunny" is `sunny` in code: in `{{sunny.total}}`, in a step's
`inputs.sunny` and as the name of its function. A workflow made before that keeps the capitals, so
the same node is `Sunny`. Its `workflow.ts` says so with `nameStyle: 'typed'`.

To move such a workflow over:

```sh
awaitstep workflow lowercase awaitstep/acme/billing/main/invoice
awaitstep check
awaitstep push
```

The command rewrites the files in that folder: step functions, `{{…}}` references, what a step reads
from `inputs`, and the names conditions and inline code read. Names on the canvas stay as they are,
and a Function keeps the names it returns. It lists each name it changed, and anything it wasn't sure
of under `check`. Comments in `workflow.ts` are lost. Nothing changes on the instance until you push.

## Types in your editor

A pull or fetch also writes types for the code in your workflow folders, so your editor can check it
offline. They cover:

- the helpers in `workflow.ts`, with the inputs of every node installed in this repository
- the `#awaitstep/*`, `#app/*` and `#modules/*` imports
- each workflow's `Env`: the variables and resources its `workflow.ts` declares

It writes:

- `.awaitstep/types/`, which holds the types. Git ignores it, and a push never sends it.
- `tsconfig.json` in the folder that holds your workflows (`awaitstep/` by default). It points your
  editor to the types. Commit it. If you already have your own there, the CLI leaves it as it is and
  tells you what to add.

Run `awaitstep types` after a fresh clone, and after you change the variables or resources in a
`workflow.ts`.

The CLI doesn't install npm packages. Install the ones your code imports yourself.

## See a workflow on the canvas

`awaitstep dev` opens a page that draws your pulled workflows as the dashboard does. Add a folder to
open only the workflows in it. The canvas updates when a file changes.

You can move nodes. Click a node to change its name and inputs, in the same settings as in the
dashboard. Then click **Save**, or press Ctrl+S (⌘S on a Mac). The page writes only two things:
positions to `layout.json`, and a node's name and inputs to `workflow.ts`. The rest of that file
stays as you typed it.

For anything else, such as adding or connecting nodes, a branch's paths or a step's code, edit the
files or use the dashboard.

If a node changes in `workflow.ts` while you have unsaved changes to it, you can't save until you
click **Reload**. That loads the files again and drops all your unsaved changes on the page.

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

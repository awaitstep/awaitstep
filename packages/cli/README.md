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

Your browser opens the instance and lists what the CLI will be able to do in your projects: see
workspaces; see, create, change, delete, deploy, take down and run workflows and functions; and
see, create, change and delete Library items. Today's commands pull and push workflows; the rest
is for commands to come. Click **Allow**. The sign-in is kept in your own config folder (`~/.config/awaitstep/`),
never in the repository.

Back in the terminal, tick the projects this repository uses. With only one project, there is
nothing to tick. `pull` copies only the ticked projects' workflows. Your choice is saved as
`projects` in `awaitstep.config.json`. Tick them all and `projects` is left out: the repository
then uses every project the sign-in can reach, also ones you add later.

- To pick other projects, run `awaitstep project use`. Folders you already pulled stay.
- To change what the sign-in can reach, run `awaitstep login` again.

## Commands

| Command                            | What it does                                                          |
| ---------------------------------- | --------------------------------------------------------------------- |
| `awaitstep login`                  | Sign in on this computer                                              |
| `awaitstep logout`                 | Forget the sign-in on this computer                                   |
| `awaitstep project ls`             | List the projects and workspaces this sign-in can reach               |
| `awaitstep project use`            | Pick the projects this repository uses                                |
| `awaitstep project use <name>…`    | Pick them by name, as `organization/project`                          |
| `awaitstep project use --all`      | Use every project this sign-in can reach                              |
| `awaitstep workflow status`        | Show what you changed since the last pull (offline)                   |
| `awaitstep workflow fetch`         | Show which pulled workflows changed on the instance (changes no file) |
| `awaitstep workflow pull`          | Copy the picked projects' workflows into folders                      |
| `awaitstep workflow pull --force`  | The same, but discard your edits and added files                      |
| `awaitstep workflow push [folder]` | Save your changes to the instance                                     |

You can leave out `workflow`: `awaitstep pull` does the same as `awaitstep workflow pull`.

## The files

```
awaitstep/<organization>/<project>/<workspace>/<workflow>/
  workflow.json   the steps, how they connect, and their inputs
  layout.json     where each step sits on the canvas
  state.json      what the last pull or push left (commit it, don't edit it)
  steps/*.ts      the code of each step
```

Any other file you add to a workflow's folder, such as `handlers/fetch.ts`, becomes one of its
project files and is pushed too. The CLI doesn't follow symbolic links.

The CLI ignores hidden files, such as `.DS_Store`, and files AwaitStep can't keep, such as an
image, a lockfile or `node_modules`. It never pushes or removes them.

A pull removes every other file the instance doesn't have. With `--force`, that includes files you
added and haven't pushed, so commit them first.

Commit `state.json` with the rest. The CLI uses it to see what you changed. If it is lost or
damaged, restore it from git, or take the instance's copy with `awaitstep pull --force`.

## When both sides changed

If the workflow, or a file you changed, was saved on the instance after your pull, the push is
refused. To go on:

1. Commit your edits with git.
2. Run `awaitstep pull --force` to take the instance's copy.
3. Bring your edits back with git (`git diff`, `git checkout -p`), then push.

If a push stops halfway, the CLI lists what was saved before that.

## What is never pulled

Secrets and variable values stay on the instance.

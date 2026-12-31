# AwaitStep CLI

Work on your workflows as files in your own repository. Nothing contacts your instance until you
run `fetch`, `pull` or `push`.

## Set up

Add `awaitstep.config.json` at the root of your repository:

```json
{ "instance": "https://awaitstep.example.com", "dir": "awaitstep" }
```

`dir` is where the workflow folders go (default `awaitstep`). Then sign in:

```sh
awaitstep login
```

Your browser opens the instance, where you choose what this computer may reach. The sign-in is
kept in your own config folder (`~/.config/awaitstep/`), never in the repository.

## Commands

| Command                     | What it does                                                           |
| --------------------------- | ---------------------------------------------------------------------- |
| `awaitstep login`           | Sign this computer in                                                  |
| `awaitstep logout`          | Forget the sign-in on this computer                                    |
| `awaitstep projects`        | Show the organization, projects and workspaces the sign-in reaches     |
| `awaitstep manage-projects` | Choose again what the sign-in reaches                                  |
| `awaitstep status`          | Show what you changed since the last pull (offline)                    |
| `awaitstep fetch`           | Show which workflows changed on the instance (changes no file)         |
| `awaitstep pull`            | Bring every workflow into its folder; `--force` overwrites local edits |
| `awaitstep push [folder]`   | Save your changes to the instance                                      |

## The files

```
awaitstep/<organization>/<project>/<workspace>/<workflow>/
  workflow.json   the steps, how they connect, and their inputs
  layout.json     where each step sits on the canvas
  state.json      what the last pull brought (the CLI's own; commit it)
  steps/*.ts      the code of each step
```

A push is refused when someone saved the workflow on the instance after your pull: pull, then push
again. Secrets and variable values are never pulled.

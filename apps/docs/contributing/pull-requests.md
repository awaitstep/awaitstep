---
title: Pull Requests
---

# Pull Requests

## Before you start

1. **Check for open issues.** If you're working on a bug fix or feature, check the issue tracker first to avoid duplicate work.
2. **Discuss large changes first.** For significant new features or architectural changes, open an issue or discussion before writing code.
3. **Ensure a clean worktree.** Start new work from a clean git state (`git status`).

## Branch workflow

All pull requests target the `dev` branch, not `main`. `main` is the stable release branch.

```bash
# Start from the latest dev branch
git checkout dev
git pull origin dev

# Create a task branch
git checkout -b feat/my-feature
# or
git checkout -b fix/the-bug-description
```

Branch names should be descriptive and use `/` as a separator. Examples:

- `feat/add-slack-node`
- `fix/expression-resolver-nested-path`
- `refactor/codegen-branch-generator`
- `chore/update-wrangler`

## Making commits

Use conventional commit prefixes:

| Prefix      | When to use                              |
| ----------- | ---------------------------------------- |
| `feat:`     | New user-facing feature                  |
| `fix:`      | Bug fix                                  |
| `refactor:` | Code restructure with no behavior change |
| `test:`     | Adding or updating tests                 |
| `chore:`    | Maintenance (deps, config, tooling)      |
| `docs:`     | Documentation changes                    |
| `ci:`       | CI/CD changes                            |
| `perf:`     | Performance improvement                  |

Keep commits **atomic** — one logical change per commit. Do not mix unrelated changes.

```bash
# Good — separate logical changes
git commit -m "feat: add a weather registry node"
git commit -m "test: cover the weather registry node"

# Bad — mixing unrelated changes
git commit -m "add slack node and fix typo in README and update deps"
```

:::warning
The project is in beta, and `release-please-config.json` is set to `"versioning": "prerelease"` with `"prerelease": true` (type `beta`). While the version is `2.0.0-beta.N`, every release raises only the beta counter (`2.0.0-beta.1`, `2.0.0-beta.2`, …), whatever the prefix. Once the version has moved past `2.0.0` (say `2.0.1-beta.0`), a `fix:` still raises the counter and a `feat:` moves the minor (`2.1.0-beta.0`). The prefix still decides what appears in the changelog: `feat:` goes under Features and `fix:` under Bug Fixes; `refactor:`, `perf:`, `docs:`, `chore:`, `ci:` and `test:` are hidden from it. Use `feat:` only for genuinely new user-facing features, and `fix:`, `refactor:` or `chore:` for everything else.
:::

What's new in the dashboard and the website's changelog show only what matters, grouped by month. A pull request adds a fragment in `apps/web/release-notes/` only for a major product feature (something new people will use, or a change that reshapes how they use something they already know) or a critical fix (lost work, a broken deploy or run, security, data shown to the wrong person). Improvements, hints, limits and smaller fixes get no note; GitHub's release notes list every change. Read the current month's notes first: a change to a feature already noted goes into that note, and a month holds at most 8 notes. Copy `_template.md.example` and pick the note's `kind`. A `launch` is for one of the month's biggest changes, at most 2 a month: a screenshot, a paragraph and 2–4 points. A `feature` is a paragraph and a link, with a screenshot only when the picture shows something the text can't. A `short` note is a sentence or two, tagged improved or fixed. Write it for people using the dashboard, date it when the work landed, and put screenshots in `apps/web/public/whats-new/`.

## CI checks

A pull request runs the checks its changes need, from one workflow (`ci.yml`):

| Check          | Command                                                 | Runs when the pull request changes               |
| -------------- | ------------------------------------------------------- | ------------------------------------------------ |
| Skills check   | `pnpm skills:check`                                     | anything                                         |
| Format         | `pnpm format:check`                                     | anything                                         |
| Lint           | `pnpm lint`                                             | code, the website included                       |
| Type-check     | `pnpm nodes:build && pnpm type-check`                   | code, the website included                       |
| Tests          | `pnpm test:scripts && pnpm nodes:build && pnpm test:ci` | code a test reads                                |
| Registry check | `pnpm --filter @awaitstep/registry validate`            | the registry, the lockfile or the workspace file |
| Docs build     | `pnpm --filter @awaitstep/docs build`                   | the docs or the agent skills                     |
| Website build  | `pnpm exec turbo run build --filter=@awaitstep/www...`  | the website or a package it reads                |
| Workflow lint  | [actionlint](https://github.com/rhysd/actionlint)       | a file under `.github/workflows/`                |

A change to the docs, the agent skills, the repository's own Markdown or the files under `.github/` runs no tests, lint or type-check, unless it also changes a `package.json` or `ci.yml` itself. The exact paths each check watches are listed at the top of `ci.yml`, and a change to `ci.yml` runs them all. The `ci` check at the end passes when every check that ran passed; it is the one check a merge waits for. Nothing in a pull request deploys, and a pull request from a fork gets a read-only token and no secrets.

Run the same checks locally before you push:

```bash
pnpm build && pnpm test:affected && pnpm lint && pnpm type-check
```

`pnpm test:affected` runs the tests your changes reach. On a pull request to `dev`, CI runs the tests of every package you changed and of the packages that depend on them; on a pull request to `main` it runs the full suite. The pre-commit hook runs `pnpm format:check`, `pnpm lint` and `pnpm type-check`. If you change `skills/`, run `pnpm skills:check` too.

## Opening the PR

1. Push your branch: `git push -u origin feat/my-feature`
2. Open a PR on GitHub targeting `dev`.
3. Fill in the PR description:
   - What problem does this solve?
   - What approach did you take?
   - Any areas the reviewer should pay attention to?
4. Link the related issue if there is one.

## Review process

- A maintainer will review and leave feedback within a few business days.
- Address feedback with new commits (do not force-push after review starts).
- Once approved, a maintainer will merge the PR.

## Adding a new node

For a registry node, the PR must include:

- [ ] `registry/nodes/<node_id>/base.json`
- [ ] `registry/nodes/<node_id>/icon.svg`
- [ ] `registry/nodes/<node_id>/<version>/overrides.json`
- [ ] `registry/nodes/<node_id>/<version>/template.ts` (or `templates/<provider>.ts`)
- [ ] No generated `<version>/node.json` and no `registry/index.json`
- [ ] Registry validation and tests passing

Run the validator before submitting:

```bash
pnpm --filter @awaitstep/registry validate
pnpm --filter @awaitstep/registry test
```

See [Adding Nodes](./adding-nodes.md) for the full walkthrough.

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
The project is in beta, and `release-please-config.json` is set to `"versioning": "always-bump-patch"` with `"prerelease": true` (type `beta`). While that is so, every release bumps the patch version, whatever the prefix. The prefix still decides what appears in the changelog: `feat:` goes under Features and `fix:` under Bug Fixes; `refactor:`, `perf:`, `docs:`, `chore:`, `ci:` and `test:` are hidden from it. Use `feat:` only for genuinely new user-facing features, and `fix:`, `refactor:` or `chore:` for everything else.
:::

What's new in the dashboard lists product changes, not the commit log. A pull request adds a fragment in `apps/web/release-notes/` only when it brings a new capability, changes how something people already use works, or fixes a serious problem (lost work, a broken deploy or run, security). Small polish and minor fixes get no note. Copy `_template.md.example` and pick the note's `kind`. A `launch` has a screenshot, a paragraph and 2–6 points. A `feature` is a paragraph and a link. A `short` note is a sentence or two. A `fixes` note lists Improvements and Fixes. Write it for people using the dashboard, date it when the work landed, and put screenshots in `apps/web/public/whats-new/`.

## CI checks

Every pull request runs these checks before merging:

| Check          | Command                                      | Where                        |
| -------------- | -------------------------------------------- | ---------------------------- |
| Skills check   | `pnpm skills:check`                          | CI (`ci.yml`)                |
| Script tests   | `pnpm test:scripts`                          | CI (`ci.yml`)                |
| Node registry  | `pnpm nodes:build`                           | CI (`ci.yml`)                |
| Tests          | `pnpm test`                                  | CI (`ci.yml`)                |
| Registry check | `pnpm --filter @awaitstep/registry validate` | CI (`registry-validate.yml`) |
| Registry tests | `pnpm --filter @awaitstep/registry test`     | CI (`registry-validate.yml`) |

The registry checks run when a pull request changes the registry. Lint, type-check and build run in no pull request workflow, so run them locally:

```bash
pnpm build && pnpm test:affected && pnpm lint && pnpm type-check
```

`pnpm test:affected` runs the tests your changes reach. CI runs the full suite. The pre-commit hook runs `pnpm format:check`, `pnpm lint` and `pnpm type-check`. If you change `skills/`, run `pnpm skills:check` too.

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

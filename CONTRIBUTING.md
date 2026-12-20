# Contributing to AwaitStep

Thank you for your interest in contributing! This guide will help you get started.

## Development Setup

### Prerequisites

- [Node.js](https://nodejs.org/) >= 22.23.4
- [pnpm](https://pnpm.io/) 12.25.1, through corepack (`corepack enable`)

### Getting Started

```bash
git clone https://github.com/awaitstep/awaitstep.git
cd awaitstep
pnpm install
cp .env.example .env
# Edit .env — set TOKEN_ENCRYPTION_KEY to the output of: openssl rand -hex 32
pnpm build
pnpm dev
```

Open `http://localhost:3000` and sign in with any email: the sign-in link is printed in the `pnpm dev` output. [Local Setup](apps/docs/contributing/local-setup.md) has the details.

### Development

```bash
pnpm dev            # Start all apps in dev mode
pnpm build          # Build all packages and apps
pnpm test:affected  # Run the tests your changes reach (CI runs the affected packages, the full suite before a release)
pnpm lint           # Lint all packages
pnpm type-check     # Type-check all packages
```

### Custom Nodes

```bash
pnpm nodes:generate my_node    # Scaffold a new custom node
# Edit nodes/my_node/node.json and nodes/my_node/templates/cloudflare.ts
pnpm nodes:build               # Validate and bundle into nodes/registry.json
```

See [`packages/node-cli/README.md`](packages/node-cli/README.md) for the full authoring guide.

## Pull Request Guidelines

1. Fork the repo and create your branch from `dev`. Pull requests target `dev`.
2. If you've added code that should be tested, add tests.
3. Ensure `pnpm build`, `pnpm test:affected`, `pnpm lint` and `pnpm type-check` pass.
4. Write a clear PR description explaining what changed and why.

## Code Style

- TypeScript strict mode
- ESM modules
- Prettier for formatting (runs automatically via lint)
- Follow existing patterns in the codebase

## Commit Messages

Use clear, descriptive commit messages. We follow conventional-ish commits:

- `feat: add new feature`
- `fix: resolve bug`
- `docs: update documentation`
- `refactor: restructure code`
- `test: add or update tests`
- `chore: maintenance tasks`

## Releasing

Maintainers release from GitHub Actions; nothing is published from a pull request.

- Pull requests land on `dev`. Running the **Pre-release** workflow on `dev` tags an alpha and publishes its image with the `alpha` channel tag.
- `main` is the release branch. release-please opens a pull request for the next beta when `feat:`, `fix:` or breaking commits reach `main`. Merging it tags the beta, writes its changelog and GitHub Release, and publishes its image with the `beta` channel tag.
- **Promote to Latest Release** runs every Monday for the newest beta, once that beta has been in the channel for at least 72 hours. Run it by hand on `main` to promote immediately. Promotion tags the beta's commit as stable, retags the same beta image digest as the stable version, `latest` and `stable`, creates the stable GitHub Release, and updates the release-please state and changelog. No version file is bumped by hand and there is no follow-up commit.
- Stable images are never rebuilt. Promotion requires the beta image's signature, and is rejected if retagging changes the image digest.
- The images carry build provenance and an SBOM and are signed with [cosign](https://docs.sigstore.dev/cosign/). See [Choosing a version](apps/docs/installation/upgrading.md#choosing-a-version) and [Verifying an image](apps/docs/installation/upgrading.md#verifying-an-image) for the user-facing side.

## Reporting Issues

Use GitHub Issues. Include:

- Steps to reproduce
- Expected vs actual behavior
- Environment details (OS, Node version, etc.)

## Security Issues

If you discover a security vulnerability, do NOT open a public issue. Follow the process in [SECURITY.md](SECURITY.md).

## AI Tools

This project uses AI-assisted development. See [AI_USE.md](AI_USE.md) for our AI usage policy and safeguards.

## License

AwaitStep is licensed under AGPL-3.0-only, except `packages/sdk`, `packages/templates`, `registry/` and `skills/`, which are licensed under Apache 2.0. See the License section of the [README](README.md).

By contributing, you agree that:

- your contribution is licensed under the licence of the part of the repository it changes (AGPL-3.0-only or Apache-2.0);
- you also grant AwaitStep a perpetual, worldwide, non-exclusive, royalty-free, irrevocable licence to use, reproduce, modify, sublicense and distribute your contribution under the Apache License 2.0, including in AwaitStep's commercial and closed-source offerings; and
- you have the right to submit it under these terms.

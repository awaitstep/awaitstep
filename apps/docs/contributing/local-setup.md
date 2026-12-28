---
title: Local setup
---

# Local setup

This guide sets up the AwaitStep monorepo for development. You need no email service and no OAuth app to sign in.

## Prerequisites

- **Node.js** 22.23.4 or later (the `engines` field in `package.json`).
- **pnpm** 12.25.1, through corepack: `corepack enable`. Corepack picks the version from `packageManager` in `package.json`.

## 1. Clone and install

```bash
git clone https://github.com/awaitstep/awaitstep.git
cd awaitstep
pnpm install
```

## 2. Configure

```bash
cp .env.example .env
```

Then set one value in `.env`:

```bash
TOKEN_ENCRYPTION_KEY=   # paste the output of: openssl rand -hex 32
```

That is enough for development:

- **Sign-in links** are printed in the terminal that runs `pnpm dev` when neither `RESEND_API_KEY` nor `SMTP_HOST` is set. Set `LOG_EMAIL_LINKS=0` to stop that. When the log goes to BetterStack (`BETTERSTACK_SOURCE_TOKEN`), links stay out of it unless you set `LOG_EMAIL_LINKS=1`.
- **`BETTER_AUTH_SECRET`** stays commented out. Without it, `pnpm dev` makes one and keeps it in `apps/api/.dev-auth-secret` (gitignored), so you stay signed in across restarts.
- **`BETTER_AUTH_URL`** stays `http://localhost:3000`, where the dashboard runs.

To send real email, set `RESEND_API_KEY` and a `RESEND_FROM_EMAIL` on a domain you've verified with Resend, or the `SMTP_*` variables. For GitHub or Google sign-in, fill in the OAuth client IDs and secrets.

## 3. Build

```bash
pnpm build
```

This builds every package in order, and the node registry first (`pnpm nodes:build`). Run it once before the first `pnpm dev`, and again after pulling changes to packages.

## 4. Start

Run it from the repository root, so the root `.env` is loaded:

```bash
pnpm dev
```

| App       | Address                 |
| --------- | ----------------------- |
| Dashboard | `http://localhost:3000` |
| API       | `http://localhost:8080` |
| Docs      | `http://localhost:4000` |
| Website   | `http://localhost:4100` |

The dashboard sends `/api` to the API, so use `http://localhost:3000` for everything.

### Deploying from dev to Cloudflare

A workflow deployed to a real Cloudflare account reports each run back to the app, and Cloudflare can't reach `localhost`, so its runs stay **Queued**. Start dev with a tunnel:

```bash
pnpm dev --tunnel   # or pnpm web:dev --tunnel
```

It starts a Cloudflare quick tunnel (no account needed) and prints `Run reports: https://<name>.trycloudflare.com`. Only run reports go through it: the rest of the API stays on your machine. Deploy after it starts. The address changes every time, so deploy again after a restart.

The first start downloads `cloudflared` once, a pinned release checked against its SHA-256. Set `CLOUDFLARED_BIN` to use your own copy, or `RUN_REPORT_URL` to use your own public address instead of a tunnel.

## 5. Sign in

1. Open `http://localhost:3000` and enter any email address.
2. Find the line `Magic link for you@example.com: http://localhost:3000/api/auth/magic-link/verify?...` in the `pnpm dev` output.
3. Open that link. On a new database, the first account owns the instance, unless `INSTANCE_OWNER_EMAIL` names someone else.

## 6. Checks

```bash
pnpm test:affected   # tests your changes reach; CI runs the rest
pnpm lint
pnpm type-check
```

Run all three, plus `pnpm build`, before opening a pull request. The pre-commit hook runs `pnpm format:check`, `pnpm lint` and `pnpm type-check`, so run `pnpm format` first if it reports formatting.

## Database

`pnpm dev` always uses SQLite, in `apps/api/awaitstep.db`. Migrations run when the API starts.

To start over, stop `pnpm dev` and delete `apps/api/awaitstep.db*`.

`pnpm dev` doesn't read `DATABASE_URL`. To test against PostgreSQL, run the Node image with Postgres as in [Docker Compose](/installation/docker-compose).

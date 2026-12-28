---
title: Environment variables
---

# Environment variables

All configuration is passed to AwaitStep via environment variables in the `.env` file (or directly in `docker-compose.yml`). Restart the containers after changing one: `docker compose up -d`.

## Required

AwaitStep will not start without these two.

| Variable               | Description                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TOKEN_ENCRYPTION_KEY` | Encrypts stored Cloudflare tokens. Exactly 64 hex characters (32 bytes), from `openssl rand -hex 32`. Never change it once data is stored: stored credentials can no longer be decrypted. |
| `BETTER_AUTH_SECRET`   | Signs session tokens. Generate with `openssl rand -hex 32`. Changing it signs everyone out.                                                                                               |

:::danger
Never share or commit `TOKEN_ENCRYPTION_KEY` or `BETTER_AUTH_SECRET`. Keep a copy of your `.env` with your backups.
:::

## Address and ports

| Variable          | Default                        | Description                                                                                                                                                                                                                                                                   |
| ----------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_URL` | `http://localhost:<WEB_PORT>`  | The address people type in the browser, for example `https://workflows.example.com`. Set it for any real deployment. Used for sign-in redirects and OAuth callbacks. On Workers, `CF_PUBLIC_URL` sets it                                                                      |
| `WEB_URL`         | the value of `BETTER_AUTH_URL` | Where the web app is, for invite links. Set it only when the web app is on a different address from `BETTER_AUTH_URL`.                                                                                                                                                        |
| `RUN_REPORT_URL`  | the value of `BETTER_AUTH_URL` | Where deployed workflows and functions tell AwaitStep of their runs. Set it when Cloudflare reaches AwaitStep at another address, such as a tunnel. Use `https`, or the reports travel unencrypted. Without a public address, runs started outside AwaitStep aren't recorded. |
| `PORT`            | `8080`                         | The port the API listens on, unless `API_PORT` is set.                                                                                                                                                                                                                        |
| `API_PORT`        | `PORT`                         | The API's port, ahead of `PORT`. Set it to `8080` on Railway, Render and App Platform: they set `PORT` to the port they route to, which must be the dashboard's. AwaitStep refuses to start if the API and the dashboard get the same port.                                   |
| `WEB_PORT`        | `3000`                         | The port the web UI listens on. It answers `/api` too, so it is enough on its own.                                                                                                                                                                                            |
| `API_URL`         | `http://localhost:<API_PORT>`  | Read by the web server: where it reaches the API. Leave it unset when both run in one container, as they do in the image.                                                                                                                                                     |

```mermaid
flowchart LR
  B["Browser<br/>BETTER_AUTH_URL"] --> P["Your proxy<br/>(Caddy, nginx)"]
  B --> PL["Railway, Render,<br/>App Platform"]
  P -- "/api/*" --> API["API<br/>API_PORT, else PORT, else 8080"]
  P -- "everything else" --> WEB["Dashboard<br/>WEB_PORT, else 3000"]
  PL -- "everything" --> WEB
  WEB -. "/api, in the same process" .-> API
```

The compose files on [Docker Compose](./docker-compose) expose `8080` and `3000` to Caddy only. Caddy is what you reach. Railway, Render and App Platform send everything to the dashboard's port. When `PORT` is set there, `API_PORT=8080` keeps the API off it.

## Workers

| Variable  | Default | Description                                                                                                                                                                                                                                  |
| --------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORKERS` | `2`     | How many processes answer requests, all on the same ports. More workers handle more requests at once, and each one needs its own memory. Never more than the machine's CPUs: a larger number starts one worker per CPU, and the log says so. |

Alongside the request workers, one background worker runs test sessions and the clean-up jobs. A worker that crashes is started again. If the background worker crashes, the test sessions it was running stop, as they would on a restart.

Sign-in limits, sign-in links and invite emails are counted once for all workers, so more workers don't let more through. Other request limits are counted per worker, so with two workers they allow up to twice as many.

Each request worker takes about 300 MB once it's busy, so the default setup needs about 1 GB of memory. On a smaller machine, set `WORKERS=1`.

The CPU count is the CPUs the container may use. A Docker `--cpus` limit doesn't change that count, so set `WORKERS` to match the limit yourself.

## Database

| Variable       | Default       | Description                                                                                                                                                                   |
| -------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` | unset: SQLite | Postgres connection string, `postgres://` or `postgresql://`. Unset means SQLite.                                                                                             |
| `DATA_DIR`     | `/app/data`   | The folder that holds the SQLite file, `awaitstep.db`. The image mounts its volume at `/app/data`, so leave it alone there; set it when you run [from source](./from-source). |

See [Database](./database) for details.

## Sign-in

AwaitStep has no passwords. Set at least one way to sign in: an email link, GitHub or Google.

### Email

| Variable                     | Default                             | Description                                                                                                                                                                                                      |
| ---------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RESEND_API_KEY`             | (none)                              | API key for [Resend](https://resend.com). With it, sign-in links and invites are sent by email.                                                                                                                  |
| `RESEND_FROM_EMAIL`          | `AwaitStep <noreply@awaitstep.dev>` | The sender of those emails. Use an address on a domain you verified with Resend.                                                                                                                                 |
| `SMTP_HOST`                  | (none)                              | Your own mail server (SMTP), such as `smtp.example.com`. With it, all email goes through that server.                                                                                                            |
| `SMTP_PORT`                  | `587`                               | Ports 465 and 2465 are encrypted from the start. Other ports switch to encryption if the server offers it.                                                                                                       |
| `SMTP_USER`, `SMTP_PASSWORD` | (none)                              | The username and password for that server. Leave both out if it needs none.                                                                                                                                      |
| `SMTP_FROM`                  | required with `SMTP_HOST`           | The sender of those emails, such as `AwaitStep <noreply@example.com>`.                                                                                                                                           |
| `LOG_EMAIL_LINKS`            | (off)                               | Set to `1` to write sign-in and invite links to the container log, for an instance with no email service. Anyone who can read the log can use the links. Add a passkey after your first sign-in, then remove it. |

Set up Resend or your own mail server. If both are set, AwaitStep uses the mail server. The log says at startup which one it uses, and warns if the mail server doesn't work.

- **Other email services.** Most of them, such as Postmark, Mailgun and Amazon SES, give you a mail server address, a username and a password. Use those for the `SMTP_*` variables.
- **Encryption.** With a password set, AwaitStep only sends over an encrypted connection. If the server's certificate comes from your own authority, mount that authority's certificate in the container and set `NODE_EXTRA_CA_CERTS` to its path.
- **Blocked ports.** Many hosting companies block the usual mail ports: 25, 465 and 587. Ask your email service for another port, or use Resend, which needs only HTTPS.
- **Cloudflare Workers.** A mail server works on Docker and from source. [On Workers](./cloudflare-workers), use Resend.

With neither, AwaitStep sends no email. Failures and requests still reach the Inbox, and people you invite see the invite when they sign in with that address. You can't use email as a notification channel.

The sign-in page shows the email form when the API can deliver a link: with Resend, a mail server, or `LOG_EMAIL_LINKS=1`. A fresh install with no email service and no OAuth app signs in with `LOG_EMAIL_LINKS=1`. See [Sign in](./docker-compose#sign-in).

### OAuth

All fields for a provider are needed if any are set.

| Variable               | Description                    |
| ---------------------- | ------------------------------ |
| `GITHUB_CLIENT_ID`     | GitHub OAuth app client ID     |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth app client secret |
| `GOOGLE_CLIENT_ID`     | Google OAuth client ID         |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret     |

To create a GitHub OAuth app: **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**. Set the callback URL to `<BETTER_AUTH_URL>/api/auth/callback/github`.

To create a Google OAuth client: **Google Cloud Console → APIs & Services → Credentials → Create credentials → OAuth client ID**. Set the redirect URI to `<BETTER_AUTH_URL>/api/auth/callback/google`.

The sign-in page shows a GitHub or Google button when that provider's client ID is set. Set its secret too, or signing in with it fails.

## Notifications

| Variable                     | Default | Description                                                                                                                                                                                                                                       |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOTIFICATION_PRIVATE_HOSTS` | (none)  | Hosts on your own network that a [notification channel's](../monitoring/notification-channels.md) webhook may reach, separated by commas: `ntfy.lan` for any port, `ntfy.lan:8080` for one. Unset, every private address is refused. Docker only. |

## Instance owner

| Variable               | Default | Description                                                                                                                                                                                                                                                                                      |
| ---------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `INSTANCE_OWNER_EMAIL` | (unset) | Comma-separated addresses that become instance owners when they sign in with that address verified. When unset, the first account to sign in becomes the owner, until the first-run setup is done. Set it before the first sign-in on a public address, or to get back in if you lose the owner. |

Instance owners change the instance's rules in the dashboard, under the account menu → **Instance settings**. See [Instance settings](./instance-settings).

## Cloudflare sign-in

These add a **Setup with Cloudflare.com** button to **Connections → Add account**. Without them, people connect an account with an API token. See [Cloudflare connection](./cloudflare-connection).

| Variable                         | Default                                                                         | Description                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_OAUTH_CLIENT_ID`     | (none)                                                                          | The client ID of an OAuth client you created in Cloudflare.                                                     |
| `CLOUDFLARE_OAUTH_CLIENT_SECRET` | (none)                                                                          | Its secret. Both are needed, and so is `BETTER_AUTH_URL` (or `WEB_URL`): without an address, the button is off. |
| `CLOUDFLARE_OAUTH_REDIRECT_URI`  | `<BETTER_AUTH_URL origin>/api/oauth/cloudflare/callback`                        | The callback registered on the client.                                                                          |
| `CLOUDFLARE_OAUTH_SCOPES`        | the five scopes in [Cloudflare connection](./cloudflare-connection#permissions) | Space- or comma-separated scopes to request. The client must allow every one.                                   |

Create the Cloudflare OAuth client with both the `authorization_code` and `refresh_token` grants. Without the second, Cloudflare returns no refresh token.

## Image storage

Uploaded profile photos and organization logos. By default the database keeps them; set `IMAGE_STORE=s3` to keep them in any S3-compatible bucket (Cloudflare R2, Amazon S3, Google Cloud Storage in S3 mode, MinIO). The bucket stays private: AwaitStep serves every image itself, at `/api/images/<id>`.

| Variable               | Default | Description                                                                                                |
| ---------------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `IMAGE_STORE`          | `db`    | `db` keeps images in the database; `s3` keeps them in the bucket below. Any other value stops startup.     |
| `S3_ENDPOINT`          | (none)  | With `s3`: the service's URL, e.g. `http://minio:9000` or `https://<account-id>.r2.cloudflarestorage.com`. |
| `S3_BUCKET`            | (none)  | With `s3`: the bucket name. Create it first.                                                               |
| `S3_ACCESS_KEY_ID`     | (none)  | With `s3`: an access key that can read, write and delete in the bucket.                                    |
| `S3_SECRET_ACCESS_KEY` | (none)  | With `s3`: its secret.                                                                                     |
| `S3_REGION`            | `auto`  | The bucket's region (`auto` suits R2 and MinIO).                                                           |

With `IMAGE_STORE=s3`, a missing `S3_*` setting stops startup. Images already stored are not moved when you switch stores.

## Application

| Variable              | Default                                                                                     | Description                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_NAME`            | (none)                                                                                      | The name in emails and in the `package.json` of each deploy. Unset, emails say `AwaitStep` and the package is `awaitstep-worker`. It does not name Workers.                  |
| `REGISTRY_URL`        | the public registry (`https://raw.githubusercontent.com/awaitstep/awaitstep/main/registry`) | URL of a custom node registry. Omit it to use the default. An instance owner can override it in Instance settings → Features (https only).                                   |
| `WORKFLOW_NODE_LIMIT` | `100`                                                                                       | The most nodes a workflow or function may have, from 50 to 300. A value outside that range stops startup. An instance owner can override it in Instance settings → Features. |
| `NODE_ENV`            | `production`                                                                                | Set by the image. AwaitStep does not read it.                                                                                                                                |
| `RUN_RETENTION_DAYS`  | `90`                                                                                        | Days a finished run and its steps are kept. Older ones are deleted hourly, a batch at a time; runs still going are never deleted. `0` keeps every run for good.              |

## Test sessions

A test session is a short-lived Worker started with **Test workflow** on the canvas, with a time limit and a count limit. Defaults apply when a variable is unset or is not a number. For the three time limits, `0` or a negative value also gets the default, and any other value is moved into the allowed range. For the three counts, a negative value gets the default. A positive one is rounded and moved into the range, to at least 1. `0` turns test sessions off for everyone.

| Variable                             | Default | Allowed   | Description                                                                         |
| ------------------------------------ | ------- | --------- | ----------------------------------------------------------------------------------- |
| `ENABLE_TEST_SESSIONS`               | on      |           | `false`, `0`, `no`, `off` or `disabled`, in any case, stops all new sessions.       |
| `TEST_SESSION_IDLE_MINUTES`          | `5`     | 1 – 60    | Minutes without activity before a session is stopped.                               |
| `TEST_SESSION_MAX_MINUTES`           | `30`    | 5 – 480   | The longest a session may live.                                                     |
| `TEST_SESSION_START_TIMEOUT_MINUTES` | `2`     | 0.5 – 30  | How long a session may take to start.                                               |
| `TEST_SESSION_MAX_PER_USER`          | `1`     | 0 – 10    | Sessions one person may hold at once. `0` stops all new sessions, for everyone.     |
| `TEST_SESSION_MAX_TOTAL`             | `5`     | 0 – 50    | Sessions everyone may hold at once. `0` stops all new sessions.                     |
| `TEST_SESSION_MAX_PER_PROJECT`       | `50`    | 0 – 10000 | Sessions one project may start in 24 hours. `0` stops all new sessions, everywhere. |

On Cloudflare Workers, test sessions and deploys share the containers `CF_CONTAINER_MAX_INSTANCES` allows, and sessions leave one for a deploy: `TEST_SESSION_MAX_TOTAL` is held to one less than that number.

## Local dev routes

| Variable           | Default | Description                                                                                                                                                                                                                                                                                               |
| ------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ENABLE_LOCAL_DEV` | (off)   | Set to `true` to add the API routes `/api/workflows/<id>/local-dev/*` (start, stop, trigger, logs). They run the workflow on the server with `wrangler dev`, inside the container. The dashboard does not use them: to test from the canvas, use a test session. Only the exact value `true` turns it on. |

## Network

| Variable                   | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRUSTED_PROXY_SECRET`     | (none)  | Shared with your reverse proxy, which sends it as `X-AwaitStep-Proxy` to prove it may name the client. At least 32 characters. Generate it with `openssl rand -hex 32`. The install script sets it. Without it, every user behind a proxy shares the proxy's rate limits. See [Visitor addresses](./visitor-addresses).                                                                                                                                                                                             |
| `TRUSTED_PROXIES`          | (none)  | Managed platforms only: comma-separated address ranges (CIDR) of a load balancer that cannot add headers; `X-Forwarded-For` is read from those connections. Never include loopback or AwaitStep's own network. A malformed entry stops startup.                                                                                                                                                                                                                                                                     |
| `TRUSTED_PROXY_HOPS`       | (none)  | Platforms that publish no address ranges (Railway, Render): the number of proxies that append to `X-Forwarded-For`, usually `1`. The client is the entry that many places from the right. Set it only when the platform's proxy is the only way to reach the service. A value outside 1–10, or both this and `TRUSTED_PROXIES`, stops startup. See [Visitor addresses](./visitor-addresses#managed-platforms-trusted-proxy-hops-or-trusted-proxies).                                                                |
| `TRUSTED_CLIENT_IP_HEADER` | (none)  | A CDN in front of a proxy that cannot resolve the client itself: the header the proxy forwards from the CDN: `CF-Connecting-IP`, for Cloudflare. Read only when the request proved itself with `TRUSTED_PROXY_SECRET` (startup warns if that is unset) and the proxy named no client in `X-AwaitStep-Client`. It comes before `X-Real-IP` and `X-Forwarded-For`. Only set it when the CDN is the only way to the proxy. Any other value stops startup. See [Visitor addresses](./visitor-addresses#a-cdn-in-front). |

Deploys run `npx` and `npm`, which follow the container's `npm_config_*`, `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` and `NODE_EXTRA_CA_CERTS` variables. Set them in `.env` if the container reaches the internet through a proxy or a private npm registry.

## Development only

These are read by the development server (`pnpm dev`), not by the Docker image, so they do nothing in a Docker deployment.

| Variable                                           | Description                                                                                      |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `CORS_ORIGIN`                                      | Allowed browser origins for the dev API. The image uses `BETTER_AUTH_URL`.                       |
| `BETTERSTACK_SOURCE_TOKEN`, `BETTERSTACK_ENDPOINT` | Ship dev logs to Better Stack.                                                                   |
| `CLOUDFLARE_OAUTH_STUB`                            | Set to `0` to turn off the stand-in Cloudflare OAuth server the dev API offers without a client. |

## Complete .env example

```bash
# ── Security ─────────────────────────────────────────────────────────────────
TOKEN_ENCRYPTION_KEY=your_64_char_hex_string_here
BETTER_AUTH_SECRET=another_64_char_hex_string_here
TRUSTED_PROXY_SECRET=a_third_64_char_hex_string_here
# Behind Cloudflare, with a proxy that can't resolve the visitor (Coolify's Traefik)
# and only Cloudflare able to reach it (see Visitor Addresses):
# TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP
BETTER_AUTH_URL=https://workflows.example.com

# ── Database ──────────────────────────────────────────────────────────────────
# SQLite (default)
# PostgreSQL (uncomment and fill in to use)
# DATABASE_URL=postgresql://user:password@host:5432/awaitstep

# ── Image storage ─────────────────────────────────────────────────────────────
# The database keeps photos and logos (default). For a bucket instead:
# IMAGE_STORE=s3
# S3_ENDPOINT=http://minio:9000
# S3_BUCKET=awaitstep
# S3_ACCESS_KEY_ID=
# S3_SECRET_ACCESS_KEY=
# S3_REGION=auto

# ── Sign-in ───────────────────────────────────────────────────────────────────
# GITHUB_CLIENT_ID=
# GITHUB_CLIENT_SECRET=
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
# RESEND_API_KEY=
# RESEND_FROM_EMAIL=AwaitStep <noreply@example.com>
# Or your own mail server:
# SMTP_HOST=smtp.example.com
# SMTP_PORT=587
# SMTP_USER=
# SMTP_PASSWORD=
# SMTP_FROM=AwaitStep <noreply@example.com>
# No email service or OAuth app (private test instance only):
# LOG_EMAIL_LINKS=1

# ── Notification channels (optional) ──────────────────────────────────────────
# NOTIFICATION_PRIVATE_HOSTS=ntfy.lan:8080

# ── Cloudflare sign-in (optional) ─────────────────────────────────────────────
# CLOUDFLARE_OAUTH_CLIENT_ID=
# CLOUDFLARE_OAUTH_CLIENT_SECRET=

# ── Application ───────────────────────────────────────────────────────────────
# APP_NAME=AwaitStep
# REGISTRY_URL=https://your-custom-registry.example.com
# WORKFLOW_NODE_LIMIT=100
```

---
title: Cloudflare Workers
---

# Deploy on Cloudflare Workers

AwaitStep can run on your own Cloudflare account instead of a server: two Workers, a D1 database (or your PostgreSQL through Hyperdrive), and a container that deploys your workflows.

## What runs where

```mermaid
flowchart LR
  V[Visitor] --> WEB["Web Worker<br/>public address<br/>dashboard"]
  WEB -- "/api, service binding" --> API["API Worker<br/>no public address"]
  CRON["Cron trigger<br/>every minute"] --> API
  API --> DB[("D1: DB + INSTANCE_DB<br/>or PostgreSQL through Hyperdrive")]
  API -. "optional" .-> R2[("R2<br/>photos and logos")]
  API --> SB["Sandbox container<br/>wrangler deploys, test sessions"]
  SB --> CF["Your connected<br/>Cloudflare accounts"]
```

- **The web Worker** is the address people open. It serves the dashboard and passes `/api` to the API Worker over a [service binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/).
- **The API Worker** has no public address of its own (`workers_dev: false`). It holds the D1 database bindings and a **Sandbox** container, which runs `wrangler` to deploy workflows and runs test sessions. Each deploy and each test session gets a container of its own, started when it begins and stopped when it ends. Cloudflare runs at most `max_instances` of them at once, deploys and test sessions together.
- **A cron trigger** runs the API Worker every minute: it stops expired test sessions, and once an hour does maintenance (purges and expiry checks). Keep it in the config.
- **Images** (photos and logos) are kept in the database unless you set up R2 (below).
- **Visitor addresses** come from `CF-Connecting-IP`, which Cloudflare sets. `TRUSTED_PROXY_*` settings are for the Node image only.
- **Local-dev routes** are off on Workers.

## Requirements

- A Cloudflare account on the **Workers Paid** plan. D1 and Durable Objects run on Free, but the Sandbox container needs Paid.
- Node.js 22.23.4 or newer, and pnpm through Corepack (`corepack enable`).
- Docker running on the machine that deploys: `wrangler deploy` builds the Sandbox image from `apps/api/Dockerfile.sandbox`.
- A clone of the repository. Wrangler comes with it; run it as `pnpm --dir apps/api exec wrangler`.

## Install with the script

```bash
git clone -b dev https://github.com/awaitstep/awaitstep.git
cd awaitstep
pnpm install --frozen-lockfile
pnpm --dir apps/api exec wrangler login
./scripts/cf-install.sh
```

The script asks for a name prefix (default `awaitstep`), an optional custom domain, your email address (you become the instance owner when you sign in with it), Resend and OAuth settings, then:

1. finds or creates the D1 database named after the prefix;
2. writes `apps/api/wrangler.json` and `apps/web/wrangler.json` (gitignored; the committed `wrangler.jsonc` files are left alone);
3. builds, applies both migration tracks, and deploys both Workers;
4. on the first run, reads the web Worker's `workers.dev` address from wrangler's output (or asks for it) and deploys the API with it; a re-run reuses that address;
5. sets the secrets. `TOKEN_ENCRYPTION_KEY` and `BETTER_AUTH_SECRET` are generated once and never replaced on a re-run.

It ends by printing the address and the follow-up commands with your prefix. To update later, `git pull` and run it again.

## Deploy from GitHub Actions

`.github/workflows/deploy-cf.yml` deploys from a fork of the repository. Run it from **Actions → Deploy to Cloudflare Workers → Run workflow**, with the target `all`, `api` or `web`. It also runs when `promote-release.yml` promotes a beta to a stable release. A promotion, on its Monday schedule or run by hand, deploys only if the variable `CF_DEPLOY_ENABLED` is `true`; running Deploy to Cloudflare Workers directly deploys regardless of the switch. One deploy runs at a time.

The workflow:

1. checks the settings below and stops with a list of what is missing;
2. writes the `wrangler.json` files from them (`scripts/patch-wrangler-config.mjs`);
3. builds the packages and the node registry (`pnpm nodes:build`);
4. with Hyperdrive: checks its caching is off, opens the database tunnel if one is set, and migrates PostgreSQL. A failed migration stops the deploy;
5. builds the API Worker, applies the D1 migrations (`DB` and `INSTANCE_DB`), and deploys it;
6. sets the API Worker's secrets;
7. builds and deploys the web Worker.

### API token

Create a token from the **Edit Cloudflare Workers** template, scoped to your account, and make sure it has:

| Permission                        | When                                        |
| --------------------------------- | ------------------------------------------- |
| Account › Workers Scripts › Edit  | always                                      |
| Account › D1 › Edit               | with D1                                     |
| Account › Account Settings › Read | always                                      |
| Account › Hyperdrive › Read       | with `CF_HYPERDRIVE_ID`                     |
| Zone › Workers Routes › Edit      | with a custom domain or route, on that zone |

The deploy also ships the Sandbox container. If wrangler stops at the container step with a permission error, add the Containers permission it names to the token.

`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are for the workflow and wrangler only. They are not Worker secrets, and the token is never used for your workflows: people connect their own Cloudflare accounts on the [Connections](./cloudflare-connection) page. Inside the workflow, only the steps that run wrangler have the token in their environment; installing dependencies and building the Workers run without it.

### Secrets

Set these under **Settings → Secrets and variables → Actions → Secrets**:

| Secret                                                                             | Required                     | What it is                                                                                                         |
| ---------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `CLOUDFLARE_API_TOKEN`                                                             | yes                          | The token above                                                                                                    |
| `CLOUDFLARE_ACCOUNT_ID`                                                            | yes                          | Your account ID                                                                                                    |
| `CF_TOKEN_ENCRYPTION_KEY`                                                          | yes                          | `openssl rand -hex 32`. Encrypts stored credentials; set once, never change it                                     |
| `CF_BETTER_AUTH_SECRET`                                                            | yes                          | `openssl rand -hex 32`. Signs sessions                                                                             |
| `CF_INSTANCE_OWNER_EMAIL`                                                          | yes                          | Your email. You become the instance owner when you sign in with it; without it, the first account to sign up would |
| `CF_RESEND_API_KEY`                                                                | no                           | Sends sign-in links and invites by email                                                                           |
| `CF_RESEND_FROM_EMAIL`                                                             | with `CF_RESEND_API_KEY`     | The sender, on a domain you verified with Resend                                                                   |
| `CF_GITHUB_CLIENT_ID`, `CF_GITHUB_CLIENT_SECRET`                                   | no                           | GitHub sign-in                                                                                                     |
| `CF_GOOGLE_CLIENT_ID`, `CF_GOOGLE_CLIENT_SECRET`                                   | no                           | Google sign-in                                                                                                     |
| `CF_DATABASE_URL`                                                                  | with `CF_HYPERDRIVE_ID`      | The PostgreSQL URL migrations run against                                                                          |
| `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`                                   | with `CF_DB_TUNNEL_HOSTNAME` | An Access service token for the database tunnel                                                                    |
| `CF_IMAGE_STORE`                                                                   | no                           | `s3` keeps images in R2                                                                                            |
| `CF_S3_ENDPOINT`, `CF_S3_BUCKET`, `CF_S3_ACCESS_KEY_ID`, `CF_S3_SECRET_ACCESS_KEY` | with `CF_IMAGE_STORE=s3`     | `https://<account-id>.r2.cloudflarestorage.com`, the bucket, and an R2 token with read and write on it             |

`CF_TOKEN_ENCRYPTION_KEY`, `CF_BETTER_AUTH_SECRET` and the optional secrets are set on the Worker only when it doesn't have them yet. To change one later, use `wrangler secret put <NAME> --name <api-worker>`. `CORS_ORIGIN` and `INSTANCE_OWNER_EMAIL` are set on every deploy.

### Variables

Set these under **Variables**:

| Variable                     | Default                       | What it is                                                                                                                                                                       |
| ---------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CF_PUBLIC_URL`              | (required)                    | The address people open: the web Worker's, such as `https://awaitstep-web.<subdomain>.workers.dev`, or your domain. Sign-in links, OAuth callbacks and the allowed origin use it |
| `CF_D1_DATABASE_ID`          | (required without Hyperdrive) | The D1 database's ID, from `wrangler d1 create awaitstep`                                                                                                                        |
| `CF_HYPERDRIVE_ID`           | (none)                        | Use PostgreSQL through this Hyperdrive config instead of D1. See below                                                                                                           |
| `CF_DB_TUNNEL_HOSTNAME`      | (none)                        | A Cloudflare Tunnel hostname in front of PostgreSQL, for the migrations                                                                                                          |
| `CF_PLACEMENT_MODE`          | (none)                        | `smart` runs the API Worker near its database                                                                                                                                    |
| `CF_DEPLOY_ENABLED`          | (off)                         | `true` lets the release workflow deploy                                                                                                                                          |
| `CF_API_WORKER_NAME`         | `awaitstep-api`               |                                                                                                                                                                                  |
| `CF_WEB_WORKER_NAME`         | `awaitstep-web`               |                                                                                                                                                                                  |
| `CF_APP_NAME`                | `AwaitStep`                   | The app's name in emails                                                                                                                                                         |
| `CF_WEB_CUSTOM_DOMAIN`       | (none)                        | A custom domain for the web Worker, such as `app.example.com`                                                                                                                    |
| `CF_WEB_ROUTE`               | (none)                        | A route instead, such as `app.example.com/*`. Wins over `CF_WEB_CUSTOM_DOMAIN`                                                                                                   |
| `CF_WEB_ROUTE_ZONE`          | (none)                        | The zone for `CF_WEB_ROUTE`, such as `example.com`                                                                                                                               |
| `CF_CORS_ORIGIN`             | `CF_PUBLIC_URL`               | Allowed origins, comma-separated                                                                                                                                                 |
| `CF_CONTAINER_INSTANCE_TYPE` | `basic`                       | The size of each Sandbox container: `lite`, `basic`, or `standard-1` to `standard-4`                                                                                             |
| `CF_CONTAINER_MAX_INSTANCES` | `2`                           | How many Sandbox containers may run at once, deploys and test sessions together. Cloudflare refuses a start past it                                                              |
| `CF_SANDBOX_DEPLOY_TIMEOUT`  | `300`                         | Seconds a workflow deploy may take                                                                                                                                               |
| `CF_SANDBOX_SLEEP_AFTER`     | `5m`                          | How long a deploy's container may go unused before Cloudflare stops it. A test session's follows `TEST_SESSION_IDLE_MINUTES`                                                     |
| `CF_COMPATIBILITY_DATE`      | the committed one             |                                                                                                                                                                                  |
| `CF_REGISTRY_URL`            | the public registry           | A custom node registry                                                                                                                                                           |
| `CF_LOGS_PERSIST`            | `true`                        | Keep the two Workers' logs in the Cloudflare dashboard, where Cloudflare bills for them. `false` records them without keeping them                                               |
| `CF_TRACES_PERSIST`          | `true`                        | The same for traces                                                                                                                                                              |
| `CF_INVOCATION_LOGS`         | `false`                       | Record one log event per request the Workers answer                                                                                                                              |
| `CF_RUN_REPORT_URL`          | the value of `CF_PUBLIC_URL`  | Where deployed workflows tell AwaitStep that a run started or ended                                                                                                              |

`CF_API_WORKER_URL` is no longer read: the API Worker has no address. Set `CF_PUBLIC_URL` instead.

### Logs and what they cost

The API and web Workers keep their logs and traces in the Cloudflare dashboard for as long as your plan keeps them, and Cloudflare charges for what it keeps. They do not record one event per request. A kept trace records the URL of each request a Worker answers and each request it makes. Query strings are left out of logs and traces (`redact_query_string`), because sign-in links and OAuth codes travel in them. `CF_LOGS_PERSIST`, `CF_TRACES_PERSIST` and `CF_INVOCATION_LOGS` change both Workers' settings; the install script reads the same three from its environment.

That is the logging of AwaitStep's own Workers. The Workers it deploys for your workflows have their own default, which an instance owner can change under **Instance settings → Platform settings**. See [Instance settings](./instance-settings#platform-settings).

### Settings without a `CF_*` variable

The Worker also reads these. Set them by hand with `wrangler secret put <NAME> --name <api-worker>` (see [Environment variables](./environment-variables)):

- `LOG_EMAIL_LINKS=1`, to sign in on a new install without Resend or OAuth (below);
- `CLOUDFLARE_OAUTH_CLIENT_ID` and `CLOUDFLARE_OAUTH_CLIENT_SECRET`, for connecting Cloudflare accounts with OAuth ([Cloudflare connection](./cloudflare-connection));
- `WEB_URL`, `S3_REGION`;
- `ENABLE_TEST_SESSIONS` and the `TEST_SESSION_*` limits.

## PostgreSQL through Hyperdrive

Instead of D1, the API Worker can use your PostgreSQL through [Hyperdrive](https://developers.cloudflare.com/hyperdrive/):

1. Create the config with caching off. The app reads its own writes, and a cached read can be 60 seconds old:

   ```bash
   pnpm --dir apps/api exec wrangler hyperdrive create awaitstep \
     --connection-string "postgres://user:password@host:5432/awaitstep" --caching-disabled
   ```

2. Set `CF_HYPERDRIVE_ID` to its ID and `CF_DATABASE_URL` to a URL the workflow can migrate with. If the database is only reachable through a Cloudflare Tunnel, set `CF_DB_TUNNEL_HOSTNAME` and the Access service token, and point `CF_DATABASE_URL` at `127.0.0.1:5432`.

The workflow refuses to deploy if the Hyperdrive config caches.

## Images in R2

By default photos and logos are kept in the database. To keep them in R2, create a bucket and an R2 API token with read and write on it, then set `CF_IMAGE_STORE=s3` and the `CF_S3_*` secrets. The bucket stays private: AwaitStep serves the images itself.

## Custom domain

Set `CF_WEB_CUSTOM_DOMAIN` (or `CF_WEB_ROUTE` and `CF_WEB_ROUTE_ZONE`), set `CF_PUBLIC_URL` to `https://` and that domain, and deploy. The token needs **Zone › Workers Routes › Edit** on the zone.

## Sign in

- **Email links:** set `CF_RESEND_API_KEY` and `CF_RESEND_FROM_EMAIL`.
- **GitHub:** create an OAuth app with the callback `<CF_PUBLIC_URL>/api/auth/callback/github`, and set `CF_GITHUB_CLIENT_ID` and `CF_GITHUB_CLIENT_SECRET`.
- **Google:** add `<CF_PUBLIC_URL>/api/auth/callback/google` as an authorized redirect URI, and set `CF_GOOGLE_CLIENT_ID` and `CF_GOOGLE_CLIENT_SECRET`.

Without any of them, you can sign in on a new install with links printed to the Worker's log:

```bash
printf 1 | pnpm --dir apps/api exec wrangler secret put LOG_EMAIL_LINKS --name awaitstep-api
pnpm --dir apps/api exec wrangler tail awaitstep-api
```

Request a link on the sign-in page and open the `Magic link for` line's link. It works once and expires in 5 minutes. After you sign in, add a passkey under **Your account → Sessions and sign-in**. Then delete the secret (`wrangler secret delete LOG_EMAIL_LINKS --name awaitstep-api`): anyone who can read the log can sign in with these links.

Your first sign-in as the owner ends with **Set up this instance**, where you choose who may sign up and who may create organizations. You can change it later under the account menu → **Instance settings**. See [Instance settings](./instance-settings).

## Check it

```bash
curl https://<your-address>/api/health
# {"status":"ok","runtime":"workers"}
```

Useful commands, with your Worker and database names:

```bash
pnpm --dir apps/api exec wrangler tail awaitstep-api
pnpm --dir apps/api exec wrangler tail awaitstep-web
pnpm --dir apps/api exec wrangler d1 info awaitstep
pnpm --dir apps/api exec wrangler d1 migrations list DB --remote --config wrangler.json
```

## Rate limits on Workers

The API's rate limits are counted in memory, and every Worker isolate counts on its own, so they are loose here. Three limits that guard a cost are counted once for all isolates as well, through the [rate limiting bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) in `apps/api/wrangler.jsonc`:

| Binding                 | Counts                                           | A minute |
| ----------------------- | ------------------------------------------------ | -------- |
| `SIGN_IN_LIMIT`         | Requests for a sign-in link, by client address   | 5        |
| `SIGN_IN_ADDRESS_LIMIT` | Sign-in links one caller has mailed to one inbox | 2        |
| `RUN_REPORT_LIMIT`      | Run deliveries from one deployed workflow        | 3000     |

Each isolate also keeps two counts of its own. One caller has at most 3 links mailed to one inbox in 10 minutes, and one inbox is mailed at most 30 an hour, whoever asks. Cloudflare's bindings count over 10 or 60 seconds only, so the hourly count is not shared between isolates. For these counts only, `ama+x@acme.com` is the same inbox as `ama@acme.com`; they stay separate accounts.

Change a limit by editing its `simple.limit` and deploying again. Each `namespace_id` must be a number no other rate limit on the account uses. An install whose config has no such binding still runs, with the in-memory limit alone. Cloudflare counts these per location and may let a few requests past a limit.

For every other limit, add [Cloudflare rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/), at least on `/api/auth/passkey/verify-authentication`. Requests without `CF-Connecting-IP` (local `wrangler dev`, internal calls) share one limit.

## Troubleshooting

- **"Missing required configuration" in the workflow:** it lists each missing secret or variable.
- **Sign-in links or OAuth callbacks go to the wrong address:** `CF_PUBLIC_URL` must be the address people open, the web Worker's or your domain.
- **CORS or "origin not allowed" errors:** the API's `CORS_ORIGIN` follows `CF_CORS_ORIGIN`, or `CF_PUBLIC_URL`; fix the variable and redeploy.
- **`no such table: instance_settings`:** the `INSTANCE_DB` migrations were not applied. Run `pnpm --dir apps/api exec wrangler d1 migrations apply INSTANCE_DB --remote --config wrangler.json`.
- **Workflow deploys time out:** raise `CF_SANDBOX_DEPLOY_TIMEOUT`, or use a bigger `CF_CONTAINER_INSTANCE_TYPE`.
- **"No container could be started. The instance may be at its container limit: try again in a moment.":** as many Sandbox containers are running as `CF_CONTAINER_MAX_INSTANCES` allows. Wait for a deploy or a test session to end, or raise it.

## Known limits

- Every `/api` request body is capped at 1 MB.
- Most rate limits are per isolate (above).
- At most `CF_CONTAINER_MAX_INSTANCES` Sandbox containers run at once, deploys and test sessions together: 2 by default. It was 20 before, so an install that never set it now runs fewer. Test sessions leave one container for a deploy, so with 2 only one test session runs at a time, whatever `TEST_SESSION_MAX_TOTAL` says. A deploy or a test session past the limit is refused with "No container could be started" and works again once another ends. Raise the variable if several people deploy and test at the same time: each container is billed while it runs. With `1`, a running test session blocks every deploy until it ends. Nothing shares the containers out between people: one person's test session, or two deploys of theirs, can hold them while others wait.
- The first deploy can take several minutes while Cloudflare provisions the Sandbox image.

For running AwaitStep locally while you work on it, see [Local setup](../contributing/local-setup).

---
title: Railway
---

# Railway

[Railway](https://railway.com) runs the AwaitStep image as one service. Railway's edge sends visitors to port 3000, which serves the dashboard and `/api` together.

## 1. Create the service

In a Railway project, click **New → Docker Image** and enter:

```
ghcr.io/awaitstep/awaitstep:2.0.0-beta.0
```

Use a version tag. `latest` still points at v1.

## 2. Add a volume

Right-click the service, choose **Attach Volume**, and mount it at `/app/data`. The SQLite database and uploaded images live there. Without a volume, every deploy starts from an empty database.

A service with a volume has a few seconds of downtime on each deploy and runs one replica.

## 3. Set variables

Generate two keys on your machine:

```bash
openssl rand -hex 32   # TOKEN_ENCRYPTION_KEY
openssl rand -hex 32   # BETTER_AUTH_SECRET
```

Then, under the service's **Variables**, add:

```bash
TOKEN_ENCRYPTION_KEY=the-first-key
BETTER_AUTH_SECRET=the-second-key
BETTER_AUTH_URL=https://your-app.up.railway.app
API_PORT=8080
WEB_PORT=3000
TRUSTED_PROXY_HOPS=1
INSTANCE_OWNER_EMAIL=you@example.com

# Sign-in: Resend, an OAuth app, or LOG_EMAIL_LINKS=1 (see "Sign in" below)
# RESEND_API_KEY=
# RESEND_FROM_EMAIL=AwaitStep <noreply@example.com>
# GITHUB_CLIENT_ID=
# GITHUB_CLIENT_SECRET=
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
```

- `BETTER_AUTH_URL` is the address people open: the Railway domain from step 4, or your own domain. Sign-in links and OAuth callbacks use it.
- `API_PORT` keeps the API on 8080 if Railway sets `PORT`, and `WEB_PORT` is the port the domain points at.
- `INSTANCE_OWNER_EMAIL` makes you the instance owner when you sign in. Without it, the first account to sign up on the public address becomes the owner.

To use Railway's PostgreSQL instead of SQLite, add a PostgreSQL service to the project and set:

```bash
DATABASE_URL=${{Postgres.DATABASE_URL}}
```

That is the private address inside the project. The volume still holds uploaded images, unless you set up [S3 storage](../environment-variables).

## 4. Domain, port and health check

Under the service's **Settings**:

- **Networking → Generate Domain**, and set its port to `3000`. The image listens on 3000 and 8080, so pick 3000 if Railway asks.
- **Deploy → Healthcheck Path**: `/api/health`.

Put the domain into `BETTER_AUTH_URL` if it differs from what you entered, and redeploy.

## Sign in

Without Resend or an OAuth app, you can sign in on a new install with links printed to the log:

1. Add `LOG_EMAIL_LINKS=1` to the variables and redeploy.
2. Open your domain, enter the `INSTANCE_OWNER_EMAIL` address and click **Email me a sign-in link**.
3. In the service's **Logs**, find the line starting `Magic link for`, and open its link. It works once and expires in 5 minutes.
4. Remove `LOG_EMAIL_LINKS` and redeploy. Anyone who can read the logs can sign in with these links.

Then set who may sign up under the account menu → **Instance settings**. By default anyone who can open the address can sign up.

## Visitor addresses

AwaitStep rate-limits sign-ins and keeps addresses in the audit log. `TRUSTED_PROXY_HOPS=1` tells it to take the visitor's address from the last entry Railway's edge adds to `X-Forwarded-For`.

Check it: sign in from a phone on mobile data, then open **Audit log** in the organization sidebar. The sign-in should show your phone's public address. If every sign-in shows the same address, which can happen when Railway routes through its CDN, try `TRUSTED_PROXY_HOPS=2`.

Then check that a visitor can't pick their own address, with the six requests in [Reverse Proxy](../reverse-proxy#check-that-visitors-can-t-pick-their-own-address). The sixth must be refused. If it isn't with `2`, go back to `1`.

The setting trusts whoever connects to the service. Other services in the same Railway project can reach it directly on `*.railway.internal`, so don't run anything there you wouldn't trust to name its own address. Workflow code in test sessions runs on AwaitStep's own machine, and its requests are never counted this way. See [Reverse Proxy](../reverse-proxy#client-addresses-and-rate-limits).

## Upgrades and backups

- To upgrade, change the image tag and redeploy. Read [Upgrading](../upgrading) first.
- For data you care about, PostgreSQL is the simpler choice here: back it up as in [Database → Backups](../database#postgresql). A SQLite volume can't be copied with the Docker commands on that page.
- Keep `TOKEN_ENCRYPTION_KEY` somewhere safe. A restored database needs it to read stored credentials.

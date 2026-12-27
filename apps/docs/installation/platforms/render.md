---
title: Render
---

# Render

[Render](https://render.com) runs the AwaitStep image as a web service. Render sends visitors to one port, 3000, which serves the dashboard and `/api` together.

## 1. Create the web service

In the Render dashboard, click **New → Web Service → Existing Image** and enter:

```
ghcr.io/awaitstep/awaitstep:latest
```

::: warning Pick a paid instance type
A free instance has no disk, so its SQLite database is lost on every restart. It also sleeps after 15 minutes without visitors.
:::

**Check:** the service shows the image you entered. If it deploys before step 2 sets the keys, that deploy fails: AwaitStep will not start without them.

## 2. Set environment variables

Generate two keys on your machine:

```bash
openssl rand -hex 32   # TOKEN_ENCRYPTION_KEY
openssl rand -hex 32   # BETTER_AUTH_SECRET
```

Then, under **Environment**, add:

```bash
TOKEN_ENCRYPTION_KEY=the-first-key
BETTER_AUTH_SECRET=the-second-key
BETTER_AUTH_URL=https://your-service.onrender.com
PORT=3000
API_PORT=8080
TRUSTED_PROXY_HOPS=1
INSTANCE_OWNER_EMAIL=you@example.com

# Sign-in: Resend or a mail server (SMTP_*), an OAuth app, or LOG_EMAIL_LINKS=1 (see "Sign in" below)
# RESEND_API_KEY=
# RESEND_FROM_EMAIL=AwaitStep <noreply@example.com>
# GITHUB_CLIENT_ID=
# GITHUB_CLIENT_SECRET=
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
```

- `BETTER_AUTH_URL` is the address people open: the `onrender.com` address Render shows, or your own domain. Sign-in links and OAuth callbacks use it.
- `PORT=3000` is the port Render sends visitors to, and the dashboard's. `API_PORT=8080` keeps the API on its own port. Without it the API would read `PORT` too, and AwaitStep refuses to start.
- `INSTANCE_OWNER_EMAIL` makes you the instance owner when you sign in. Without it, the first account to sign up on the public address becomes the owner.

To use Render PostgreSQL, create the database in the same region and set `DATABASE_URL` to its **Internal Database URL**. A free Render database expires after 30 days.

**Check:** after Render redeploys, the service's **Logs** show `Web running on http://localhost:3000`.

## 3. Disk and health check

- **Disks → Add Disk**, mounted at `/app/data`. The SQLite database and uploaded images live there. A service with a disk runs one instance and has a few seconds of downtime on each deploy.
- **Settings → Health Check Path**: `/api/health`.

**Check:** `https://your-service.onrender.com/api/health` answers `{"status":"ok","runtime":"node"}`.

## Sign in

Render blocks the usual mail ports on free services. Use Resend there.

Without email or an OAuth app, you can sign in on a new install with links printed to the log:

1. Add `LOG_EMAIL_LINKS=1` to the environment and let Render redeploy.
2. Open your address, enter the `INSTANCE_OWNER_EMAIL` address and click **Email me a sign-in link**.
3. In the service's **Logs**, find the line starting `Magic link for`, and open its link. It works once and expires in 5 minutes.
4. Add a passkey under **Your account → Sessions and sign-in**. Remove `LOG_EMAIL_LINKS`. Anyone who can read the logs can sign in with these links.

Your first sign-in as the owner ends with **Set up this instance**, where you choose who may sign up and who may create organizations. You can change it later under the account menu → **Instance settings**. See [Instance settings](../instance-settings). By default anyone who can open the address can sign up.

## Visitor addresses

AwaitStep rate-limits sign-ins and keeps addresses in the audit log. Render adds the visitor's address to the end of the `X-Forwarded-For` header the visitor sent, so `TRUSTED_PROXY_HOPS=1` takes that last entry and ignores anything the visitor wrote before it.

**Check:** sign in from a phone on mobile data, then open **Audit log** in the organization sidebar. The sign-in should show your phone's public address. If every sign-in shows the same address, try `TRUSTED_PROXY_HOPS=2`.

Then check that a visitor can't pick their own address, with the six requests in [Visitor addresses](../visitor-addresses#check-that-visitors-can-t-pick-their-own-address). The sixth must be refused. If it isn't with `2`, go back to `1`.

The setting trusts whoever connects to the service. Your other Render services in the same region can reach it over the private network, so don't run anything there you wouldn't trust to name its own address. Workflow code in test sessions runs on AwaitStep's own machine, and its requests are never counted this way. See [Visitor addresses](../visitor-addresses#managed-platforms-trusted-proxy-hops-or-trusted-proxies).

## Upgrades and backups

- To upgrade, click **Manual Deploy → Deploy latest reference**, which pulls `latest` again. With a pinned tag, change the tag first. Read [Upgrading](../upgrading) first.
- Render snapshots disks daily and keeps them for 7 days; restore from the disk's settings. For PostgreSQL, see [Database → Backups](../database#backups).
- Keep `TOKEN_ENCRYPTION_KEY` somewhere safe. A restored database needs it to read stored credentials.

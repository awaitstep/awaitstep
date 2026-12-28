---
title: DigitalOcean
---

# DigitalOcean

There are two ways to run AwaitStep on DigitalOcean:

- **A Droplet** with Docker, set up with the install script. This is the full install: SQLite on the Droplet's disk, Caddy with a certificate, and each visitor's own address for rate limits.
- **App Platform**, with a Managed PostgreSQL database. App Platform has no volumes, and every visitor shares one rate limit (see below).

## Droplet

1. Create a Droplet from the **Docker** 1-Click App in the Marketplace, and point your domain at its address.

   **Check:** `dig +short workflows.example.com` prints the Droplet's address.

2. In **Networking → Firewalls**, allow only ports 22, 80 and 443 inbound.

   **Check:** the firewall lists those three inbound rules and is applied to the Droplet.

3. SSH in and run the install script in a new folder:

   ```bash
   ssh root@your-droplet-ip
   mkdir awaitstep && cd awaitstep
   curl -fsSL https://raw.githubusercontent.com/awaitstep/awaitstep/main/scripts/install.sh -o install.sh && bash install.sh
   ```

   Enter `https://` and your domain as the public URL, and answer `y` to **Manage SSL certificate with Caddy** (the default is No).

   Give your own email as the owner's address, so the instance is yours and not the first visitor's.

   **Check:** `docker compose ps` shows `healthy`, and `https://<your-domain>/api/health` answers `{"status":"ok","runtime":"node"}`.

Everything after that is the [Docker Compose](../docker-compose) page: signing in, checking visitor addresses, data and backups.

To use a Managed PostgreSQL database instead of SQLite, give the script its connection string (the **private network** one, from the database's **Connection Details**), and add the Droplet to the database's trusted sources.

## App Platform

### 1. Create the app

Click **Create → App Platform → Container image**, choose **GitHub Container Registry**, and enter:

- repository: `awaitstep/awaitstep`
- tag: `latest`

**Check:** the app shows the image you entered. If it deploys before step 4 sets the keys, that deploy fails: AwaitStep will not start without them.

### 2. Port and health check

In the component's settings:

- **HTTP port**: `3000`. It serves the dashboard and `/api` together.
- **Health check → HTTP path**: `/api/health`. Raise the timeout from the 1-second default to 5 seconds.

**Check:** the component's settings show HTTP port `3000` and health check path `/api/health`.

### 3. Database

::: warning No volumes on App Platform
App Platform keeps no files between deploys, so SQLite would lose everything each time.
:::

Create a **Managed PostgreSQL** database, attach it to the app, and set `DATABASE_URL` to `${db.DATABASE_URL}` (with your database component's name in place of `db`). Uploaded images then live in the database too.

**Check:** the database is listed as a component of the app.

### 4. Environment variables

Generate two keys on your machine:

```bash
openssl rand -hex 32   # TOKEN_ENCRYPTION_KEY
openssl rand -hex 32   # BETTER_AUTH_SECRET
```

Add them to the component's environment variables, encrypted, along with:

```bash
DATABASE_URL=${db.DATABASE_URL}
BETTER_AUTH_URL=https://your-app.ondigitalocean.app
API_PORT=8080
INSTANCE_OWNER_EMAIL=you@example.com

# Sign-in: Resend or a mail server (SMTP_*), an OAuth app, or LOG_EMAIL_LINKS=1 (see "Sign in" below)
# RESEND_API_KEY=
# RESEND_FROM_EMAIL=AwaitStep <noreply@example.com>
# GITHUB_CLIENT_ID=
# GITHUB_CLIENT_SECRET=
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
```

- `BETTER_AUTH_URL` is the app's address, or your own domain. Sign-in links and OAuth callbacks use it.
- App Platform sets `PORT` to the HTTP port, 3000. `API_PORT=8080` keeps the API on its own port. Without it the API would read `PORT` too, and AwaitStep refuses to start.
- `INSTANCE_OWNER_EMAIL` makes you the instance owner when you sign in. Without it, the first account to sign up on the public address becomes the owner.

**Check:** after the deploy, **Runtime Logs** show `Web running on http://localhost:3000`, and `https://your-app.ondigitalocean.app/api/health` answers `{"status":"ok","runtime":"node"}`.

### Sign in

Without email or an OAuth app, you can sign in on a new install with links printed to the log:

1. Add `LOG_EMAIL_LINKS=1` and redeploy.
2. Open the app, enter the `INSTANCE_OWNER_EMAIL` address and click **Email me a sign-in link**.
3. In the app's **Runtime Logs**, find the line starting `Magic link for`, and open its link. It works once and expires in 5 minutes.
4. Add a passkey under **Your account → Sessions and sign-in**. Remove `LOG_EMAIL_LINKS` and redeploy. Anyone who can read the logs can sign in with these links.

Your first sign-in as the owner ends with **Set up this instance**, where you choose who may sign up and who may create organizations. You can change it later under the account menu → **Instance settings**. See [Instance settings](../instance-settings). By default anyone who can open the address can sign up.

### Visitor addresses

App Platform puts its own ingress server's address in `X-Forwarded-For`, not the visitor's. DigitalOcean doesn't say whether a visitor can forge the header it uses for the visitor's address. So AwaitStep can't tell visitors apart here: all of them share one sign-in rate limit, and the audit log shows DigitalOcean's address. Leave `TRUSTED_PROXY_HOPS` and `TRUSTED_PROXIES` unset; the warning about forwarded addresses in the log is expected. If per-visitor limits matter to you, use a Droplet.

### Upgrades and backups

- To upgrade, run `doctl apps create-deployment <app-id>`, which pulls `latest` again; a restart doesn't. With a pinned tag, change the tag and deploy instead. Read [Upgrading](../upgrading) first.
- Managed PostgreSQL takes daily backups. See also [Database → Backups](../database#backups).
- Keep `TOKEN_ENCRYPTION_KEY` somewhere safe. A restored database needs it to read stored credentials.

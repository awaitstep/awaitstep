---
title: From source
---

# From source

AwaitStep can run straight from a checkout of the repository on a Linux server, with no Docker: one Node.js process serves the dashboard and `/api` on port 3000. A process manager such as systemd keeps it running.

## Prerequisites

- Node.js 22.23.4 or newer
- pnpm, through Corepack: `corepack enable`
- git, and the build tools `better-sqlite3` needs if no prebuilt binary fits your system (`build-essential` and `python3` on Debian or Ubuntu)

## 1. Build

```bash
sudo mkdir -p /opt/awaitstep && sudo chown "$USER" /opt/awaitstep
git clone -b dev https://github.com/awaitstep/awaitstep.git /opt/awaitstep
cd /opt/awaitstep
pnpm install --frozen-lockfile
pnpm build
```

**Check:** `ls apps/api/dist/entry/serve.js` lists the file.

## 2. Configure

Create `/opt/awaitstep/.env`:

```bash
# Each from: openssl rand -hex 32
TOKEN_ENCRYPTION_KEY=
BETTER_AUTH_SECRET=
BETTER_AUTH_URL=https://workflows.example.com
DATA_DIR=/var/lib/awaitstep
INSTANCE_OWNER_EMAIL=you@example.com

# Sign-in: Resend or a mail server (SMTP_*), an OAuth app, or LOG_EMAIL_LINKS=1 for the first sign-in
# RESEND_API_KEY=
# RESEND_FROM_EMAIL=AwaitStep <noreply@example.com>
# LOG_EMAIL_LINKS=1
```

Then pick the database:

::: code-group

```bash [SQLite (default)]
# .env: leave DATABASE_URL out. The database is a file in DATA_DIR.
```

```bash [PostgreSQL]
# .env
DATABASE_URL=postgresql://user:password@localhost:5432/awaitstep
```

:::

Fill in the two keys, and keep the file readable by its owner only: `chmod 600 .env`.

::: warning Comments on their own lines
systemd (step 4) reads a comment after a value as part of the value.
:::

- `DATA_DIR` holds the SQLite database. It defaults to `/app/data`, the image's path, so set it here. A normal user can't create a folder under `/var/lib`, so make it before step 3:

  ```bash
  sudo mkdir -p /var/lib/awaitstep && sudo chown "$USER" /var/lib/awaitstep
  ```

- `BETTER_AUTH_URL` is the address people open. Sign-in links and OAuth callbacks use it.
- `INSTANCE_OWNER_EMAIL` makes you the instance owner when you sign in. Without it, the first account to sign in becomes the owner.

Every variable is on the [Environment variables](./environment-variables) page.

**Check:** this prints `2`, one for each 64-character key:

```bash
grep -cE '^(TOKEN_ENCRYPTION_KEY|BETTER_AUTH_SECRET)=[0-9a-f]{64}$' .env
```

## 3. Try it

```bash
pnpm start
```

`pnpm start` runs `node apps/api/dist/entry/serve.js` with `NODE_ENV=production`, reading `.env`. Variables already set in the environment win over the file.

**Check:** in another terminal, this answers `{"status":"ok","runtime":"node"}`:

```bash
curl http://localhost:3000/api/health
```

Stop it with Ctrl-C.

## 4. Run it with systemd

Create a user for it and give it the data folder, with the database files step 3 made:

```bash
sudo useradd --system --home /var/lib/awaitstep --shell /usr/sbin/nologin awaitstep
sudo chown -R awaitstep: /var/lib/awaitstep
```

Then write `/etc/systemd/system/awaitstep.service`. `ExecStart` needs the full path of `node`, which `command -v node` prints:

```ini
[Unit]
Description=AwaitStep
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=awaitstep
WorkingDirectory=/opt/awaitstep
Environment=NODE_ENV=production
EnvironmentFile=/opt/awaitstep/.env
ExecStart=/usr/bin/node apps/api/dist/entry/serve.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now awaitstep
journalctl -u awaitstep -f
```

systemd reads `.env` itself, as root, before it starts AwaitStep as `awaitstep`, so the file can stay yours with mode 600.

**Check:** `systemctl is-active awaitstep` prints `active`, and `curl http://localhost:3000/api/health` answers as in step 3.

## 5. Put it behind a proxy

AwaitStep listens on 3000 and 8080 on every interface. Put a reverse proxy with TLS in front of port 3000, and firewall both ports from the outside. Have the proxy prove itself with `TRUSTED_PROXY_SECRET`, so rate limits see each visitor's address. See [Reverse proxy](./reverse-proxy) and [Visitor addresses](./visitor-addresses).

**Check:** `https://workflows.example.com/api/health` answers from outside, and neither `http://<server-ip>:3000` nor `http://<server-ip>:8080` answers.

## Sign in

Without email or an OAuth app, set `LOG_EMAIL_LINKS=1`, restart, and request a sign-in link with the `INSTANCE_OWNER_EMAIL` address. The link is in the log: `journalctl -u awaitstep | grep "Magic link"`. It works once and expires in 5 minutes.

::: warning Remove LOG_EMAIL_LINKS afterwards
After your first sign-in, add a passkey under **Your account → Sessions and sign-in**. Then remove the setting and restart. Anyone who can read the log can sign in with these links.
:::

Your first sign-in as the owner ends with **Set up this instance**, where you choose who may sign up and who may create organizations. You can change it later under the account menu → **Instance settings**. See [Instance settings](./instance-settings).

## Upgrading

Back up first ([Database → Backups](./database#backups)), read [Upgrading](./upgrading), then:

```bash
cd /opt/awaitstep
git pull
pnpm install --frozen-lockfile
pnpm build
sudo systemctl restart awaitstep
```

Migrations run at startup.

## Backups

The SQLite database is three files in `DATA_DIR`: `awaitstep.db`, `awaitstep.db-wal` and `awaitstep.db-shm`. Stop AwaitStep, copy all three, and start it again:

```bash
sudo systemctl stop awaitstep
sudo tar czf awaitstep-$(date +%F).tgz -C /var/lib/awaitstep .
sudo systemctl start awaitstep
```

Keep `.env` somewhere safe, but not next to the archives: a restored database needs its `TOKEN_ENCRYPTION_KEY` to read stored credentials, and anyone with both can read them.

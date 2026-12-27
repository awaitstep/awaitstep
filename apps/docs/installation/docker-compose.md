---
title: Docker Compose
---

# Docker Compose

## Install script (recommended)

The fastest way to get started is the install script. It writes the files, generates the secrets and starts the containers:

```bash
mkdir awaitstep && cd awaitstep
curl -fsSL https://raw.githubusercontent.com/awaitstep/awaitstep/main/scripts/install.sh -o install.sh && bash install.sh
```

The script creates no folder. It writes `.env`, `Caddyfile` and `docker-compose.yml` into the folder you run it from, so make one first, as above.

It asks for:

- the owner's email address, written to `.env` as `INSTANCE_OWNER_EMAIL`: that account owns the instance;
- the public URL people will type, such as `http://localhost:8080` or `https://workflows.example.com`;
- for a domain, whether Caddy should manage an SSL certificate (the default is No, below);
- for `localhost` or an IP address, the port;
- a Postgres URL, or nothing for SQLite;
- a Resend API key, and GitHub and Google OAuth credentials, all optional.

To send email through your own mail server instead, add its [settings](./environment-variables#email) to `.env` after the install.

When it finishes, AwaitStep is at the URL you entered.

What the script sets up depends on the URL and the certificate answer:

| You enter                         | Caddy serves                                                                                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A domain, and **y** to SSL        | HTTPS on ports 80 and 443, with a Let's Encrypt certificate.                                                                                                   |
| A domain, and **N** (the default) | Plain HTTP on port 80, trusting Cloudflare's addresses. Use it only behind Cloudflare's proxy: see [Visitor addresses](./visitor-addresses#behind-cloudflare). |
| `localhost` or an IP address      | Plain HTTP on the port you pick.                                                                                                                               |

Sign in with the owner's email address to own the instance. Until that account signs in with the address verified, the instance has no owner and the dashboard says so. To change the address, edit `INSTANCE_OWNER_EMAIL` in `.env` and run `docker compose up -d`. See [Instance settings](./instance-settings#who-owns-the-instance).

**Check:** `docker compose ps` shows `healthy` in the `STATUS` column within a minute.

:::warning
Run the script in a new, empty folder. It stops if `.env`, `docker-compose.yml` or `Caddyfile` is already there: new secrets, including a new `TOKEN_ENCRYPTION_KEY`, would leave stored credentials unreadable. To start over on purpose, move those files away first.
:::

## Manual setup

If you prefer to set things up yourself, follow the steps below. You need Docker Compose 2.23.1 or newer, for the `configs: content:` block below.

### 1. Create a directory

```bash
mkdir awaitstep && cd awaitstep
```

### 2. Write docker-compose.yml

```yaml
services:
  awaitstep:
    image: ghcr.io/awaitstep/awaitstep:latest
    restart: unless-stopped
    expose:
      - '8080'
      - '3000'
    env_file:
      - .env
    volumes:
      - awaitstep-data:/app/data
    healthcheck:
      test: ['CMD', 'curl', '-fsS', 'http://localhost:8080/api/health']
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s

  # Optional: keep photos and logos in a MinIO bucket instead of the
  # database. Uncomment, then in the MinIO console (port 9001) create the
  # `awaitstep` bucket and an access key limited to it; put that key (not
  # the root user) in .env as S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY, with
  # IMAGE_STORE=s3. Pin the image to a RELEASE.* tag rather than latest.
  # minio:
  #   image: minio/minio:latest
  #   restart: unless-stopped
  #   command: server /data --console-address ':9001'
  #   environment:
  #     MINIO_ROOT_USER: ${MINIO_ROOT_USER}
  #     MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD}
  #   volumes:
  #     - minio-data:/data

  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    # The same TRUSTED_PROXY_SECRET as AwaitStep's .env: Caddy proves with it
    # that it may name the client. Without it every user shares Caddy's limits.
    environment:
      TRUSTED_PROXY_SECRET: ${TRUSTED_PROXY_SECRET}
    ports:
      - '8080:80'
    configs:
      - source: caddyfile
        target: /etc/caddy/Caddyfile

configs:
  caddyfile:
    content: |
      :80 {
        handle /api/* {
          reverse_proxy awaitstep:8080 {
            header_up X-AwaitStep-Proxy {$$TRUSTED_PROXY_SECRET}
            header_up X-AwaitStep-Client {client_ip}
          }
        }
        handle {
          reverse_proxy awaitstep:3000 {
            header_up X-AwaitStep-Proxy {$$TRUSTED_PROXY_SECRET}
            header_up X-AwaitStep-Client {client_ip}
          }
        }
      }

volumes:
  awaitstep-data:
  # minio-data:
```

The `latest` image is the production channel. To follow the beta or alpha builds instead, use `ghcr.io/awaitstep/awaitstep:beta` or `:alpha`; see [Choosing a version](./upgrading#choosing-a-version) and [Verifying an image](./upgrading#verifying-an-image).

AwaitStep serves the API on port `8080` and the web UI on port `3000`. Caddy sends `/api/*` to the API and everything else to the web UI, so people only use one address.

To serve on another port, change the left side of `'8080:80'`, and set `BETTER_AUTH_URL` in `.env` to the new address, such as `http://localhost:9000`. Sign-in only accepts requests from that address. Which variable moves which port is on [Environment variables](./environment-variables#address-and-ports).

The healthcheck runs `curl` inside the AwaitStep container, so `docker compose ps` shows when it is ready.

:::tip
To test a workflow from the canvas, click **Test workflow**. It starts a test session and needs no extra setting. See [Environment variables](./environment-variables#test-sessions) for its limits.
:::

### 3. Write .env

```bash
# Security
TOKEN_ENCRYPTION_KEY=your-first-generated-key
BETTER_AUTH_SECRET=your-second-generated-key
# Shared with Caddy: proves it may name the client (see Reverse Proxy)
TRUSTED_PROXY_SECRET=your-third-generated-key
# The address people type in the browser
BETTER_AUTH_URL=http://localhost:8080
# Owns the instance (see Instance Settings). Set it before anyone signs in.
INSTANCE_OWNER_EMAIL=you@example.com

# Sign-in. With no email service and no OAuth app, this puts the sign-in
# link in the container log instead of an email (see "Sign in" below).
# LOG_EMAIL_LINKS=1

# Photos and logos: the database keeps them (default). With the MinIO service:
# MINIO_ROOT_USER=minio-admin
# MINIO_ROOT_PASSWORD=a-long-random-password
# IMAGE_STORE=s3
# S3_ENDPOINT=http://minio:9000
# S3_BUCKET=awaitstep
# S3_ACCESS_KEY_ID=the-bucket-key-from-the-console
# S3_SECRET_ACCESS_KEY=its-secret

# Auth: set Resend, a mail server (SMTP_HOST and the rest) or an OAuth app (or the two lines above)
# GITHUB_CLIENT_ID=
# GITHUB_CLIENT_SECRET=
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
# RESEND_API_KEY=
```

Then pick the database:

::: code-group

```bash [SQLite (default)]
# .env: leave DATABASE_URL out. The database is a file in the awaitstep-data volume.
```

```bash [PostgreSQL]
# .env
DATABASE_URL=postgresql://user:password@host:5432/awaitstep
```

:::

See [Environment variables](./environment-variables) for every setting, and [Database](./database) for the choice.

### 4. Generate secrets

```bash
openssl rand -hex 32   # use output for TOKEN_ENCRYPTION_KEY
openssl rand -hex 32   # use output for BETTER_AUTH_SECRET
openssl rand -hex 32   # use output for TRUSTED_PROXY_SECRET
```

Paste each value into `.env`.

**Check:** this prints `3`, one for each 64-character key:

```bash
grep -cE '^(TOKEN_ENCRYPTION_KEY|BETTER_AUTH_SECRET|TRUSTED_PROXY_SECRET)=[0-9a-f]{64}$' .env
```

### 5. Start

```bash
docker compose up -d
```

**Check:** the `STATUS` column shows `healthy` within a minute:

```bash
docker compose ps
```

If it doesn't, read the log:

```bash
docker compose logs -f awaitstep
```

Open `http://localhost:8080` once the container is healthy.

## Sign in

AwaitStep has no passwords. Sign in with an email link, GitHub or Google, and set up at least one of them in `.env`.

::: warning Anyone who can reach it can sign up
Anyone who can reach the instance can sign up and create an organization. If it is not meant for everyone, keep it on a private network, or put it behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/), a firewall or a VPN.
:::

With no email service and no OAuth app, you can still sign in on a new install. Set `LOG_EMAIL_LINKS=1` in `.env`, then run `docker compose up -d` to apply it. Then:

1. Open `http://localhost:8080`, enter your email and click **Email me a sign-in link**.

   ![The sign-in page with its email field and the Email me a sign-in link button](/images/installation/sign-in.png)

2. Print the link from the log:

   ```bash
   docker compose logs awaitstep | grep "Magic link"
   ```

3. Open the link in your browser. It works once and expires in 5 minutes.

::: warning Logged links are for a private test instance
Anyone who can read the container log can sign in with these links. Set up email or OAuth for anything shared. After your first sign-in, add a passkey under **Your account → Sessions and sign-in**. Then remove `LOG_EMAIL_LINKS` from `.env` and run `docker compose up -d` again.
:::

Your first sign-in as the owner ends with **Set up this instance**, where you choose who may sign up and who may create organizations. You can change it later under the account menu → **Instance settings**. See [Instance settings](./instance-settings).

## Check the client address

Caddy tells AwaitStep each visitor's address, and AwaitStep keeps it in the audit log and uses it for rate limits.

**Check:** sign in from another network, such as a phone on mobile data, then open **Audit log** in the organization sidebar. The sign-in shows your public address, not an address starting `172.` and not a Cloudflare address. The audit log hides the last part: an IPv4 address shows as `203.0.113.x`, an IPv6 one as its first three groups and `::x`, such as `2001:db8:85a3::x`. Then run the [forge check](./visitor-addresses#check-that-visitors-can-t-pick-their-own-address).

::: info Docker Desktop and IPv6
On Docker Desktop (macOS and Windows), published ports go through Docker's own proxy. Caddy then sees the Docker network gateway (`172.x.0.1`) instead of the visitor's address, and so do the audit log and the rate limits. That is Docker Desktop, not an AwaitStep setting. On a Linux server, IPv4 visitors normally keep their real address. For IPv6, see [Visitor addresses](./visitor-addresses#ipv6).
:::

## Data persistence

All application data, the SQLite database and any local files, is stored in a Docker volume mounted at `/app/data`. Compose names it after the folder you run it from, with `_awaitstep-data` added, so in a folder called `awaitstep` it is `awaitstep_awaitstep-data`. Find yours with:

```bash
docker volume ls | grep awaitstep-data
```

As long as the volume exists, your data survives container restarts and image upgrades.

:::warning
`docker compose down -v` deletes the volume, and the SQLite database with it. Use `docker compose down` without `-v` to stop and remove the containers and keep your data. See [Database](./database#backups) to back up.
:::

:::warning
Never mount a host directory that the Docker user cannot write to. If AwaitStep cannot write to `/app/data`, it will fail to start.
:::

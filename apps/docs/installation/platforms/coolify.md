---
title: Coolify
---

# Coolify

[Coolify](https://coolify.io) runs AwaitStep from a Docker Compose file, behind Coolify's own Traefik proxy. AwaitStep needs one port, 3000, which serves the dashboard and `/api` together. No second proxy is needed.

## 1. Create the resource

In Coolify, click **New Resource → Docker Compose Empty** and paste:

```yaml
services:
  awaitstep:
    image: ghcr.io/awaitstep/awaitstep:latest
    restart: unless-stopped
    environment:
      TOKEN_ENCRYPTION_KEY: ${TOKEN_ENCRYPTION_KEY}
      BETTER_AUTH_SECRET: ${BETTER_AUTH_SECRET}
      BETTER_AUTH_URL: ${BETTER_AUTH_URL}
      TRUSTED_PROXY_SECRET: ${TRUSTED_PROXY_SECRET}
      INSTANCE_OWNER_EMAIL: ${INSTANCE_OWNER_EMAIL}
      LOG_EMAIL_LINKS: ${LOG_EMAIL_LINKS:-}
      RESEND_API_KEY: ${RESEND_API_KEY:-}
      RESEND_FROM_EMAIL: ${RESEND_FROM_EMAIL:-}
      SMTP_HOST: ${SMTP_HOST:-}
      SMTP_PORT: ${SMTP_PORT:-}
      SMTP_USER: ${SMTP_USER:-}
      SMTP_PASSWORD: ${SMTP_PASSWORD:-}
      SMTP_FROM: ${SMTP_FROM:-}
      GITHUB_CLIENT_ID: ${GITHUB_CLIENT_ID:-}
      GITHUB_CLIENT_SECRET: ${GITHUB_CLIENT_SECRET:-}
      GOOGLE_CLIENT_ID: ${GOOGLE_CLIENT_ID:-}
      GOOGLE_CLIENT_SECRET: ${GOOGLE_CLIENT_SECRET:-}
    volumes:
      - awaitstep-data:/app/data
    healthcheck:
      test: ['CMD', 'curl', '-fsS', 'http://localhost:3000/api/health']
      interval: 30s
      timeout: 5s
      retries: 3
    labels:
      # Proves to AwaitStep that a request came through Traefik, and drops a
      # client-sent X-AwaitStep-Client (an empty value removes the header).
      - traefik.http.middlewares.awaitstep-proxy.headers.customrequestheaders.X-AwaitStep-Proxy=${TRUSTED_PROXY_SECRET}
      - traefik.http.middlewares.awaitstep-proxy.headers.customrequestheaders.X-AwaitStep-Client=
      - coolify.traefik.middlewares=awaitstep-proxy

volumes:
  awaitstep-data:
```

::: warning No ports section
There is no `ports:` section. Coolify's Traefik reaches the container on Coolify's network, and publishing a port would let anyone skip it.
:::

Then open **Edit Compose file**, turn off **Escape special characters in labels** under the editor, and click **Save**. The setting is on by default, and Coolify then sends the text `${TRUSTED_PROXY_SECRET}` instead of your secret, so AwaitStep doesn't believe the proxy and every visitor shows a `172.` address.

**Check:** the pasted file has no `ports:` section and names the `awaitstep-data` volume, and **Escape special characters in labels** is off.

## 2. Domain

In the resource's **Domains** field for `awaitstep`, enter your domain with the container port: `https://workflows.example.com:3000`. Visitors use 443; `:3000` tells Traefik where to send them.

**Check:** the field reads `https://workflows.example.com:3000`, with the port, and DNS for the domain points at the Coolify server.

## 3. Environment variables

Generate three keys on your machine:

```bash
openssl rand -hex 32   # TOKEN_ENCRYPTION_KEY
openssl rand -hex 32   # BETTER_AUTH_SECRET
openssl rand -hex 32   # TRUSTED_PROXY_SECRET
```

Then, under **Environment Variables**, set:

```bash
TOKEN_ENCRYPTION_KEY=the-first-key
BETTER_AUTH_SECRET=the-second-key
TRUSTED_PROXY_SECRET=the-third-key
BETTER_AUTH_URL=https://workflows.example.com
INSTANCE_OWNER_EMAIL=you@example.com
```

and, for sign-in, Resend (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`), [a mail server](../environment-variables#email) (`SMTP_*`), an OAuth app, or `LOG_EMAIL_LINKS=1` (see below).

- `BETTER_AUTH_URL` is the domain from step 2, without the port. Sign-in links and OAuth callbacks use it.
- `INSTANCE_OWNER_EMAIL` makes you the instance owner when you sign in. Without it, the first account to sign up becomes the owner.

To use a PostgreSQL database from Coolify, add `DATABASE_URL: ${DATABASE_URL}` to the `environment` block and set it to the database's internal URL.

Then click **Deploy**.

**Check:** the `awaitstep-data` volume shows under **Persistent Storage** (it holds the SQLite database and uploaded images), and `https://workflows.example.com/api/health` answers `{"status":"ok","runtime":"node"}`.

## Sign in

Without email or an OAuth app, you can sign in on a new install with links printed to the log:

1. Set `LOG_EMAIL_LINKS=1` and redeploy.
2. Open your domain, enter the `INSTANCE_OWNER_EMAIL` address and click **Email me a sign-in link**.
3. In the resource's **Logs**, find the line starting `Magic link for`, and open its link. It works once and expires in 5 minutes.
4. Add a passkey under **Your account → Sessions and sign-in**. Clear `LOG_EMAIL_LINKS` and redeploy. Anyone who can read the logs can sign in with these links.

Your first sign-in as the owner includes **Set up this instance**, where you choose who may sign up and who may create organizations. You can change it later under the account menu → **Instance settings**. See [Instance settings](../instance-settings). By default anyone who can open the address can sign up.

## Visitor addresses

With the middleware above, Traefik adds `X-AwaitStep-Proxy` with your `TRUSTED_PROXY_SECRET` to every request, and AwaitStep takes the visitor's address from the `X-Real-IP` header Traefik sets. A request without the secret is never believed about its address.

**Check:** sign in from a phone on mobile data, then open **Audit log** in the organization sidebar. The sign-in should show your phone's public address, not a `10.` or `172.` address. Then check that a visitor can't pick their own address, with the six requests in [Visitor addresses](../visitor-addresses#check-that-visitors-can-t-pick-their-own-address). The sixth must be refused.

::: info If the audit log still shows a `172.` address
The proof did not reach AwaitStep, and the log says why. A line about `X-AwaitStep-Proxy` matching no `TRUSTED_PROXY_SECRET` means the two values differ, usually because **Escape special characters in labels** is still on (step 1). A line about forwarding headers being ignored means no proof arrived: the middleware is not attached, or its label sends an empty value. To see what Traefik attached:

```bash
docker inspect <container> --format '{{json .Config.Labels}}' | grep awaitstep-proxy
```

A label ending in `=` sends no header. One that still reads `${TRUSTED_PROXY_SECRET}` was escaped: turn that setting off, save the compose file and redeploy. A correct label holds your secret, so don't share this output. Older Coolify versions did not attach `traefik.http.middlewares.*` labels; update Coolify.
:::

Leave Traefik's `forwardedHeaders.insecure` and `forwardedHeaders.trustedIPs` off for this setup. With either on, Traefik keeps an `X-Real-IP` the visitor sent, and visitors pick their own address.

That `X-Real-IP` is the address Traefik saw. Behind Cloudflare's proxy it is a Cloudflare server, not the visitor; the section below fixes that.

## Behind Cloudflare

With Cloudflare's proxy in front (the orange cloud), Traefik's peer is a Cloudflare server, so `X-Real-IP` holds that address and every visitor shares its limits. Cloudflare puts the visitor's address in `CF-Connecting-IP`, which it sets on every request to your domain, and Traefik passes it on unchanged.

**1. Only Cloudflare can reach the server.** Either:

- use a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) that points at Coolify's Traefik (the same address the domain used before, so Traefik and its middleware stay in the path), and keep ports 80 and 443 closed to the public in the server's firewall. cloudflared dials out, so nothing has to listen publicly; or
- keep Cloudflare's proxy (the orange cloud), set its SSL mode to **Full (strict)**, and allow ports 80 and 443 only from [Cloudflare's IP ranges](https://www.cloudflare.com/ips/) in the server's firewall. Those ranges are shared by every Cloudflare account, so add [Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/) with your own certificate for the domain. Have Traefik require that client certificate, because turning it on in Cloudflare alone checks nothing.

A client that reaches Traefik directly can send `CF-Connecting-IP` itself, and Traefik passes it on. That is why Cloudflare has to be the only way in.

**2. AwaitStep reads that header.** Keep the middleware and `TRUSTED_PROXY_SECRET` from steps 1 and 3, because the header is only read from a request Traefik proved. Then add the header's name to the compose file's `environment:` block:

```yaml
environment:
  TRUSTED_CLIENT_IP_HEADER: CF-Connecting-IP
```

Then redeploy. Do not set `TRUSTED_PROXY_HOPS`: another container on Coolify's network can then reach `awaitstep:3000` and name any address.

**Check:**

1. Sign in from a phone on mobile data, then open **Audit log**. The sign-in shows your public address, not a `172.` address and not a Cloudflare one (`162.159.` or `2a06:98c0:`).
2. From your machine, try the origin directly, around Cloudflare, with a made-up header:

   ```sh
   curl -sS -o /dev/null -w '%{http_code}\n' --resolve workflows.example.com:443:<server-ip> \
     -H 'CF-Connecting-IP: 198.51.100.7' https://workflows.example.com/api/health
   ```

   It must not connect: the origin's ports are closed to the public, and only Cloudflare reaches it. An answer means the origin is reachable directly, and a visitor there can name any address.

## Upgrades and backups

- To upgrade, click **Advanced → Pull Latest Images & Restart**; a plain restart doesn't pull. With a pinned tag, change the tag in the compose file first. Read [Upgrading](../upgrading) first.
- Back up the volume as in [Database → Backups](../database#backups), on the Coolify server: find its name with `docker volume ls | grep awaitstep-data`, and stop the `awaitstep` container in Coolify before copying.
- Keep `TOKEN_ENCRYPTION_KEY` somewhere safe. A restored database needs it to read stored credentials.

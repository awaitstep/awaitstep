---
title: Choose a Setup
---

# Choose a Setup

AwaitStep runs on a server of your own, on your Cloudflare account, or on a hosting platform. Pick the row that fits, then follow its page.

## Compare

| Setup                                                    | Database                          | HTTPS                              | Per-visitor limits                     | Cost floor              | Upgrade                 |
| -------------------------------------------------------- | --------------------------------- | ---------------------------------- | -------------------------------------- | ----------------------- | ----------------------- |
| [Docker Compose](./docker-compose)                       | SQLite or PostgreSQL              | Caddy, if you take its certificate | Yes, on Linux                          | One server with Docker  | Pull, recreate          |
| [From Source](./from-source)                             | SQLite or PostgreSQL              | Your proxy                         | Yes, once it sends the secret          | One Linux server        | Pull, build, restart    |
| [Cloudflare Workers](./cloudflare-workers)               | D1, or PostgreSQL via Hyperdrive  | Cloudflare                         | Loose: per isolate                     | Workers Paid plan       | Run the script again    |
| [Railway](./platforms/railway)                           | SQLite on a volume, or PostgreSQL | Railway                            | Yes, with hops                         | One service, one volume | Redeploy                |
| [Render](./platforms/render)                             | SQLite on a disk, or PostgreSQL   | Render                             | Yes, with hops                         | A paid instance         | Deploy latest reference |
| [Coolify](./platforms/coolify)                           | SQLite in a volume, or PostgreSQL | Traefik                            | Yes; behind Cloudflare with the header | Your Coolify server     | Pull and restart        |
| [DigitalOcean Droplet](./platforms/digitalocean#droplet) | SQLite or PostgreSQL              | Caddy                              | Yes                                    | One Droplet             | As Docker Compose       |
| [DO App Platform](./platforms/digitalocean#app-platform) | Managed PostgreSQL only           | App Platform                       | No: one shared limit                   | An app and a database   | New deployment          |

- **Per-visitor limits:** "Yes" means a proxy proves itself with `TRUSTED_PROXY_SECRET` (Caddy, Traefik, or yours); "with hops" means `TRUSTED_PROXY_HOPS=1`. Hops trust whoever connects, so use them only when the platform's proxy is the only way in. On Workers each isolate counts on its own. With Docker, Docker Desktop and IPv6 visitors show as the Docker gateway. Cloudflare's proxy in front needs a Caddy setting or, on Coolify, `TRUSTED_CLIENT_IP_HEADER`. See [Visitor Addresses](./visitor-addresses).
- **Cost floor:** Workers needs the Paid plan for the Sandbox container. A free Render instance has no disk. App Platform has no volumes, so it needs Managed PostgreSQL.
- **Upgrade:** each platform has its own way to pull `latest` again, on its page; Workers runs `git pull` and the install script again, or the Actions workflow.

Every setup needs a way to sign in (an email service, a GitHub or Google app, or sign-in links in the log for the first sign-in) and a Cloudflare account to deploy workflows to: see [Cloudflare Connection](./cloudflare-connection).

## After you install

- [Environment Variables](./environment-variables): every setting.
- [Reverse Proxy](./reverse-proxy) and [Visitor Addresses](./visitor-addresses): a domain, TLS, and rate limits that see each visitor.
- [Upgrading](./upgrading), [Database](./database#backups) for backups, and [Health Checks](./health-checks).

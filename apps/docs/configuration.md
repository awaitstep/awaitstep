---
title: Configuration
---

# Configuration

AwaitStep is configured with environment variables. Put them in the `.env` file next to your `docker-compose.yml`, then apply a change with `docker compose up -d`.

[Environment Variables](./installation/environment-variables) is the one list of every setting, with its default.

Two are required: `TOKEN_ENCRYPTION_KEY` and `BETTER_AUTH_SECRET`. For any real deployment, also set `BETTER_AUTH_URL` to the address people type in the browser, and set at least one way to sign in.

## Where things are

| To set up                           | See                                                                         |
| ----------------------------------- | --------------------------------------------------------------------------- |
| Secrets, address, ports             | [Environment Variables](./installation/environment-variables)               |
| Sign-in: email link, GitHub, Google | [Environment Variables](./installation/environment-variables#sign-in)       |
| SQLite or Postgres, backups         | [Database](./installation/database)                                         |
| Photos and logos in a bucket        | [Environment Variables](./installation/environment-variables#image-storage) |
| A proxy, a domain, TLS              | [Reverse Proxy](./installation/reverse-proxy)                               |
| Connecting Cloudflare               | [Cloudflare Connection](./installation/cloudflare-connection)               |

## Generating secrets

```bash
# TOKEN_ENCRYPTION_KEY (exactly 64 hex characters)
openssl rand -hex 32

# BETTER_AUTH_SECRET
openssl rand -hex 32

# TRUSTED_PROXY_SECRET
openssl rand -hex 32
```

:::danger
Never share or commit `TOKEN_ENCRYPTION_KEY` or `BETTER_AUTH_SECRET`. They are the master keys for the secrets stored in your instance. Changing `TOKEN_ENCRYPTION_KEY` makes stored credentials unreadable.
:::

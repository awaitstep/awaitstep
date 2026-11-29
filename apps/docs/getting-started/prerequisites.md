---
title: Prerequisites
---

# Prerequisites

## To run AwaitStep

| Requirement          | Minimum version       | Notes                                                              |
| -------------------- | --------------------- | ------------------------------------------------------------------ |
| Docker               | 20.10                 | Docker Desktop on macOS/Windows is fine                            |
| Docker Compose       | 2.23.1                | Shipped with Docker Desktop; `docker compose` not `docker-compose` |
| Cloudflare account   | Any (free tier works) | Workflows are available on all plans                               |
| Cloudflare API token | —                     | See below                                                          |

## Network access

The machine that runs the container needs outbound HTTPS to:

- the Cloudflare API, `api.cloudflare.com`, to check connections and deploy;
- the npm registry, `registry.npmjs.org`. Each deploy runs `npx` to fetch the version of wrangler AwaitStep pins, and installs the dependencies your workflow uses.

## Cloudflare API token permissions

Create a **Custom token** in the [Cloudflare dashboard](https://dash.cloudflare.com/profile/api-tokens) with these permissions:

| Scope   | Resource           | Permission |
| ------- | ------------------ | ---------- |
| Account | Account Settings   | Read       |
| Account | Workers Scripts    | Admin      |
| Account | Workers KV Storage | Read       |
| Account | Workers KV Storage | Edit       |
| Zone    | Workers Routes     | Edit       |

[Cloudflare Connection](../installation/cloudflare-connection) has the steps.

:::warning
Do not use your Global API Key. Always create a scoped Custom token.
:::

## To contribute

Running AwaitStep from source needs more than Docker. See [Local Setup](../contributing/local-setup) for what to install. None of it is needed to run the Docker image.

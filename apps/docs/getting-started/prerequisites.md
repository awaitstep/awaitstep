---
title: Prerequisites
---

# Prerequisites

## Every setup

| Requirement        | Notes                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------- |
| Cloudflare account | Free works: Cloudflare offers Workflows on every plan, with lower limits on the free one. |
| Cloudflare access  | Sign in with Cloudflare, or a scoped API token (below).                                   |

## To run it with Docker

| Requirement    | Minimum version | Notes                                                                                              |
| -------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| Docker         | 20.10           | Docker Desktop on macOS/Windows is fine                                                            |
| Docker Compose | 2.23.1          | Shipped with Docker Desktop; `docker compose` not `docker-compose`                                 |
| PostgreSQL     | 14              | Optional. Without a database URL, AwaitStep uses SQLite. See [Database](../installation/database). |

Other setups (from source, Cloudflare Workers, Railway, Render and others) have their own needs. [Choose a setup](../installation/) compares them: Cloudflare Workers, for one, needs the Workers Paid plan.

## Network access

The machine that runs AwaitStep needs outbound HTTPS to:

- `ghcr.io`, to pull the image (`ghcr.io/awaitstep/awaitstep`);
- the Cloudflare API, `api.cloudflare.com`, to check connections and deploy;
- the npm registry, `registry.npmjs.org`. Each deploy runs `npx` to fetch the version of wrangler AwaitStep pins, and installs the dependencies your workflow uses;
- the node registry, `raw.githubusercontent.com` unless you set `REGISTRY_URL`, to install nodes from the Marketplace;
- Resend or your mail server, GitHub and Google, when you set them up for sign-in and email.

## Cloudflare API token permissions

Create a **Custom token** in the [Cloudflare dashboard](https://dash.cloudflare.com/profile/api-tokens) with these permissions:

| Scope   | Resource           | Permission |
| ------- | ------------------ | ---------- |
| Account | Account Settings   | Read       |
| Account | Workers Scripts    | Admin      |
| Account | Workers KV Storage | Read       |
| Account | Workers KV Storage | Edit       |
| Zone    | Workers Routes     | Edit       |

[Cloudflare connection](../installation/cloudflare-connection) has the steps.

:::warning
Do not use your Global API Key. Always create a scoped Custom token.
:::

## To contribute

Running AwaitStep from source needs more than Docker. See [Local setup](../contributing/local-setup) for what to install. None of it is needed to run the Docker image.

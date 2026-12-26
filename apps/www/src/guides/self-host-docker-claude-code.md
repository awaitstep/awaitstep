---
title: Self-host a workflow engine with Docker and Claude Code
description: Run AwaitStep on your own server with Docker, connect Claude Code over MCP, and have it build, test and deploy a durable workflow to Cloudflare.
date: 2026-12-27
updated: 2026-12-27
order: 1
draft: true
---

In this guide you put AwaitStep on your own server and connect Claude Code to it. Then you ask Claude for a workflow, and it builds, tests, deploys and runs it.

AwaitStep is an open source workflow engine with a visual canvas. Its workflows run on Cloudflare Workflows, in your own Cloudflare account. They are durable: each finished step is saved, so a retry or a long sleep doesn't start the work again.

<!-- VIDEO: 60 to 90 second clip goes here -->

## What you need

- A Linux server with 2 GB of memory, and ports 80 and 443 open.
- Docker, with Docker Compose 2.23.1 or newer.
- A domain name that points to the server, such as `workflows.example.com`. Agent apps only connect over HTTPS.
- A Cloudflare account. The free plan works.
- [Claude Code](https://code.claude.com/docs/en/quickstart) on your own computer.

No server or domain? Run the same steps on your computer and enter `http://localhost:8080` as the address. Claude Code can connect to that too.

## 1. Install AwaitStep with Docker

On the server, make a folder and run the install script:

```bash
mkdir awaitstep && cd awaitstep
curl -fsSL https://raw.githubusercontent.com/awaitstep/awaitstep/main/scripts/install.sh -o install.sh && bash install.sh
```

Answer its questions like this:

| Question                  | Answer                                      |
| ------------------------- | ------------------------------------------- |
| Owner's email address     | Your own. This account owns the instance    |
| Public URL                | `https://workflows.example.com`             |
| Manage SSL certificate    | `y`. Caddy then gets one from Let's Encrypt |
| Postgres URL              | Leave empty to use SQLite                   |
| Resend, GitHub and Google | Leave empty for now                         |

The script writes `docker-compose.yml`, a `Caddyfile` and an `.env` with new secrets. Then it starts two containers. Check them:

```bash
docker compose ps
```

<!-- QA OUTPUT 1: `docker compose ps`, with awaitstep healthy -->

Wait until `awaitstep` shows `healthy`. That takes up to a minute.

Prefer to write the compose file yourself? Follow the [manual setup](https://docs.awaitstep.dev/installation/docker-compose#manual-setup).

## 2. Sign in without an email service

AwaitStep has no passwords. It emails you a sign-in link, but this server can't send email yet. For the first sign-in, have it write the link to its log:

```bash
echo 'LOG_EMAIL_LINKS=1' >> .env
docker compose up -d
```

Open your address, enter the owner's email and click **Email me a sign-in link**. Then read the link on the server:

```bash
docker compose logs awaitstep | grep "Magic link"
```

<!-- QA OUTPUT 2: the log line, with the email and token replaced -->

Open the link within 5 minutes. AwaitStep asks for your name, then offers a second sign-in step. Add a **Passkey** there, because it also signs you in later without a link. Next, choose who may sign up on this instance.

Now stop writing links to the log, because anyone who can read it could use them. Delete the `LOG_EMAIL_LINKS=1` line from `.env` and run `docker compose up -d` again.

To let other people sign in, [set up email, GitHub or Google](https://docs.awaitstep.dev/installation/environment-variables) later.

## 3. Connect your Cloudflare account

Click **Create an organization**, then **New project**. A project starts with one workspace, **Default**.

Next, make a Cloudflare API token:

1. Open [API Tokens](https://dash.cloudflare.com/profile/api-tokens) in Cloudflare and click **Create Token**.
2. Next to **Create Custom Token**, click **Get started**.
3. Add the [five permissions AwaitStep needs](https://docs.awaitstep.dev/installation/cloudflare-connection#permissions).
4. Limit the token to one account, create it and copy it.

In AwaitStep, open **Connections** and click **Add account**. Choose **Cloudflare.com**, then enter a name, your Account ID and the token. Click **Check token and connect**.

## 4. Connect Claude Code over MCP

AwaitStep has its own MCP server, at your address followed by `/api/mcp`. On your computer, open a terminal in the folder where you use Claude Code and add it:

```bash
claude mcp add --transport http awaitstep https://workflows.example.com/api/mcp
```

Start `claude`, type `/mcp`, choose **awaitstep** and authenticate. Your browser opens a page titled **… wants access to AwaitStep**:

1. Under **Where it works**, pick the **Default** workspace.
2. Under **What it may do**, pick **Full access**. **Deploy & run** isn't enough here: it can't create or change workflows.
3. Click **Allow**.

Claude can now work in that one workspace, and never above your own role. There is no API key to copy. Access ends after 30 days, or when you click **Disconnect** in **Your account → Connected apps**.

Check the connection:

```bash
claude mcp list
```

<!-- QA OUTPUT 3: the awaitstep line, connected -->

## 5. Ask Claude for a durable workflow

Start with something small that needs no other account. Paste this into Claude Code:

```text
Use AwaitStep to create a workflow called "Link check".
It takes a url as input, requests it, sleeps for 30 seconds and requests it again.
It returns both status codes.
Test it with https://example.com and show me the result. Don't deploy yet.
```

Claude reads AwaitStep's own instructions first. Then it creates the workflow, saves it, checks it and runs a test on your server. Claude Code asks you before it runs a tool that acts for real, and a test does make the two requests.

<!-- QA OUTPUT 4: Claude's answer with the test result -->

Open the workflow in AwaitStep. The canvas shows what Claude built: a request, a sleep and another request. You can change it there, or ask Claude to.

<!-- SCREENSHOT: the Link check workflow on the canvas -->

## 6. Deploy it and watch the run

When the test looks right, ask for the real thing:

```text
Deploy it to my Cloudflare account, then run it with https://example.com.
```

AwaitStep turns the graph into TypeScript, bundles it and uploads it to your account as a Worker. The first deploy takes longest.

<!-- QA OUTPUT 5: Claude's answer with the deploy and the run -->

In AwaitStep, open the workflow's **Runs** tab and click the run. The steps appear on a timeline as they happen. Click a step to see what it returned and how often it was tried.

<!-- SCREENSHOT: the finished run page -->

The workflow now runs on Cloudflare, not on your server.

## If something goes wrong

- **The address doesn't open.** Check that the domain points to the server and that ports 80 and 443 are open. Caddy can't get a certificate without them. `docker compose logs caddy` shows the reason.
- **Claude Code can't sign in.** Run `docker compose logs awaitstep | grep "Agent apps"`. AwaitStep logs why when its address isn't HTTPS or localhost.
- **Claude says a permission is missing.** Connect again from `/mcp` and pick **Full access** on a workspace. An app approved for the whole organization can't work on workflows.
- **The deploy fails.** See [Deploy failures](https://docs.awaitstep.dev/troubleshooting/deploy-failures).

## Next steps

- [Back up the database and your `.env`](https://docs.awaitstep.dev/installation/database#backups) before you rely on it.
- [Upgrade](https://docs.awaitstep.dev/installation/upgrading) with `docker compose pull && docker compose up -d`.
- [Use your own reverse proxy](https://docs.awaitstep.dev/installation/reverse-proxy) instead of Caddy.
- [Connect Codex, Gemini CLI or VS Code](https://docs.awaitstep.dev/agents/connect) in the same way.
- Read the code [on GitHub](https://github.com/awaitstep/awaitstep).

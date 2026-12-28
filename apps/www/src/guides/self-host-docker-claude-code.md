---
title: Install AwaitStep with Docker and connect Claude Code
description: Put AwaitStep on your own server, connect your Cloudflare account and Claude Code, and have Claude build, test and deploy a first durable workflow.
date: 2026-12-27
order: 100
topic: Install
thumb: /guides/link-check-canvas.webp
draft: false
---

AwaitStep is an open source workflow builder that deploys to Cloudflare Workflows, in your own account.

<!-- VIDEO: 60 to 90 second clip goes here -->

<!-- QA, 2026-12-28, on 2.1.0 built from its tag: works up to the deploy. Not checked: the deploy and the run after it, a real domain and certificate, and the real Claude Code program (an agent with AwaitStep's own tools stood in for it). Add `updated` once those are done. -->

## What you need

- A Linux server with 2 GB of memory, ports 80 and 443 open, and [Docker with Compose 2.23.1 or newer](https://docs.awaitstep.dev/getting-started/prerequisites).
- A domain name that points to the server. Agent apps only connect over HTTPS.
- A Cloudflare account. The free plan works.
- [Claude Code](https://code.claude.com/docs/en/quickstart) on your own computer.

> **Only trying it out?** Install it on your own computer and enter `http://localhost:8080` as the address. Claude Code can connect to that too.

## 1. Install

On the server, run the install script in a new folder:

```bash
mkdir awaitstep && cd awaitstep
curl -fsSL https://raw.githubusercontent.com/awaitstep/awaitstep/main/scripts/install.sh -o install.sh && bash install.sh
```

Enter your email address and your domain with `https://`, and answer `y` to the SSL certificate. Leave the rest empty. The [Docker docs](https://docs.awaitstep.dev/installation/docker-compose) explain every question.

Then run `docker compose ps` and wait until `awaitstep` shows `healthy`.

## 2. Sign in

AwaitStep emails you a sign-in link, but your server can't send email yet. For the first sign-in, have it write the link to its log:

```bash
echo 'LOG_EMAIL_LINKS=1' >> .env
docker compose up -d
```

Open your address and click **Sign in**. Enter the same email address and click **Email me a sign-in link**. Then find the link:

```bash
docker compose logs awaitstep | grep "Magic link"
```

Copy it without the quote mark at the end, and open it within 5 minutes. Then:

1. Enter your name and a name for your organization.
2. At **Set up this instance**, pick **Invited people only** unless anyone may join.
3. If Steppy, AwaitStep's assistant, greets you, click **Skip all**. Your project is called **My project**.
4. Click your initials at the bottom left, open **Sessions and sign-in** and click **Add a passkey**. You sign in with it from now on.

> **Careful: turn the log links off again.** Delete the `LOG_EMAIL_LINKS=1` line from `.env` and run `docker compose up -d`. Anyone who can read the log could use those links. If you lose the passkey, put the line back.

## 3. Connect Cloudflare

1. In Cloudflare, [create an API token](https://docs.awaitstep.dev/installation/cloudflare-connection#create-a-custom-api-token) with the five permissions listed there.
2. In AwaitStep, open your organization's **Connections** page, click **Add account** and choose **Cloudflare.com**.
3. Enter a name, your Account ID and the token, then click **Check token and connect**.

## 4. Connect Claude Code

On your own computer, add your address followed by `/api/mcp`:

```bash
claude mcp add --transport http awaitstep https://workflows.example.com/api/mcp
```

Start `claude`, type `/mcp`, choose **awaitstep** and authenticate. On the page that opens in your browser, change both choices:

1. **Where it works:** the **Default** workspace, listed under **My project**. In our picture the project is called Guide.
2. **What it may do:** **Full access**. With **Deploy & run**, Claude can't create workflows.

![The page Claude Code wants access to AwaitStep, with the Default workspace and Full access picked](/guides/claude-code-access.webp)

Click **Allow**. Claude can now work in that one workspace, and never above your own role.

> **Another agent app?** [Connect an agent app](https://docs.awaitstep.dev/agents/connect) covers Codex, Gemini CLI and VS Code.

## 5. Build a first workflow

Ask Claude for a small workflow:

```text
Use AwaitStep to create a workflow called "Link check".
It takes a url as input and requests it.
Then it sleeps for 30 seconds and requests it again.
It returns both status codes.
Test it with https://example.com and show me the result.
Don't deploy yet.
```

Claude builds the workflow and tests it on your server. Open it in AwaitStep and click **Open editor** to see it on the canvas. Yours may look a little different:

![The Link check workflow on the canvas: a trigger, a first check, a 30 second sleep, a second check and a step that returns both](/guides/link-check-canvas.webp)

## 6. See the code and deploy

Switch to **Code** and click **Files**. Then open **Generated**, `awaitstep`, `workflow.ts`. That is the TypeScript AwaitStep makes from the canvas and deploys. It starts like this:

```ts
export default defineWorkflow<Env>({
  id: 'Link_check',
  async run(flow) {
    const env = flow.env
    const event = flow.event
    const First_check = await flow.step(
      'First check (first_check)',
      { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
      (ctx) => $First_check(stepArgs({ env, event, inputs: {}, ctx })),
    )

    await flow.sleep('Wait 30 seconds (wait_30_seconds)', '30 seconds')
    // … Second check and Return both
  },
})
```

If both status codes in the test were 200, ask for the real thing:

```text
Deploy it to my Cloudflare account.
Then run it with https://example.com.
```

The workflow now runs on Cloudflare, not on your server. Its **Runs** tab shows each run, step by step.

<!-- SCREENSHOT: the finished run page -->

> **Before you rely on it,** set up [backups](https://docs.awaitstep.dev/installation/database#backups) and read [how to upgrade](https://docs.awaitstep.dev/installation/upgrading).

## If something goes wrong

- **The address doesn't open.** Check your domain and ports 80 and 443, then run `docker compose logs caddy`.
- **Claude Code can't sign in.** Run `docker compose logs awaitstep | grep "Agent apps"` to see why.
- **Claude says a permission is missing.** Connect again from `/mcp` and make both choices from step 4.
- **The first test says npm install timed out.** Your server downloads the test tools once and gives up after 60 seconds. Check its internet connection and try again.
- **The deploy fails.** See [Deploy failures](https://docs.awaitstep.dev/troubleshooting/deploy-failures).

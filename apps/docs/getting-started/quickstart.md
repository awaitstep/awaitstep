---
title: Quickstart
---

# Quickstart

Build a Hello World workflow, deploy it to your Cloudflare account and start a run. Start on Cloud or on your own install; from step 2 the steps are the same.

## 1. Get AwaitStep

### On Cloud

Open [app.awaitstep.dev](https://app.awaitstep.dev) and sign up. There is nothing to install.

### Or self-host

```bash
mkdir awaitstep && cd awaitstep
curl -fsSL https://raw.githubusercontent.com/awaitstep/awaitstep/main/scripts/install.sh -o install.sh && bash install.sh
```

The script creates no folder: it writes `.env`, `Caddyfile` and `docker-compose.yml` into the folder you run it from, so make one first, as above. It asks for:

- the owner's email address: that account owns the install;
- the public URL, such as `http://localhost:8080` or `https://workflows.example.com`;
- whether Caddy should manage SSL (for a domain only), or the port (for `localhost` or an IP address);
- a Postgres URL, or nothing for SQLite;
- a Resend API key, and GitHub and Google OAuth credentials, all optional.

It generates the secrets and starts the containers. When it finishes, AwaitStep is available at the URL you entered. [Prerequisites](./prerequisites) lists what the machine needs.

:::warning
Run the script in a new, empty folder. It stops if `.env`, `docker-compose.yml` or `Caddyfile` is already there, because new secrets would leave stored credentials unreadable.
:::

Open the URL and sign in. A self-hosted install signs people in with:

- **Email link**: enter your email and click the link sent to your inbox (requires `RESEND_API_KEY`)
- **GitHub**: requires `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`
- **Google**: requires `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`

:::info
There is no password sign-in. At least one method must be set up before you can sign in. To try AwaitStep with none of them, see [Sign in](../installation/docker-compose#sign-in). Sign in with the owner's email address you gave the script to own the install.
:::

## 2. Create an organization and a project

The first time you sign in, AwaitStep asks for your name and offers to set up a second sign-in step. Then:

1. Click **Create an organization**, give it a name and click **Create organization**.
2. Click **New project**, give it a name and click **Create project**. A project starts with one workspace, **Default**.

## 3. Connect your Cloudflare account

1. Open **Connections** in the sidebar and click **Add account**.
2. Choose **Cloudflare.com**.
3. Click **Setup with Cloudflare.com** to sign in with Cloudflare. On a self-hosted install, you can enter a name, your Account ID and an API token instead; see [Cloudflare Connection](../installation/cloudflare-connection) for the token's permissions.
4. Choose which projects may deploy with it, then connect.

## 4. Create a Hello World workflow

1. Open your project's workspace, go to **Workflows** and click **New workflow**.
2. Choose **Blank**, name it `Hello World` and click **Create workflow**. The canvas opens.
3. From the node palette on the left, drag a **Step** onto the canvas, or click it to add it.
4. Click the step to open its settings: name it `greet` and give it code, such as `return { message: 'Hello, world' }`.
5. Add a **Sleep** of `5 seconds` and a second **Step** named `done`, and connect each node to the next by dragging from one handle to another.
6. Click **Save**.

![The Hello World workflow on the canvas: greet, a 5 second sleep, then done](/images/canvas-simple.png)

## 5. Deploy

1. Click **Deploy**. The [Deploy page](../deploying/deploy.md) opens.
2. Check the account it deploys to, then click **Deploy v1**.

AwaitStep compiles the workflow to TypeScript, bundles it with `wrangler` and uploads it to your Cloudflare account. The progress card ends with **Deployed**.

## 6. Start a run

1. Open the workflow's page and click **Run**, beside **Open editor** and **Deploy**.
2. Leave the payload empty and click **Trigger**.
3. Open the run from the **Runs** tab (see [Runs](../monitoring/runs.md)) to see each step, its output and how long it took.

:::tip
You can also start a run over HTTP. See [Triggers](../api/triggers).
:::

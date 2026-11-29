---
title: Quickstart
---

# Quickstart

Get AwaitStep running and deploy your first workflow in under 5 minutes.

## 1. Run the install script

```bash
mkdir awaitstep && cd awaitstep
curl -fsSL https://raw.githubusercontent.com/awaitstep/awaitstep/main/scripts/install.sh -o install.sh && bash install.sh
```

The script creates no folder: it writes `.env`, `Caddyfile` and `docker-compose.yml` into the folder you run it from, so make one first, as above. It asks for:

- the public URL, such as `http://localhost:8080` or `https://workflows.example.com`;
- whether Caddy should manage SSL (for a domain only), or the port (for `localhost` or an IP address);
- a Postgres URL, or nothing for SQLite;
- a Resend API key, and GitHub and Google OAuth credentials, all optional.

It generates the secrets and starts the containers. When it finishes, AwaitStep is available at the URL you entered.

:::warning
Run the script in a new, empty folder. It stops if `.env`, `docker-compose.yml` or `Caddyfile` is already there, because new secrets would leave stored credentials unreadable.
:::

## 2. Sign in

Open the URL you entered, `http://localhost:8080` for example, in your browser.

AwaitStep supports the following authentication methods:

- **Email link** - enter your email and click the link sent to your inbox (requires `RESEND_API_KEY`)
- **GitHub OAuth** - requires `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`
- **Google OAuth** - requires `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`

:::info
There is no email/password authentication. At least one auth method must be configured before you can sign in. To try AwaitStep with none of them, see [Sign in](../installation/docker-compose#sign-in).
:::

## 3. Connect your Cloudflare account

1. Open **Connections** in the organization sidebar and click **Add account**.
2. Choose **Cloudflare.com**, then enter a name, your Account ID and an API token. See [Cloudflare Connection](../installation/cloudflare-connection) for how to create the token with the correct permissions.
3. Choose which projects may deploy with it, then click **Check token and connect**.

## 4. Create a Hello World workflow

1. Click **New Workflow** from the dashboard.
2. Give it a name, e.g. `Hello World`.
3. The canvas opens. From the node panel (click **+** top-left), drag a **Step** node onto the canvas.
4. Connect nodes by dragging from one handle to another.
5. Click the **Step** node to configure it — give it a name and add your code.

![A simple workflow on the canvas](/images/canvas-simple.png)

## 5. Deploy

Click **Deploy** in the top toolbar. AwaitStep will:

1. Compile the canvas to TypeScript
2. Bundle it with `wrangler`
3. Upload the Worker to your Cloudflare account

When the deploy finishes, the toolbar shows a green **Deployed** badge.

## 6. Trigger the workflow

1. Go to the **Runs** tab.
2. Click **Trigger**.
3. Leave the payload empty and click **Run**.
4. A new run appears in the list. Click it to see the run details — status, output, and errors.

:::tip
You can also trigger a workflow via the API. See the [REST API](../api/rest) for the trigger endpoint.
:::

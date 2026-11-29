---
title: Wrangler Errors
---

# Wrangler Errors

AwaitStep uses `wrangler` internally to bundle and deploy Cloudflare Workers. Wrangler errors are surfaced in the deploy log.

The Docker image does not include wrangler. Each deploy runs `npx --yes wrangler@<version>`, with the version AwaitStep pins, so the container downloads it from the npm registry the first time and keeps it in its npm cache after that.

## The deploy fails fetching wrangler

**Error message:** the deploy log ends with `npm error` lines, for example `request to https://registry.npmjs.org/wrangler failed`.

**Cause:** The container cannot reach the npm registry, so `npx` cannot fetch wrangler. This is the first thing to check when every deploy fails. Running the same command in a container with no network gives:

```
npm error code EAI_AGAIN
npm error request to https://registry.npmjs.org/wrangler failed, reason: getaddrinfo EAI_AGAIN registry.npmjs.org
```

**Fix:**

1. Check that the container reaches the registry:

   ```bash
   docker compose exec awaitstep curl -sI https://registry.npmjs.org/wrangler
   ```

   It should print `HTTP/2 200`.

2. Fix the host's DNS, firewall or proxy. Behind a proxy or a private registry, set `HTTPS_PROXY`, `npm_config_registry` or `NODE_EXTRA_CA_CERTS` in `.env`. The deploy passes these on to `npx`.
3. Deploy again.

---

## `Authentication error: You must be logged in`

**Cause:** Wrangler is trying to use its own login instead of the API token AwaitStep gives it. AwaitStep runs wrangler with a cleaned environment and its own home folder, so no login saved in the container is read, and nothing in the container needs deleting.

**Fix:**

1. Open **Connections** and check that the Cloudflare account is connected and its token is valid. See [Token Errors](./token-errors).
2. Deploy again.

---

## `A worker with this name already exists`

**Cause:** A Worker with the generated name already exists in your Cloudflare account, created outside of AwaitStep.

**Fix:** Either:

- Delete the conflicting Worker in the Cloudflare dashboard.
- Or rename your AwaitStep workflow to generate a different Worker name.

Worker names come from the workflow, not from `APP_NAME`.

---

## `Error: Script startup exceeded CPU time limit`

**Cause:** The generated Worker script fails to initialise within Cloudflare's startup CPU time limit. This can happen if the workflow has very complex generated code.

**Fix:** Simplify the workflow. If the issue persists, file a bug — this may indicate a code generation issue.

---

## `Error: Too many resources bound`

**Cause:** The workflow references too many KV namespaces, D1 databases, R2 buckets, or other Cloudflare bindings. Cloudflare limits the number of bindings per Worker.

**Fix:** Reduce the number of resources used by the workflow. Consider consolidating into fewer namespaces or databases.

---

## `TypeError: Cannot read properties of undefined` in deploy log

**Cause:** A node's config has a missing required field that produced invalid generated code.

**Fix:**

1. Open the workflow canvas.
2. Look for nodes with a warning indicator.
3. Open each node's config drawer and ensure all required fields are filled.
4. Re-deploy.

---

## `Build failed: Module not found`

**Cause:** The workflow or a node template imports a module that is not available. This can happen with marketplace nodes that have NPM dependencies not bundled correctly.

**Fix:**

1. Check if the node's package dependencies are listed in its `node.json` `dependencies` field.
2. If using a custom node, ensure all dependencies are declared.
3. For marketplace nodes, try uninstalling and reinstalling the node.

---

## Deployment succeeds but Worker behaves unexpectedly

**Cause:** The generated code is valid but has a logic error introduced by an expression or custom Step code.

**Fix:**

1. Click **View Generated Code** in the workflow toolbar (or fetch the version via API).
2. Review the generated TypeScript for obvious errors.
3. Check that all <code v-pre>{{expression}}</code> references resolve to the correct values.
4. Add console.log statements to Step nodes to debug (visible in Cloudflare Worker logs). Remove them before the final deploy.

---

## Checking wrangler version

The image has no `wrangler` command. To run the version AwaitStep pins:

```bash
docker compose exec awaitstep npx --yes wrangler@<version> --version
```

`<version>` is the version AwaitStep pins. It changes with the AwaitStep release you run, and there is no setting for it.

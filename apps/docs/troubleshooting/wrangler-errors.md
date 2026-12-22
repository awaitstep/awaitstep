---
title: Wrangler Errors
---

# Wrangler Errors

AwaitStep uses `wrangler` internally to bundle and deploy Cloudflare Workers. Wrangler errors are surfaced in the deploy log. Wrangler and Cloudflare write those messages, not AwaitStep, so this page describes the symptoms and does not quote them.

The Docker image does not include wrangler. Each deploy runs `npx --yes wrangler@<version>`, with the version AwaitStep pins, so the container downloads it from the npm registry the first time and keeps it in its npm cache after that. A source install uses the copy of wrangler that comes with the repository and does not need the registry.

## The deploy fails fetching wrangler

**Symptom:** the deploy log ends with `npm error` lines, for example `request to https://registry.npmjs.org/wrangler failed`.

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

## Wrangler says you must be logged in

**Cause:** Wrangler is trying to use its own login instead of the API token AwaitStep gives it. AwaitStep runs wrangler with a cleaned environment and its own home folder, so no login saved in the container is read, and nothing in the container needs deleting. The usual cause is a connection whose token is no longer valid.

**Fix:**

1. Open **Connections** and check that the Cloudflare account is connected and its token is valid. See [Token Errors](./token-errors.md).
2. Deploy again.

---

## A Worker with the same name already exists

**Cause:** The Worker's name is `awaitstep-<workflowId>`, built from the workflow's ID (lowercased, with other characters replaced by `-`). It does not come from the workflow's name or from `APP_NAME`, so renaming the workflow changes nothing. A clash means a Worker with exactly that name was made in your Cloudflare account some other way.

**Fix:** Delete or rename the conflicting Worker in the Cloudflare dashboard, then deploy again.

---

## The Worker fails at startup, or Cloudflare refuses the number of bindings

**Cause:** Cloudflare limits how long a Worker may take to start and how many bindings (KV namespaces, D1 databases, R2 buckets and so on) it may have. A workflow with very complex generated code, or one that uses many bindings, can pass them.

**Fix:** Simplify the workflow, or use fewer resources: consolidate into fewer namespaces or databases. If the startup error persists on a small workflow, file a bug, as it may be a code generation issue.

---

## A node's settings are incomplete

**Symptom:** The deploy log shows a JavaScript `TypeError` about reading a property of `undefined`.

**Cause:** A node's config has a required field that was left empty, which produced invalid generated code.

**Fix:**

1. Open the workflow canvas.
2. Click the **Check** icon at the bottom right of the canvas and read its errors and warnings.
3. Open each node's panel and fill in all required fields.
4. Deploy again.

---

## The build cannot find a module

**Symptom:** The build step of the deploy fails and the message says it cannot find or resolve a module.

**Cause:** The workflow or a node template imports a module that is not available. This can happen with a custom node whose package is not declared.

**Fix:**

1. Check that the node's packages are listed in the `dependencies` field of its `base.json`.
2. If it is a custom node, make sure every import in its template is declared.

See [Adding Nodes](../contributing/adding-nodes.md) for the dependency rules.

---

## Deployment succeeds but the Worker behaves unexpectedly

**Cause:** The generated code is valid but has a logic error from an expression or your own step code.

**Fix:**

1. Open the generated code preview: click the **View code** icon at the bottom right of the canvas.
2. Review the generated TypeScript for obvious errors.
3. Check that every <code v-pre>{{expression}}</code> reference resolves to the value you expect.
4. Add `console.log` statements to your step modules to debug. They show in the Cloudflare Worker logs. Remove them before the final deploy.

---

## Checking the wrangler version

The image has no `wrangler` command. To run the version AwaitStep pins:

```bash
docker compose exec awaitstep npx --yes wrangler@4.166.0 --version
```

`4.166.0` is the pinned version (`PINNED_WRANGLER_VERSION` in `packages/provider-cloudflare/src/wrangler-exec.ts`). It changes with the AwaitStep release you run, and there is no setting for it.

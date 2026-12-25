---
title: Deploy failures
---

# Deploy failures

A deploy that is refused answers with `{ "error": "…" }`, and the [Deploy page](../deploying/deploy.md#checks-before-a-deploy) shows the same text. Each section below starts with that text.

## `Missing or unresolved environment variables: A, B`

**Cause:** The workflow needs variables that are not set, or are set with no value. The message lists them by name.

**Fix:**

1. Set each variable where the workflow can reach it. The lookup goes workspace first, then project, then organization, and the closest level wins: **Workspace settings**, **Variables** tab; the project's **Variables** page; or **Resources**, **Variables** tab for the organization. You can also set it on the workflow itself: open the canvas menu and choose **Environment variables…**.
2. Give each one a value.
3. Retry the deploy.

See [Secrets and environment variables](../building-workflows/secrets.md).

---

## `This workflow targets X, but this account uses Y`

**Cause:** The workflow was built for one provider and the account you chose belongs to another.

**Fix:** Pick an account for the provider the message names (`X`), or deploy a workflow built for the account's provider (`Y`).

---

## `Nodes not supported by this provider: …`

**Cause:** The workflow uses nodes that the account's provider cannot run. The message names them.

**Fix:** Replace or remove the named nodes, then deploy again.

---

## `Can’t deploy to X: this workflow requires …`

**Cause:** The workflow needs something the target provider cannot supply, for example code that imports a capability only another provider has. The full message is `Can’t deploy to X: this workflow requires <what>. Choose an account that supports it or remove the provider-specific code.` The source check words the same problem as `<requirement> can’t run on cloudflare: <reason>`.

**Fix:** Choose an account on a compatible provider, or remove the provider-specific code the message names.

---

## `This API token is wrong or has expired.`

**Cause:** Before it deploys, AwaitStep checks the account with Cloudflare, and Cloudflare refused the token. It was revoked, expired, or replaced. `Couldn’t check the API token with Cloudflare.` means the check could not reach Cloudflare. See [Token errors](./token-errors.md).

For a connection made by signing in with Cloudflare, the two messages are `Cloudflare no longer accepts this sign-in. Reconnect the account.` and `Couldn’t reach Cloudflare to check the account.` For the first, sign in again from **Connections**.

**Fix:**

1. Open **Connections** in the organization sidebar.
2. Choose **Replace token** on the failing account.
3. Paste a new API token and confirm.

See [Token errors](./token-errors.md) for the full list of required Cloudflare permissions.

---

## Every deploy fails while fetching wrangler

**Cause:** The Docker image does not include wrangler, so each deploy fetches it with `npx`. The container needs outbound access to the npm registry. When it has none, the deploy log ends with `npm error` lines. A source install uses its own copy of wrangler and does not need this.

**Fix:** Check that the container can reach the registry:

```bash
docker compose exec awaitstep curl -sI https://registry.npmjs.org/wrangler
```

See [Wrangler errors](./wrangler-errors.md) for the rest.

---

## `IR validation failed`

**Cause:** The workflow has validation errors, for example a broken expression reference or a disconnected node.

**Fix:** The response carries a `details` list of the errors. Open the canvas and address each one:

- Fix broken expression references (<code v-pre>{{unknownNode.field}}</code> pointing to a removed node).
- Connect all nodes. Every node must be reachable from the entry node.

---

## `Compile error in <path>: …`

**Cause:** A source file does not compile, so the deploy is refused before anything is built. The path names the file and the text after the colon is the compiler's message.

**Fix:** Open **Code**, fix the file (the **Problems** panel lists these), save, and deploy again.

---

## `Bundle validation failed: …`

**Cause:** The generated bundle did not pass the check made before the deploy. The text after the colon says why.

**Fix:** Read the message, fix the node or file it names, and deploy again.

---

## `<path> imports #awaitstep/trigger, but this workflow has no Trigger node`

**Cause:** A handler file imports the Trigger node's generated module, but the workflow's node was removed. The module only exists while the node does.

**Fix:** Add the node back with **Add trigger**, or change the file so it no longer imports `#awaitstep/trigger`. See [Trigger node and handlers](../building-workflows/handlers.md#what-happens-when-a-handler-stops-calling-the-node).

---

## `The Trigger node checks inputs with zod 4, and this workflow asks for zod …`

**Cause:** The node's input checks need one major version of `zod` (and of `re2js`), and the project's `package.json` pins another.

**Fix:** Use a range for the version the message names, or remove the Trigger node.

---

## `Import "…" in … reaches outside the project` / `The bundle reaches outside the project`

**Cause:** A step body, project file or dependency imports a path above the project root (`'../../config.json'` from a top-level file), an absolute path, or a bare package that only exists outside the project. The deploy would pick that file up from the machine doing the build, so it is refused. The first message comes from the check on your source and names the file and specifier. The second comes from the check on the real build directory.

**Fix:** Move the file into the project and import it with `#app/` (or a relative path that stays inside), or add the package as a dependency. The source check reads raw text, so an escaping specifier in a comment or string is reported too. Remove it.

## `Couldn’t check that the bundle stays inside the project: …`

**Cause:** The build itself failed before it could be checked, most often an import of a file that does not exist. The text after the colon is the bundler's own error.

**Fix:** Correct the import it names. A build that cannot be checked is never deployed.

---

## `<name> isn't deployed to <account>. Deploy it there first.`

**Cause:** A Call Workflow or Call Function node picked a workflow or function on AwaitStep that has no successful deploy on the account you are deploying to. The deploy binds what is live there, so there is nothing to bind.

**Fix:** Deploy the target to that account first, then deploy this one again. A save warns with the same message.

## `<name> was deployed before AwaitStep kept its class`

**Cause:** The picked workflow's live deploy on that account is older than this version of AwaitStep, which now records the class each deploy exports. Cloudflare needs the class to bind it.

**Fix:** Deploy the target to that account again, then this one.

## `Call Workflow nodes "A" and "B" both use the binding "…" for different targets`

**Cause:** Two call nodes reach different targets through the same Cloudflare binding name, usually because **Binding** under Advanced was set to the same name on both.

**Fix:** Change **Binding** on one of them, or clear it to use the default, which never clashes. See [Call Workflow](../building-workflows/sub-workflows.md).

## `Binding 'DB' has the same name as a variable or secret`

**Cause:** A binding and one of the workflow's variables or secrets have the same name. Both would be read as `env.DB`, so one would hide the other.

**Fix:** Rename the binding (in Bindings, `providers/cloudflare.ts` or the accessor call) or the workflow's variable. See [Binding detection](../concepts/deploy-pipeline.md#binding-detection).

## `Binding "…" uses a name AwaitStep keeps for itself`

**Cause:** A binding declared on the canvas or in `providers/cloudflare.ts` is named `WORKFLOW` or starts with `AWAITSTEP_` (in any case). AwaitStep binds those names on the Worker itself.

**Fix:** Rename the binding.

## `This calls "X", which is the one it is in`

**Cause:** A Call Workflow or Call Function node names the workflow or function it sits in, by its id or by the name it is deployed as. Each run would start another run, with nothing to stop it. A save warns about it; a deploy, a test session and a local run refuse it.

**Fix:** Point the node at a different workflow or function. To repeat work, use a [Loop](../building-workflows/loops.md) node instead. See [Call Workflow](../building-workflows/sub-workflows.md#calls-that-loop-back).

---

## A deploy was cancelled

**Cause:** Someone pressed **Cancel deploy** on the [Deploy page](../deploying/deploy.md#cancel-a-deploy), or called `POST /workflows/:workflowId/deployments/:deploymentId/cancel`. The stream reports `CANCELLED` and the deployment's status is `cancelled`.

A deploy can be cancelled only before the upload starts. After that the call answers `409`. See [Deploy pipeline](../concepts/deploy-pipeline.md#cancelling-a-deploy).

**Fix:** Deploy again when you are ready.

---

## Deploys answer `429`

**Cause:** `POST /deploy` and `POST /deploy-stream` are limited to 10 per minute per user.

**Fix:** Wait for the time in the `Retry-After` header, then deploy again.

---

## Deploy finishes but the workflow does not run as expected

**Cause:** The deploy finished and the Worker exists, but a run fails or the Worker's URL answers with an error.

**Fix:**

1. Check the Cloudflare dashboard under Workers & Pages to confirm the Worker was created.
2. Open the run in AwaitStep and read the step's error. For the Worker's own URL, check its logs in the Cloudflare dashboard.
3. If the error comes from your own code, fix the module under `handlers/` or `steps/` in **Code** (the **Problems** panel lists what it can find) and deploy again.

---

## The deploy stream stopped before it finished

**Cause:** The Server-Sent Events stream from `deploy-stream` was interrupted, for example by a network issue or a proxy timeout.

**Fix:** The deploy may have finished or still be running. Check the workflow's deployments with a key that has `runs:read`:

```bash
curl http://localhost:8080/api/workflows/<id>/deployments \
  -H "Authorization: Bearer ask_yourkey"
```

A row with status `success` is live. `deploying` and `uploading` are still in progress. If no deployment record exists, deploy again.

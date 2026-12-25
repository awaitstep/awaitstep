---
title: Testing
---

# Testing

You can try a workflow before you deploy it. Try one step on its own in your browser, or start a test session that runs the whole workflow.

## Try one step

Open a step's file in the [Code view](./code-view.md) and press `Alt` + `Enter` (`Option` + `Enter` on a Mac). The **Quick test** tab opens and runs the step's default function. The **Test step** button does the same.

The step runs in your browser, not on a server. It uses the text in the editor, saved or not, and it stops after 10 seconds.

The tab has three argument boxes, one tab each, all JSON:

| Box      | What the step receives                                                                           |
| -------- | ------------------------------------------------------------------------------------------------ |
| `inputs` | What earlier steps returned. The box starts with the names the step reads from it.               |
| `env`    | The workflow's variables. Secrets and linked variables start blank, and `env` is not remembered. |
| `event`  | The trigger event, for example `{ "payload": { "userId": "u_1" } }`.                             |

**Reset inputs** puts the `inputs` box back to its starting shape. The result shows **Returned** with the value, **Threw** with the error message, or **Timed out**, plus the duration and anything the step wrote to the console. **Copy result** copies the value, or the error.

Quick test runs one file on its own, so it refuses some files and says why:

- A file with no default export.
- A file that still has an import once its types are removed, whether it is an `#app/` file, a `#modules/` module or an npm package. Quick test does not resolve imports.
- A file that exports more than its default function.

Use a test session when the step needs imports, or when you want to see how steps fit together.

## Test sessions

A test session runs your saved workflow without deploying it. Nothing is deployed, and no Cloudflare account is involved. Use it to see a whole run, with its steps, retries, output and errors.

### Start one

Click **Test workflow** at the bottom of the canvas, or in the top bar in Code. A test session needs a saved version, and the button is off, with the reason in its tooltip, if the workflow has none, if you can only view it, or if a [Hyperdrive](#hyperdrive) binding has no test database. The test run panel opens under the graph on the canvas, and in the bottom panel in Code as the **Test session** tab.

In the panel, **Start** starts the session. While it starts, the panel shows where it is and how long it has taken, and the button reads **Cancel**. A running session shows **Stop**. You can close the panel while a session runs: **Show test** brings it back.

A session runs your saved files, not unsaved edits. The panel says so, and once the session runs it shows the time it started from.

### Send a trigger

The **Payload** box takes JSON up to 100 KB. An empty box sends `{}`. Click **Run** to send it. The payload is sent as the body of a POST to the session's `handlers/fetch.ts`. With the default handler, it becomes `event.payload`.

With a [Trigger node](./handlers.md) that declares inputs, the payload is checked against them as a request body would be, and a payload that breaks them answers `422` with each field named. The session always sends a `POST`, so a node set to another method answers `405`, and a node with HTTP off answers `404`. Use `POST` while you test.

In Code, with a file open that is not a step, `Alt` + `Enter` starts the session if it needs to, or restarts one that is behind, and sends the payload in one go.

The panel has three panes:

- **Payload**, where you type the payload and click **Run**.
- **Run**, the run the trigger started.
- **Output**, the worker's console output with a time on every line and a filter. The answer to the trigger shows here too. **stderr** shows only error output. The newest line stays in view until you scroll up, and **Latest** takes you back to it.

On a narrow window the Run pane opens over Output from a button in Output's header. A function has no Run pane, because a function answers in the request and has no run to follow.

### The Run pane

The Run pane shows the run's status and its steps as they happen: each step's attempts, errors and output. Pick a step to read its detail. Step output is cut at 8 KB, and a test session leaves the values of the workflow's secrets out of what it shows, as `[secret]`.

To watch an earlier run, pick it from the list at the top, or paste an instance id and press Enter.

While a run is not finished and its session is up, the pane offers:

- **Terminate** ends that one run. The session stays up. It shows only on runners that can end a single run.
- **Send an event** wakes a [Wait for Event](./sleeping.md) step. Type the event type, or pick one the workflow waits for, add a JSON payload and click **Send event**. The form is hidden when the workflow has no Wait for Event step.

The same two actions are available over the API. A key needs `workflows:run`:

```bash
curl -s -X POST "$API/test-sessions/$SESSION_ID/instances/$INSTANCE_ID/events?projectId=$P" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"type":"approved","payload":{"by":"sam"}}'
```

The event type is 1 to 100 letters, digits, `-` or `_`. The answer is `{ "status": …, "body": … }`, with the worker's own reply. It answers `400` when the workflow has no Wait for Event step and `409` when the graph changed since the session started. See [Test sessions](../api/rest.md#test-sessions) for the other endpoints.

### Schedules

When the session's saved code has [schedules](../deploying/schedules.md#try-schedules-in-a-test-session), its header shows **Start schedule**. The session then fires each schedule at its cron time, in its timezone and with its inputs, until you click **Stop schedule** or the session ends. The header shows when the next one is due.

### Saved changes and restarts

Saving while a session runs does not change that session. The panel says "Changes were saved after this session started. Restart to run them." and offers **Restart**. If you have unsaved edits, it offers **Save and restart**. A restart stops the session and starts a new one from the saved files.

Running or triggering with unsaved files asks "Save before running?" first. **Save and run** saves, restarts the session and runs. **Run saved files** goes ahead without them.

### Hyperdrive

KV, D1, R2 and queues are emulated in a test session and start empty. Hyperdrive has no local stand-in, so the session connects straight to a database you choose. Until you set one, **Test workflow** is off and its tooltip names the binding.

To set it, open **Bindings** on the canvas, find the Hyperdrive binding (one that only project files or the Library use is listed too) and click **Set test database**. Paste a connection string:

```
postgres://user:password@host:5432/database
```

- The AwaitStep server must be able to reach the database. An address that only works on your own computer or inside a private network the server is not in will not do.
- Use the database your Hyperdrive config points to in production, or a replica of it. Test runs read and write real data there. A read-only user or a replica keeps a test from changing anything.
- Postgres and MySQL both work. Add `?sslmode=require` (Postgres) or `?ssl-mode=REQUIRED` (MySQL) when the database only takes encrypted connections. Other options after the `?`, such as a certificate file, are refused. Special characters in the user, password and database name must be URL-encoded, so a `%` is written `%25`.

Each workflow has its own. The connection string is stored encrypted and is not shown again: to change it, enter a new one. A session that is already running keeps the one it started with until you restart it. Your workflow's code can read it in a session, as it can read a secret, and the session's output shows it as `[secret]`. Deployed runs never use it. They go through Hyperdrive as before.

### Limits

A session ends when it has been idle too long or has lived its longest. By default that is 5 minutes idle and 30 minutes in all. By default a person can hold one session at a time. Starting a session on one workflow stops the one you left running on another. An API key cannot do that, and has to stop the older session first.

The operator can change the limits, or turn test sessions off. On a self-hosted install, see [Test sessions](../installation/environment-variables.md#test-sessions) for the variables.

### Self-hosted installs

On a self-hosted install, a test session runs on the AwaitStep server itself. The panel says "Running on this machine". AwaitStep installs the workflow's npm packages, then starts a local `wrangler dev` process in the container. The server needs to reach the npm registry if the workflow has packages. Test sessions need no Cloudflare account.

## What tests do not do

- A test run is not a deployed run. It shows in the Run pane, not on the workflow's **Runs** tab.
- A test session is not a deployment. It has no public URL and is gone when the session ends.
- A test run does real work. It sends the emails and calls the APIs its steps describe, using the workflow's variables.
- On a self-hosted install, a test session doesn't run other workflows or functions. A step that calls one can fail, or show as **Succeeded** although nothing ran. The panel names those steps. Deploy to test them.
- Unsaved edits are not in a test session. Save first, or let Run ask you to.

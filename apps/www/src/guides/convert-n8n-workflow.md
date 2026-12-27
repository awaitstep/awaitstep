---
title: Convert an n8n workflow to Cloudflare Workflows
description: Export your n8n workflow and have Claude Code rebuild it as code on your own Cloudflare account. With a real example, and what changes.
date: 2026-12-27
order: 2
draft: true
---

You export a workflow from n8n, and Claude Code rebuilds it in AwaitStep. You still get a canvas, but every step is TypeScript you can read, and it runs on your own Cloudflare account.

Moving pays off when much of your logic sits in Code nodes, or when messages reach a waiting run at any moment. Stay with n8n if you rely on its ready-made app nodes. Its AI agents with tools or memory don't convert.

<!-- VIDEO: 60 to 90 second clip goes here -->

<!-- BEFORE THIS SHIPS: the n8n version was tested in n8n 3.7.6 and the conversion in a local test session, both with a stand-in for DeepSeek. The conversion follows the n8n skill of sc-915, so that has to be in the release. Then run the prompt with Claude Code on 2.1.0. -->

## What you need

- AwaitStep with your Cloudflare account and Claude Code connected: [Install AwaitStep](/guides/self-host-docker-claude-code). Give Claude Code **Full access** to one workspace.
- The right to export and unpublish the workflow in n8n.
- The keys your n8n credentials hold. An export doesn't contain them.

## The example

Our example is a chat with DeepSeek. Each chat is one run:

1. A request starts the chat and gets its id back.
2. The run waits for a message, sends it to DeepSeek with the last ten turns, and saves the reply.
3. It waits again, until someone ends the chat or five minutes pass.

A second address returns the chat so far. In n8n this takes 24 nodes. This is the middle of it:

[![Part of the n8n canvas: a Wait node called Next message, three If nodes, and two lines that lead back to the Wait node](/guides/n8n-chat-canvas.webp)](/guides/n8n-chat-canvas.webp)

## 1. Export it from n8n

Open the workflow in n8n, open the menu at the top right and choose **Download**. You get a JSON file.

> **Careful: look through the file first.** n8n leaves out the values of credentials, but not a key someone typed into a node, or saved test data.

## 2. Ask Claude to convert it

Start `claude` in the folder with the file and paste this:

```text
Convert the n8n workflow in live-chat.json to AwaitStep.
First list every n8n node and what it becomes.
Tell me what has no equivalent, and wait for my answer.
Then build it and check it, but don't test or deploy it yet.
```

<!-- RUN: check Claude's own list for this export against the table below. -->

Claude gets its instructions for this from AwaitStep. These are the main parts of our chat in both tools:

| In n8n                                    | In AwaitStep                                            |
| ----------------------------------------- | ------------------------------------------------------- |
| Webhook, Respond to Webhook               | The **Trigger**. It answers with the run's id           |
| Wait, "On webhook call", and the If after | **Wait for Event**, with a path for the timeout         |
| A line back to the Wait node              | **Loop**, with an **Exit** for each way out             |
| If                                        | **Branch**                                              |
| HTTP Request and the nodes around it      | A **Step** that asks DeepSeek, inside a **Try / Catch** |
| Data Table and an hourly clean-up         | Cloudflare KV, where a chat expires after 24 hours      |
| A second Webhook for reading the chat     | `handlers/fetch.ts`                                     |
| The DeepSeek credential                   | The secret variable `DEEPSEEK_API_KEY`                  |

## 3. Compare the canvas with n8n

Open the workflow in AwaitStep and click **Open editor**. Ours has 13 nodes besides the trigger:

[![The chat on the AwaitStep canvas: a loop that waits for the next message, then ends the chat or asks DeepSeek and saves the turn](/guides/live-chat-canvas.webp)](/guides/live-chat-canvas.webp)

Three parts look different from n8n:

- **The loop.** In n8n a line leads back to the Wait node. Here the **Loop** holds everything that repeats, and an **Exit** ends it.
- **The history stays in the run.** `save_turns` only writes a copy to KV, for whoever reads the chat.
- **A failed call has its own path.** If DeepSeek fails twice, the `catch` path adds the error to the chat. Then the chat goes on.

Check these in yours:

- **Lists.** n8n runs a node once for every item. AwaitStep runs a step once, so a list needs a **Loop** or a loop in the step's code.
- **Retries.** A step retries twice by default. Turn that off for anything that must not happen twice, such as a payment.
- **Time zones.** Schedules use UTC unless you pick a time zone.

## 4. Review the generated code

An n8n export is JSON, which is hard to review. AwaitStep turns the canvas into TypeScript on every save, and that is what gets deployed to your account. This is the loop of our chat, with left-out lines marked `…`:

```ts
export default defineWorkflow<Env>({
  id: 'Live_chat',
  async run(flow) {
    const env = flow.env
    const event = flow.event
    // … open_chat and history

    await flow.block('chat_loop (chat_loop)', async () => {
      let _loop_i = 0
      for (let _loop_turns = 1; true; _loop_turns++) {
        // …
        const next_message = await waitForEventOrTimeout(
          flow,
          `next_message (next_message) [${_loop_i}]`,
          {
            type: 'chat-message',
            timeout: '5 minutes',
          },
        )
        if (typeof next_message === 'symbol') {
          break
        } else {
          if (next_message.payload?.end === true) {
            break
          } else if (
            typeof next_message.payload?.message === 'string' &&
            next_message.payload.message.trim() !== ''
          ) {
            try {
              const ask_deepseek = await flow.step(
                `ask_deepseek (ask_deepseek) [${_loop_i}]`,
                {
                  retries: { limit: 1, delay: '2 seconds', backoff: 'constant' },
                  timeout: '25 seconds',
                },
                (ctx) =>
                  $ask_deepseek(stepArgs({ env, event, inputs: { turns, next_message }, ctx })),
              )
              // …
              turns.push({ round: turns.length, ...ask_deepseek })
              // …
            } catch (err) {
              // … add_error
            }
            // … save_turns
          }
        }
        _loop_i++
      }
    })

    // … close_chat
  },
})
```

It follows the canvas: a loop, a wait of five minutes, two ways out, and a `try` around the call to DeepSeek.

To read yours, open the **Code** view and click **Files**. Then open **Generated**, `awaitstep`, `workflow.ts`. The file is read-only, because the canvas writes it again on every save.

> **Careful: secrets.** Type their values yourself, in the workflow's variables. Don't paste them into the chat.

## 5. Test it

Click **Test workflow** in the editor. A test deploys nothing, and KV starts empty. Calls to other services are real, so our chat needs a working DeepSeek key.

When the run waits, use **Send an event** with the type `chat-message` and this payload:

```json
{ "message": "What is a durable workflow?" }
```

Send a second message that builds on the first, to see that the history goes along. Then send `{ "end": true }`.

<!-- RUN: check the steps above on 2.1.0, with the exact labels. -->

## 6. Deploy it and start a chat

Click **Deploy**, or ask Claude to do it. The workflow gets a Worker of its own in your Cloudflare account.

Copy the **Run URL** from the workflow's page. Call it with an [API key](https://docs.awaitstep.dev/api/keys) that has `workflows:run`:

```bash
curl -X POST "$RUN_URL" -H "Authorization: Bearer $AWAITSTEP_API_KEY"
```

The answer holds an `instanceId`, the chat's id. You send messages with it:

```bash
curl -X POST "$RUN_URL" \
  -H "Authorization: Bearer $AWAITSTEP_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{
    "action": "send-event",
    "instanceId": "the-chat-id",
    "type": "chat-message",
    "payload": { "message": "Hello" }
  }'
```

Each reply shows in the run, under the **Runs** tab.

> **It's private from the start.** An n8n webhook is open to anyone with its address until you add authentication. A workflow in AwaitStep has no public address until you give it one.

## 7. Let your app read the replies

Your app reads them at `/messages`, which is part of the workflow's own Worker. So the workflow needs a public address. Anyone with that address can use it, so add a check first:

```text
Before I give this workflow a public address:
refuse every request without the token in CHAT_TOKEN.
That includes starting a chat, sending a message and reading one.
```

Deploy that. Then turn on the **workers.dev subdomain** under **Preview & access** on the Deploy page, or add a route. From then on, your app calls that address and sends the token with every request.

> **The Run URL stops working for this workflow.** It doesn't pass the token on.

## 8. Switch over

1. **Point your app at the new address.** The requests look different, so change them too.
2. **Let the open runs in n8n finish.** They don't move.
3. **Unpublish the workflow in n8n.** If yours runs on a schedule, do this before the new schedule goes live, or both run.

Data doesn't move by itself. If you need what is in a Data Table, export it first.

> **To go back,** publish the n8n workflow again and point your app at its address.

## What is different

We tested both versions with a stand-in for DeepSeek, and the outcome is the same. These are the main differences:

- **Replies.** An n8n Wait node can answer a message with the reply itself. Here your app reads the reply a moment later, and KV can lag up to a minute.
- **A message sent too early.** n8n refuses it with a 409 while it writes a reply. In Cloudflare Workflows the message waits its turn.
- **One address.** In n8n every chat has its own address. Here it's one address plus the chat's id. The id is not a password, so keep the check from step 7.
- **Old chats.** n8n needs a schedule that deletes them. In KV they expire after 24 hours.

## If something goes wrong

- **The workflow's own address doesn't answer.** It has none until you turn one on. See step 7.
- **A chat you just started gives a 404.** KV lags a little. Try again after a moment.
- **The check names a node that isn't installed.** Claude used a node from the marketplace. Install it and check again.
- **Everything happens twice.** The workflow is still published in n8n.
- **Claude says a permission is missing.** Connect again from `/mcp` and pick **Full access** on the workspace.
- **The deploy fails.** See [Deploy failures](https://docs.awaitstep.dev/troubleshooting/deploy-failures).

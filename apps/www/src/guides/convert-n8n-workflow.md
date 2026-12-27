---
title: Convert an n8n workflow to Cloudflare Workflows
description: Export your n8n workflow and have Claude Code rebuild it as code on your own Cloudflare account. With a real example, and what changes.
date: 2026-12-27
order: 2
draft: true
---

This guide is for you if you have a workflow in n8n and want it as code that runs on your own Cloudflare account. You export it from n8n, and Claude Code rebuilds it in AwaitStep. You still get a canvas, and every step is TypeScript you can read and change.

There is no import button. Claude reads the export and builds the workflow again, so plan time to check its work.

<!-- VIDEO: 60 to 90 second clip goes here -->

<!-- BEFORE THIS SHIPS: the n8n version was tested in n8n 3.7.6 and the conversion in a local test session, both with a stand-in for DeepSeek. The conversion follows the n8n skill of sc-915, so that has to be in the release. Then run the prompt with Claude Code on 2.1.0. -->

## Should you move it?

Moving pays off when messages can reach a waiting run at any moment, or when most of your logic already sits in Code nodes. It also suits you if you already use Cloudflare.

Stay with n8n if you build everything without code, or lean on its many ready-made app nodes and AI agents. An n8n agent with tools or memory doesn't convert. You'd have to write that part again.

## What you need

- An AwaitStep instance with your Cloudflare account and Claude Code connected: [Install AwaitStep](/guides/self-host-docker-claude-code). Give Claude Code **Full access** to one workspace.
- The right to export and unpublish the workflow in n8n.
- The keys your n8n credentials hold. An export doesn't contain them.

## The example: a live chat

Our example is a chat with DeepSeek. Each chat is one run:

1. A request starts the chat and gets its id back.
2. The run waits for a message. After five quiet minutes it closes the chat.
3. It sends the message to DeepSeek with the last ten turns, saves the reply and waits again.
4. The message `{ "end": true }` closes the chat right away.

A second address returns the chat so far, for 24 hours.

We built it in both tools, using only n8n's own nodes and no Code node. In n8n it takes 24 nodes. This is the middle of it:

[![Part of the n8n canvas: a Wait node called Next message, three If nodes, and two lines that lead back to the Wait node](/guides/n8n-chat-canvas.webp)](/guides/n8n-chat-canvas.webp)

## 1. Export it from n8n

Open the workflow in n8n, open the menu at the top right and choose **Download**. You get a JSON file.

Look through the file before you share it. n8n leaves the values of credentials out, but not a key someone typed into a node, or saved test data.

## 2. Ask Claude to convert it

Start `claude` in the folder with the file and paste this:

```text
Convert the n8n workflow in live-chat.json to AwaitStep.
First list every n8n node and what it becomes.
Tell me what has no equivalent, and wait for my answer.
Then build it and check it, but don't test or deploy it yet.
```

AwaitStep gives Claude its instructions for this over the connection, so you don't have to explain how.

<!-- RUN: check Claude's own list for this export against the table below. -->

These are the main parts of our chat in both tools:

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

## 3. Read what Claude built

Open the workflow in AwaitStep and click **Open editor**. Ours has 13 nodes besides the trigger:

[![The chat on the AwaitStep canvas: a loop that waits for the next message, then ends the chat or asks DeepSeek and saves the turn](/guides/live-chat-canvas.webp)](/guides/live-chat-canvas.webp)

Three parts look different from n8n:

- **The loop.** In n8n a line leads back to the Wait node. Here the **Loop** holds everything that repeats, and an **Exit** ends it.
- **The history stays in the run.** The `history` step keeps the turns, and `save_turns` writes a copy to KV for whoever reads the chat. KV can return an older copy just after a write, so the run doesn't read it back.
- **A failed call has its own path.** If DeepSeek fails twice, the `catch` path adds the error to the chat, and the chat goes on.

### The code it compiles to

An n8n export is JSON, which is hard to review. In AwaitStep, every save turns the canvas into TypeScript, and that is what gets deployed to your account. This is the loop of our chat. We left out some lines, marked with `…`:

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
            await flow.step(
              `save_turns (save_turns) [${_loop_i}]`,
              { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
              (ctx) => $save_turns(stepArgs({ env, event, inputs: { open_chat, turns }, ctx })),
            )
          }
        }
        _loop_i++
      }
    })

    // … close_chat
  },
})
```

It follows the canvas: a loop, a wait of five minutes, two ways out, and a `try` around the call to DeepSeek. Most steps keep their code in a file of their own. Short inline ones, such as `turns.push`, appear right here.

To read yours, open the **Code** view and click **Files**. Then open **Generated**, `awaitstep`, `workflow.ts`. The file is read-only, because the canvas writes it again on every save.

### What to check

Look at these in yours:

- **Lists.** n8n runs a node once for every item it gets. AwaitStep runs a step once, so a list needs a **Loop** or a loop in the step's code.
- **Retries.** An n8n node tries once unless you turn on **Retry On Fail**. A step in AwaitStep retries twice by default. Turn that off for anything that must not happen twice, such as a payment.
- **Time zones.** Schedules in AwaitStep use UTC unless you pick a time zone.

Then type the values of your secrets yourself, in the workflow's variables. Don't paste them into the chat.

## 4. Test it

Click **Test workflow** in the editor. A test deploys nothing, and KV starts empty. Calls to other services are real, so our chat needs a working DeepSeek key.

When the run waits, use **Send an event** to send a message. The type is `chat-message` and the payload is:

```json
{ "message": "What is a durable workflow?" }
```

Send a second message that builds on the first, to see that the history goes along. Then send `{ "end": true }`.

<!-- RUN: check the steps above on 2.1.0, with the exact labels. -->

## 5. Deploy it

Ask Claude to deploy it, or click **Deploy**. The workflow gets a Worker of its own in your Cloudflare account.

**It's private from the start.** An n8n webhook is open to anyone with its address until you add authentication. A workflow in AwaitStep has no public address until you give it one. Your app starts it through your AwaitStep instance, with an [API key](https://docs.awaitstep.dev/api/keys) that has `workflows:run`.

Copy the **Run URL** from the workflow's page and start a chat:

```bash
curl -X POST "$RUN_URL" -H "Authorization: Bearer $AWAITSTEP_API_KEY"
```

The answer holds an `instanceId`. That is the chat's id, and you send messages with it:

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

You can see each reply in the run, under the **Runs** tab.

**To read replies from your app,** the workflow needs an address, because `/messages` is part of its own Worker. Turn on the **workers.dev subdomain** under **Preview & access** on the Deploy page, or add a route. That opens the whole workflow to anyone with the address, so add a check first:

```text
Before I give this workflow a public address:
refuse every request without the token in CHAT_TOKEN.
That includes starting a chat, sending a message and reading one.
```

From then on, your app calls the workflow's own address and sends the token with every request. The Run URL no longer works for it, because it doesn't pass the token on.

## 6. Switch over

1. **Point your app at the new address.** The requests look different, so change them too.
2. **Let the open runs in n8n finish.** They don't move.
3. **Unpublish the workflow in n8n.** If yours runs on a schedule, do this before the new schedule goes live. Otherwise both run, and every message is sent twice.

Your data doesn't move by itself. Our chats are gone after a day, so there is nothing to move. If you need what is in a Data Table, export it first.

**To go back,** publish the n8n workflow again and point your app at its address.

## What is different

We tested both versions with a stand-in for DeepSeek. The outcome is the same: the history, the closing after five minutes, the retry when DeepSeek fails. These things differ:

- **A message sent too early.** While n8n is writing a reply, it refuses the next message with a 409, and the sender must try again. In Cloudflare Workflows the message waits its turn.
- **Who can reach it.** The n8n webhooks are public until you add authentication. The AwaitStep workflow is private until you open it.
- **One address.** In n8n every chat gets its own address for messages. Here it's one address plus the chat's id. The id is not a password: once the address is public, anyone with the id can read the chat and write in it, unless you add a check.
- **An empty reply.** AwaitStep asks DeepSeek once more. The n8n version saves it as an error.
- **Reading right after a reply.** KV can lag behind, sometimes by a minute, so your app may not see the last turn right away. Just after the start it can get a 404. Try again after a moment.
- **Old chats.** Rows in a Data Table don't expire, so n8n needs a schedule that deletes them. KV does it by itself.

One thing is easier in n8n. Its Wait node can answer a message with the reply itself. A workflow in AwaitStep answers at once, and your app reads the reply a moment later.

## If something goes wrong

- **The workflow's own address doesn't answer.** It has none until you turn one on. See step 5.
- **The check names a node that isn't installed.** Claude used a node from the marketplace. Install it in AwaitStep and check again.
- **Everything happens twice.** The workflow is still published in n8n.
- **Claude says a permission is missing.** Connect again from `/mcp` and pick **Full access** on the workspace.
- **The deploy fails.** See [Deploy failures](https://docs.awaitstep.dev/troubleshooting/deploy-failures).

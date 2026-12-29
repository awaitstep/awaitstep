---
title: Convert an n8n workflow to Cloudflare Workflows
description: Export your n8n workflow and have Claude Code rebuild it as code on your own Cloudflare account. With a real example, and what changes.
date: 2026-12-27
order: 2
topic: n8n
thumb: /guides/live-chat-thumb.webp
draft: false
---

AwaitStep has a canvas too, but every step on it is TypeScript you can read and change.

Moving pays off when much of your logic sits in Code nodes, or when messages reach a waiting run at any moment. Stay with n8n if you rely on its ready-made app nodes. Its AI agents with tools or memory don't convert.

<!-- VIDEO: 60 to 90 second clip goes here -->

<!-- The canvas and code are our own live chat, not the output of the prompt in step 2. QA, 2026-12-28, on 2.1.0 built from its tag: works up to the deploy, with a stand-in for DeepSeek. The token check of step 7 was tried in a test. Not checked: the deploy, the Run URL, the public address, the switch and the real Claude Code program. Add `updated` once those are done. -->

## What you need

- AwaitStep with your Cloudflare account and Claude Code connected: [Install AwaitStep](/guides/self-host-docker-claude-code). Give Claude Code **Full access** to one workspace.
- The right to export and unpublish the workflow in n8n.
- The keys your n8n credentials hold. An export doesn't contain them.

## The example

Our example is a chat with DeepSeek. Each chat is one run:

1. A request starts the chat and gets its id back.
2. The run waits for a message, sends it to DeepSeek with the last ten turns, and saves the reply.
3. It waits again, until someone ends the chat or five minutes pass.

A second address returns the chat so far. In n8n this takes 24 nodes:

[![The whole chat in n8n: one row starts a chat and loops back to a Wait node, a second row reads a chat, and a third deletes old chats every hour](/guides/n8n-chat-canvas.webp)](/guides/n8n-chat-canvas.webp)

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

Claude gets its instructions for this from AwaitStep. After its list it asks a few questions. For a chat like ours, answer:

```text
Use AwaitStep's own replies, not n8n's.
Keep the chats in KV.
Use one workflow, also for reading a chat.
Pick a DeepSeek model that is available now.
```

> **KV or D1?** Claude may advise D1, because KV can show a reply a minute or more late. We chose KV because it deletes old chats by itself.

These are the main parts of our chat in both tools:

| In n8n                                    | In AwaitStep                                       |
| ----------------------------------------- | -------------------------------------------------- |
| Webhook, Respond to Webhook               | The **Trigger**. It answers with the run's id      |
| Wait, "On webhook call", and the If after | **Wait for Event**, with a path for the timeout    |
| A line back to the Wait node              | **Loop**, with an **Exit** for each way out        |
| If                                        | **Branch**                                         |
| HTTP Request and the nodes around it      | A **Step** that asks DeepSeek and saves the turn   |
| Data Table and an hourly clean-up         | Cloudflare KV, where a chat expires after 24 hours |
| A second Webhook for reading the chat     | `handlers/fetch.ts`                                |
| The DeepSeek credential                   | A secret variable                                  |

## 3. Compare the canvas with n8n

Open the workflow in AwaitStep and click **Open editor**. Claude may split the chat into more steps than we did: in our test it made 14 nodes. This is our own version, with 8 nodes besides the trigger:

[![The chat on the AwaitStep canvas: open_chat leads to a loop that waits five minutes for a message, then asks DeepSeek or exits. After the loop, close_chat runs](/guides/live-chat-canvas.webp)](/guides/live-chat-canvas.webp)

Three parts look different from n8n:

- **The loop.** In n8n a line leads back to the Wait node. Here the **Loop** holds everything that repeats, and an **Exit** ends it.
- **One step asks DeepSeek.** In n8n that takes seven nodes. Here `ask_deepseek` reads the history, calls DeepSeek and saves the turn.
- **A failed call doesn't end the chat.** If DeepSeek fails twice, the step saves the error and the chat goes on.

> **Careful: very quick messages.** Our chat reads its history from KV, which can return an older copy just after a write. In our test, Claude kept the history in the run instead, which avoids this.

Check these in yours:

- **Lists.** n8n runs a node once for every item. AwaitStep runs a step once, so a list needs a **Loop** or a loop in the step's code.
- **Retries.** A step retries twice by default. Turn that off for anything that must not happen twice, such as a payment.
- **Time zones.** Schedules use UTC unless you pick a time zone.

## 4. Review the generated code

An n8n export is JSON, which is hard to review. AwaitStep turns the canvas into TypeScript on every save, and that is what gets deployed to your account. Our chat becomes this:

```ts
export default defineWorkflow<Env>({
  id: 'DeepSeek_live_chat',
  async run(flow) {
    const env = flow.env
    const event = flow.event
    const open_chat = await flow.step(
      'open_chat (open_chat)',
      { retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' } },
      (ctx) => $open_chat(stepArgs({ env, event, inputs: {}, ctx })),
    )

    await flow.block('chat_loop (chat_loop)', async () => {
      let _loop_i = 0
      for (let _loop_turns = 1; true; _loop_turns++) {
        if (_loop_turns > 200)
          throw Object.assign(
            new Error(
              'Loop "chat_loop" stopped after 200 iterations. Its condition never became false; raise Most iterations if it needs more.',
            ),
            { name: 'NonRetryableError' },
          )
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
          } else {
            await flow.step(
              `ask_deepseek (ask_deepseek) [${_loop_i}]`,
              { retries: { limit: 2, delay: '2 seconds' }, timeout: '25 seconds' },
              (ctx) =>
                $ask_deepseek(
                  stepArgs({
                    env,
                    event,
                    inputs: { open_chat, next_message, index: _loop_i },
                    ctx,
                  }),
                ),
            )
          }
        }
        _loop_i++
      }
    })

    flow.mark('close_chat (close_chat)', 'start')
    // Inline: the run's last code, so it runs once. Keeps the transcript readable for a day.
    const closeKey = `live-chat:${open_chat.chatId}`
    const closedChat = ((await env.CHAT_HISTORY.get(closeKey, { type: 'json' })) as {
      turns: unknown[]
    } | null) ?? { turns: [] }
    await env.CHAT_HISTORY.put(
      closeKey,
      JSON.stringify({ ...closedChat, status: 'closed', closedAt: new Date().toISOString() }),
      { expirationTtl: 86400 },
    )
    return { chatId: open_chat.chatId, turns: closedChat.turns.length }
  },
})
```

It follows the canvas: a loop, a wait of five minutes and two ways out. `open_chat` and `ask_deepseek` keep their code in files of their own. `close_chat` is an inline step, so its code is right here. The limit of 200 rounds is a setting of the **Loop**.

To read yours, open the **Code** view and click **Files**. Then open **Generated**, `awaitstep`, `workflow.ts`. The file is read-only, because the canvas writes it again on every save.

> **Careful: secrets.** Type their values yourself, under **Variables** on the canvas. Claude has listed the DeepSeek key there, with **Needs a value**. Don't paste it into the chat.

## 5. Test it

Click **Test workflow** in the editor, then **Run** in the panel that opens. A test deploys nothing, and KV starts empty. Calls to other services are real, so our chat needs a working DeepSeek key.

When the run waits, go to **Send an event** under its steps. Enter the type `chat-message` and this payload, and click **Send event**:

```json
{ "message": "What is a durable workflow?" }
```

Send a second message that builds on the first, to see that the history goes along. Then send `{ "end": true }`.

## 6. Deploy it and start a chat

Click **Deploy**, or ask Claude to do it. The workflow gets a Worker of its own in your Cloudflare account.

Copy the **Run URL** from the workflow's page. Call it with an [access key](https://docs.awaitstep.dev/api/keys) that has `workflows:run`:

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

Your app reads them at the path Claude gives you, such as `/live-chat/messages`. It is part of the workflow's own Worker. So the workflow needs a public address. Anyone with that address can use it, so add a check first:

```text
Before I give this workflow a public address:
refuse every request without the token in CHAT_TOKEN.
That includes starting a chat, sending a message and reading one.
```

Then open **Variables** on the canvas and add the token yourself, as a secret. Use the name Claude gives you, such as `SECRET_CHAT_TOKEN`. Without it, every request is refused.

Deploy that. Then turn on the **workers.dev subdomain** under **Preview & access** on the Deploy page, or add a route. From then on, your app calls that address and sends the token with every request.

> **The Run URL stops working for this workflow.** It doesn't pass the token on. A test in the editor is refused too.

## 8. Switch over

1. **Point your app at the new address.** The requests look different, so change them too.
2. **Let the open runs in n8n finish.** They don't move.
3. **Unpublish the workflow in n8n.** If yours runs on a schedule, do this before the new schedule goes live, or both run.

Data doesn't move by itself. If you need what is in a Data Table, export it first.

> **To go back,** publish the n8n workflow again and point your app at its address.

## What is different

We tested the n8n version with a stand-in for DeepSeek and compared it with our chat's code and runs. The outcome is the same. These are the main differences:

- **Replies.** An n8n Wait node can answer a message with the reply itself. Here your app reads the reply a moment later, and KV can lag a minute or more.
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

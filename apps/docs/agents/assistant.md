---
title: Assistant
---

# Assistant

Steppy is AwaitStep's assistant. Say what you want to happen, and it builds the workflow. You watch it appear on the canvas, test it, and ask for changes in the same chat.

It answers with a model you connect: your organization's own, or one for the whole instance.

## Connect a model

Organization owners and admins do this once:

1. Click the round **Ask Steppy** button at the bottom right, then **Connect a model** in the message box. You can also do this under **Settings → Assistant**.
2. Pick the provider, such as Anthropic, OpenAI or Google Gemini, and paste an API key from it.
3. Click **Test and save**. AwaitStep makes a short test call before it saves the key.

You can also choose **Other (OpenAI-compatible)** and give the address and the model IDs of any service that speaks the same API. The models must support tool calls.

An instance owner can connect a model for every organization under **Instance settings → Assistant**. An organization's own model is used before the instance's. Only the instance's model may be on a private address, such as a server on your own network.

::: warning What the provider sees
Your provider receives your messages, the workflows and code Steppy reads, and the results of runs and tests it looks at. Those can hold customer data. It bills you for use. Steppy can't read the values of your variables, but a run's result can contain one if your code returns it.
:::

The key is stored encrypted and never shown again, to anyone.

An organization can connect more providers under **Settings → Assistant**, and the same one more than once, for example with another key or other models. Give each its own name: the model menu in the message box lists the models under it.

To stop using a provider for a while, turn off its switch under **Settings → Assistant**. Its key and models are kept. If all your providers are off, nobody in the organization can use the Assistant, even if the instance has a model. You can also switch a provider [through the API](../api/rest.md#assistant-providers), with an organization key made by an owner or admin that has **Write** on **Resources**.

An instance owner can turn off the instance's provider in the same way, under **Instance settings → Assistant**. Organizations without a provider of their own then can't use the Assistant.

## Build your first workflow

Click the round **Ask Steppy** button at the bottom right of any dashboard page. It asks one question: **What are we building today?** Describe the workflow in your own words:

```text
When a payment fails, wait 3 days, then send a reminder.
```

If you have more than one project or workspace, choose where to build under the message. If you have no project yet, sending the message creates one and gives it a fitting name. To choose the name yourself, say it in the message, such as “Create a Store project that reminds customers who haven’t paid after 3 days”.

Steppy opens the workflow and builds it while you watch. You can't edit the canvas or the code until it is done, but you can press **Stop** at any time. What it finished stays in your draft.

When it is done, new and changed nodes are marked. Then either:

- click **Test it** to run the workflow in a test session. Nothing is deployed, but calls to other services are real, or
- click **Undo these changes** to go back to how it was. This works until the workflow is changed again, deployed or locked.

Later, open the chat with the round **Ask Steppy** button on the canvas or in the Code view. It opens in the corner. Click **Move to the side** to put it beside your workflow. In the Code view, sending a message saves your open edits first. Outside the editor, the round button also lists your last four chats, under **Continue where we left off?** On a workflow's own pages, such as **Overview** and **Runs**, the button opens your chat about that workflow, or starts one.

Type **@** to point to a workflow, function or module, and **#** to point to a node. In the Code view, you can also select lines, right-click and choose **Ask Steppy**.

## Change a workflow you have

In a workflow that already has nodes, Steppy's changes wait for you. New and changed nodes are marked, and changed code is highlighted. Nothing is saved until you click **Keep**, for one change or for all of them. **Discard** goes back to how it was. Changes you haven't decided on wait for you if you close the page.

Click **Test it** to test with Steppy's changes before you keep them. You can edit and deploy again once you've decided on all of them.

## What it can do

Steppy works with exactly your rights: what you can't open or change, it can't either. For someone who can only view a workspace, it answers questions and changes nothing.

It never does these on its own. It shows a button first, and nothing happens until you press it:

- deploy
- run
- test
- take down
- delete
- let a workflow use a variable from **Variables**
- publish a Library item
- install a marketplace node

The button to run or test shows the input it sends. A button is for you alone. It works for 10 minutes, and stops working when the workflow changes. For changes you haven't decided on yet, **Test it** works for a day. The audit log shows what you did with Steppy, under the name Assistant.

## Secrets and variables

Don't paste a key or token in the chat. When a workflow needs values, Steppy shows **Add values**, which opens **Variables**. What you type there doesn't go to the chat or the model. You can add some now and the rest later. The workflow can use them from its next test or deploy.

Steppy fills in an ordinary value, such as a web address, when you gave it in the chat. Check it before you save.

## Your chats

You have one chat per workflow. Open it with the round **Ask Steppy** button on the canvas or in the Code view.

When a chat gets too long, Steppy offers **New chat**. When you use the round button outside a workflow's pages, **New chat** is at the top once you've sent a message. The first message in a new chat deletes the old one, but what it built stays.

Other members can't read your chats. A chat is kept until you replace it, or until your account or the organization is deleted. If you delete its workflow, the chat goes too, once a week has passed since its last message.

After a week without messages, the chat stays, but Steppy forgets what it looked up. It looks again when you continue.

Keep the tab open while it works: closing it stops the answer. What it finished is saved.

## Turn it off

- For one organization: the switch under **Settings → Assistant**.
- For the whole instance: the switch under **Instance settings → Features**.

Chats are kept while it is off.

## Tokens

The number beside the send button shows how many tokens the chat has used. Click it to see input and output.

Owners and admins see the last 90 days under **Settings → Assistant**, per provider and per workflow.

Your provider's bill can be higher than these numbers. An answer you stop isn't counted. Some providers don't say how many tokens they used, and those show **Not counted**.

## Limits

One message can take up to 25 rounds of work. Then Steppy pauses, and you can tell it to continue.

It answers in up to 3 of your chats at once and takes up to 20 messages a minute from you. There is no daily limit, so set a spending limit with your provider, especially when one key serves every organization.

Changes to modules and custom nodes in the Library are saved right away. **Undo these changes** and **Discard** don't cover them. A variable you let a workflow use stays too. You can remove it under **Variables** on its canvas.

To let your own agent app build in AwaitStep instead, [connect it over MCP](/agents/connect).

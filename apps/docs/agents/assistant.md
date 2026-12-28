---
title: Assistant
---

# Assistant

Say what you want to happen, and the Assistant builds the workflow. You watch it appear on the canvas, test it, and ask for changes in the same chat.

It answers with a model you connect: your organization's own, or one for the whole instance.

## Connect a model

Organization owners and admins do this once:

1. Open **Assistant** in the organization's sidebar and click **Connect a model** in the message box. You can also do this under **Settings → Assistant**.
2. Pick the provider, such as Anthropic, OpenAI or Google Gemini, and paste an API key from it.
3. Click **Test and save**. AwaitStep makes a short test call before it saves the key.

You can also choose **Other (OpenAI-compatible)** and give the address and model of any service that speaks the same API. The model must support tool calls.

An instance owner can connect a model for every organization under **Instance settings → Assistant**. An organization's own model is used before the instance's. Only the instance's model may be on a private address, such as a server on your own network.

::: warning What the provider sees
Your provider receives your messages, the workflows and code the Assistant reads, and the results of runs and tests it looks at. Those can hold customer data. It bills you for use. The Assistant can't read the values of your variables, but a run's result can contain one if your code returns it.
:::

The key is stored encrypted and never shown again, to anyone.

## Build your first workflow

Open **Assistant** in the organization's sidebar, or type in the box on the **Projects** page. It asks one question: **What are you building today?** Describe the workflow in your own words:

```text
When a payment fails, wait 3 days, then send a reminder.
```

If you have more than one project or workspace, choose where to build under the message. If you have no project yet, sending the message creates one.

The Assistant opens the workflow and builds it while you watch. You can't edit the canvas until it is done, but you can press **Stop** at any time. What it finished stays in your draft.

When it is done, new and changed nodes are marked. Then either:

- click **Test it** to run the workflow in a test session. Nothing is deployed, but calls to other services are real, or
- click **Undo these changes** to go back to how it was. This works until the workflow is changed again, deployed or locked.

Later, open the chat with **Assistant** in the canvas tools. The button shows on workflows you have a chat about.

## What it can do

The Assistant works with exactly your rights: what you can't open or change, it can't either. For someone who can only view a workspace, it answers questions and changes nothing.

It never does these on its own. It shows a button first, and nothing happens until you press it:

- deploy
- run
- test
- take down
- delete
- let a workflow use a variable from **Variables**
- publish a Library item

The button to run or test shows the input it sends. A button is for you alone. It works for 10 minutes, and stops working when the workflow changes. The audit log shows what you did with the Assistant.

## Secrets

Don't paste a key or token in the chat. When a workflow needs one, the Assistant shows a field for it. What you type there goes straight to **Variables** as a secret, not to the chat or the model. The workflow that needs it can use it from its next test or deploy.

## Your chats

Open **Assistant** and click **Your chats** to go back to one. Other members can't read them. Chats are kept until you delete them, or until your account or the organization is deleted.

Keep the tab open while it works: closing it stops the answer. What it finished is saved.

## Turn it off

- For one organization: the switch under **Settings → Assistant**.
- For the whole instance: the switch under **Instance settings → Features**.

Chats are kept while it is off.

## Limits

One message can take up to 25 rounds of work. Then the Assistant pauses, and you can tell it to continue.

It answers in up to 3 of your chats at once and takes up to 20 messages a minute from you. There is no daily limit, so set a spending limit with your provider, especially when one key serves every organization.

Undo doesn't cover modules and custom nodes in the Library. The chat says so when it changed one. A variable you let a workflow use stays too. You can remove it under **Variables** on its canvas.

To let your own agent app build in AwaitStep instead, [connect it over MCP](/agents/connect).

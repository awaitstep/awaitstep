---
title: Alerts
---

# Alerts

AwaitStep tells people when a run fails, and when a key or a Cloudflare token is about to stop working. Notices go to the Inbox. Failed runs are also emailed. This page covers who gets which notice and how repeats are folded. To send alerts to Slack, Discord, Telegram, a webhook or a shared mailbox, see [Notification channels](./notification-channels.md).

## Failed runs

A notice is sent when:

- a workflow run ends **Failed**
- a call to a function fails

A run that you **Terminate** yourself, or that is **Paused**, sends none.

### Who gets it

- the person who created the workflow or function
- the admins of the workspace it lives in

Each of them gets a notice in the Inbox, and an email when AwaitStep can send one. The notice names the workflow and, for a workflow run, the step it stopped at.

### One notice an hour

A workflow that fails again and again does not fill the Inbox. Failures of one workflow fold into one notice for each calendar hour (UTC). The notice counts them: "Order sync failed 3 times in the last hour, at step "Charge card"".

Only the first failure in an hour is emailed. So a person gets at most one email an hour for each failing workflow, and the Inbox row keeps counting. A failure in the next hour starts a new notice and a new email.

As a brake on floods, each person gets at most 20 notification emails an hour in all. Past that, the Inbox alone tells them.

### The email

The email is titled "Order sync failed", or "A call to Order sync failed" for a function. It shows:

- the workflow or function, and its workspace and project
- the failing step, for a workflow run
- the error message, redacted
- a button to the workspace's runs and a link to the workflow

Open the run from the Runs tab to see what happened. See [Runs](./runs.md).

## The Inbox

The Inbox is at the bottom of the side menu, with a badge for unread notices. It opens a **Notifications** panel with three filters:

- **All**
- **Unread**
- **Needs action**

**Needs action** holds failed runs, expiring keys and tokens, and open requests for edit access.

Each row has a title, where it happened (for example "Project 101 · Sales"), when, and a link: **See runs** for a failure. **Mark all as read** clears the badge. The gear icon opens your account page.

The Inbox lists your latest 100 notices. Notices are deleted after 30 days.

## Other notices

| Notice                                | Who gets it                                                       | When                                                 |
| ------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------- |
| [Access key](../api/keys.md) expiring | The key's creator                                                 | 7 days and 1 day before it expires                   |
| Cloudflare token expiring             | The connection's creator and the organization's owners and admins | 7 days and 1 day before it expires                   |
| Cloudflare token invalid              | The same people, and a project account's admins                   | When the daily check finds the token no longer works |

The Inbox also holds requests for edit access and their answers, answers to invites, and deploys of a workflow shared with every workspace. Failures and edit-access requests are also emailed.

The key and token notices appear in the Inbox only. The token notice links to **Replace token**, or **Reconnect** for a connection made by signing in with Cloudflare. A deploy to an account with a dead token fails. See [Token errors](../troubleshooting/token-errors.md).

## Self-hosting

Emails are sent through Resend or your own mail server. With neither, a failed run still reaches the Inbox, and AwaitStep writes a line to its log instead of sending the email. See [Email](../installation/environment-variables.md#email) for the variables.

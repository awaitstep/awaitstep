---
title: Templates
---

# Templates

A template is a short skeleton to start from, not a finished workflow. Each one has 3 to 6 nodes. Most steps hold `// TODO:` comments and placeholder returns that you fill in with your own code. Control flow, waits and branches are already wired.

There are 16 templates, all for workflows. A function has no templates.

## What a template does not include

- **No trigger settings.** A template loads onto a workflow with its default Trigger node: HTTP on, `POST`, no inputs and no schedule. The description says what should start it, such as Stripe's `invoice.payment_failed` event. You set the inputs, the method and the schedules yourself. See [Trigger node and handlers](../building-workflows/handlers.md) and [Triggering](../building-workflows/triggering.md).
- **No variable values.** A template reads variables by name. You set the values. See [Secrets and variables](../building-workflows/secrets.md).
- **No installed nodes.** A template that sends email uses the Resend node, and one that posts to Slack uses the Slack node. A template loads without them. The picker card says "Uses Resend" or "Uses Slack", and the canvas tells you which to install. See [Marketplace](../nodes/marketplace.md). The email sender is the placeholder `you@example.com`.

## Pick a template

There are two places to pick one.

- **New workflow dialog.** Choose **From a template** ("Pick one to start from.") instead of **Blank**. The canvas opens with the template picker over it.
- **On the canvas.** Click **Templates** at the right edge, shown until the workflow is first saved. If the canvas already has nodes, a **Switch template?** dialog asks first, because the template replaces the current canvas and unsaved changes are lost.

The picker shows a **Start from scratch** tile, then one tab per group below. Each card shows the template's name, its description and the nodes it uses.

The picker is offered only while the workflow has nothing saved. After the first save, **Templates** is no longer offered. A function never gets the picker.

When you pick one on a workflow you have already named, the name and description stay. On a new workflow, they come from the template.

## The templates

Each template's nodes are named by their ids, which is how they show on the canvas. Waits give the event type to send and how long the wait lasts. Three templates have a full [walk-through](#walk-throughs).

### Billing

- **[Failed payment recovery](./failed-payment-recovery.md).** Emails the customer, then waits 3 days for a `payment-succeeded` event. If it arrives, the run records the recovery. If not, the account is downgraded. Uses Resend. Variable: `RESEND_API_KEY`.
- **Trial ending.** Emails a reminder, then waits 3 days for a `subscribed` event. If none comes, the trial ends. Meant to start on Stripe's `customer.subscription.trial_will_end` event. Uses Resend. The step that reads the event uses a placeholder customer email, so look it up in your own code.
- **[Usage sync to Stripe](./usage-sync.md).** Collects usage records, posts each one to a Stripe billing meter in a loop, then posts a summary to Slack. Meant to run from a [schedule](../deploying/schedules.md). Uses Slack. Variables: `STRIPE_SECRET_KEY`, `SLACK_BOT_TOKEN`.

### Onboarding

- **New user onboarding.** Sends a welcome email, sleeps 1 day, checks whether the user is set up, then sends tips or a nudge. A branch picks the email. Uses Resend.
- **Team invite reminder.** Waits 2 days for an `invite-accepted` event. If none comes, it emails a reminder. Uses Resend.
- **Win back inactive users.** Emails an inactive user, then waits 7 days for a `user-active` event. If none comes, it posts to Slack for your team. Uses Resend and Slack.

### Accounts and data

- **Account deletion.** Deletes the user's data from the app and from billing at once, in a parallel node, checks the result, then sends a confirmation email. Uses Resend.
- **Data export.** Builds an export, emails the download link, sleeps 7 days, then deletes the file. Uses Resend.
- **Tenant provisioning.** Creates a workspace and seeds its defaults inside a try/catch. If a step fails, a rollback step undoes the work. Then it sends a welcome email. Uses Resend.

### Integrations and ops

- **[Inbound webhook handler](./inbound-webhook-handler.md).** Verifies a webhook's signature, then routes it by event type with a branch. Variable: `WEBHOOK_SECRET`.
- **Outbound webhook delivery.** Signs a payload, delivers it to a customer's URL with an HTTP request that retries 5 times with exponential backoff, then records the delivery. Variable: `WEBHOOK_SIGNING_SECRET`.
- **Approval.** Asks for approval in Slack, then waits 2 days for an `approval` event. A branch runs the approved or the rejected path. On timeout, it tells the requester the request expired. Uses Slack. Variable: `SLACK_BOT_TOKEN`.
- **Incident escalation.** Alerts on-call in Slack, then waits 15 minutes for an `incident-ack` event. If nobody acknowledges, it posts an escalation. Uses Slack. Variable: `SLACK_BOT_TOKEN`.

### Commerce

- **Order fulfillment.** Reads a paid order, creates a shipment and emails the tracking number. Meant to start on Stripe's `checkout.session.completed` event. Uses Resend.
- **Abandoned cart.** Waits 2 hours for a `cart-purchased` event. If none comes, it emails a reminder. Uses Resend.
- **Post-purchase survey.** Sleeps 3 days, emails a survey, then waits 7 days for a `survey-response` event. It stores the answer, or marks the order as having no response. Uses Resend.

The Resend and Slack nodes read `RESEND_API_KEY` and `SLACK_BOT_TOKEN`. Templates that use them need those variables set.

## Waiting on an event

Eight templates wait for an event: Failed payment recovery, Trial ending, Team invite reminder, Win back inactive users, Approval, Incident escalation, Abandoned cart and Post-purchase survey. The wait node has two paths. One runs when the event arrives, and one runs when the wait times out.

To send the event to a waiting run, call the run endpoint. The `type` is the event type from the list above. The run's `instanceId` comes from the response that started it.

```bash
curl -X POST http://localhost:8080/api/run/wf_abc123 \
  -H "Authorization: Bearer ask_yourkey" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "send-event",
    "instanceId": "9d3f1a2b-4c5e-6d7f-8a9b-0c1d2e3f4a5b",
    "type": "approval",
    "payload": { "approved": true }
  }'
```

See [Triggers](../api/triggers.md#sending-events-to-a-waiting-run) for the statuses and the self-hosted address, and [Sleep, Sleep Until & Wait for Event](../building-workflows/sleeping.md#wait-for-event) for the node.

## Walk-throughs

- [Failed payment recovery](./failed-payment-recovery.md): a wait for an event with two paths.
- [Inbound webhook handler](./inbound-webhook-handler.md): a signature check and a branch.
- [Usage sync to Stripe](./usage-sync.md): a loop run from a schedule.

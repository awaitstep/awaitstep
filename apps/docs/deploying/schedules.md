---
title: Schedules
---

# Schedules

A schedule starts a run on a timetable, with a cron expression, a timezone and the inputs each run is given. Schedules belong to the workflow's [Trigger node](../building-workflows/handlers.md), so they are part of a version, not a deploy setting.

## Add a schedule

1. Click the Trigger node on the canvas, or open it from Code's **Steps** view.
2. Open the **Schedule** tab and click **Add schedule**. A new schedule is `0 9 * * *`, every day at 09:00 UTC.
3. Type a cron expression, or pick one of the suggestions.
4. Pick a **Timezone**. The default is UTC.
5. Click **Save**, then deploy. The next deploy writes the schedules to the account.

Under each schedule the panel shows when it fires next, in its own timezone, or what is wrong with it.

The suggestions are:

| Expression        | Meaning                        |
| ----------------- | ------------------------------ |
| `*/5 * * * *`     | Every 5 minutes                |
| `0 * * * *`       | Every hour                     |
| `0 9 * * *`       | Every day at 09:00             |
| `0 9 * * MON-FRI` | Weekdays at 09:00              |
| `0 9 * * MON`     | Mondays at 09:00               |
| `0 9 1 * *`       | The 1st of each month at 09:00 |

## Cron expressions

A schedule reads an expression the way Cloudflare's Cron Triggers do, so it means the same everywhere. It has five fields: minute, hour, day of month, month and weekday.

- A weekday number runs from 1 to 7, and **1 is Sunday**. Names are clearer: `MON-FRI`. Months take names too, such as `JAN`.
- The day of month takes `L` (the last day) and `15W` (the weekday nearest the 15th).
- The weekday takes `6L` (the last Friday of the month) and `2#3` (the third Monday).

The save refuses an expression it cannot read, a timezone it does not know, and one that never comes round. It also refuses the same expression and timezone listed twice. A node can have up to 25 schedules.

## Inputs for each run

A schedule starts a run with its own inputs, so a nightly report can send `{ "region": "eu" }` and a weekly one a different value.

- With no inputs declared on the node, the **Params** button opens a JSON box. Its value is the run's payload.
- With inputs declared, each schedule has an **Inputs for each run** box, checked against the **Inputs** tab. A new schedule starts with a blank value for each required input, to fill in. A schedule that leaves out a required input is refused: `Schedule 1: its runs need "region"`.
- Defaults fill in what a schedule leaves out, as they do for a request.
- Params can be up to 100 KB.

### Inputs from the handler

When the inputs are known only at run time, such as one run per shop, turn on **Inputs come from the handler** under the schedule. The schedule then keeps no inputs, and `handlers/scheduled.ts` calls `runTrigger` with each run's own. `runTrigger` still checks them against the **Inputs** tab. The switch shows once the node has inputs.

Write the handler before you deploy or start a test session. Both are refused while a required input is declared and the file is missing or still the one saving wrote: `A schedule takes its inputs from the handler, but handlers/scheduled.ts doesn't supply any yet.` You can save at any time.

## What runs

Each fire calls `handlers/scheduled.ts`. While the node has schedules, saving writes one that calls `runTrigger`, which checks the schedule's inputs like a request's and starts the run. Schedules start runs whether HTTP is on or off. You can add your own work in that file. See [Trigger node and handlers](../building-workflows/handlers.md#handler-files).

If the inputs break the rules at run time, the handler throws an error that lists each one, and no run starts.

## Deploying

Every deploy writes the version's schedules to the account's cron triggers. Anything saved there before is replaced, so the node is the one place schedules live. A version with no Trigger node, or one with no schedules, deploys none: removing the last schedule stops it at the next deploy. The deploy settings no longer have a **Scheduling** group.

Cloudflare's cron triggers keep UTC only. A schedule in UTC is its own trigger. A schedule in another timezone becomes the UTC triggers its times can fall on: `0 9 * * *` in America/New_York deploys `0 13,14 * * *`, one hour for winter and one for summer, and the Worker checks the schedule's own clock each time, so it still runs once, at 09:00 New York time. A time the clock skips on the day it moves forward gets one more trigger, at the jump. The Trigger node's **Schedule** tab shows the triggers under each schedule. The schedules outside UTC take one trigger between them, as Workers Free allows only 5 an account: when theirs would add more, they share one trigger made of all their times (two New York schedules at 09:00 and 17:00 share `0 13,14,21,22 * * *`). The triggers follow the timezone's rules on the day of the deploy: if a country changes its clock rules later, deploy again. Until then the Worker's log says so when a trigger fires.

Because schedules are part of the version, every account the workflow deploys to runs the same ones.

When you add a Trigger node to a workflow that kept schedules in its deploy settings, **Save** says "Schedules in the deploy settings are replaced by the node’s at the next deploy." Add them to the node first.

A deploy is refused when `handlers/scheduled.ts` is one you changed and the node has no schedule left. Delete the file or add a schedule back.

## Try schedules in a test session

A test session can fire the node's schedules before you deploy. When the session's saved code has schedules, its header shows **Start schedule**. Click it and the session fires each schedule at its cron time, in its own timezone and with its own inputs, until you click **Stop schedule** or the session ends. While it is on, the header shows the next one, such as "Next run 09:00". What `handlers/scheduled.ts` returns shows in **Output**.

- A session fires what it was built with. After you change a schedule, save and start a new session. A new session starts with schedules off.
- A schedule that does not fire while the session can live, 30 minutes by default, cannot be started.
- The button is shown only when the session's runner can fire schedules.

See [Testing](../building-workflows/testing.md#test-sessions) for sessions, and [Test sessions](../api/rest.md#test-sessions) for the endpoints.

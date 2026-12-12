---
kind: fixes
tag: fixed
date: 2026-12-12T12:00:00.000Z
title: Loops and parallels follow Cloudflare’s rules
---

Loops, parallels, conditions and step timeouts now follow Cloudflare’s rules of Workflows, so a restart no longer repeats finished work. Deploy again to pick this up.

### Improvements

- A loop’s value is a list with one entry per round: the last value its body gave that round, or null.
- A loop or parallel shows once on the run page, with its start, end and the steps inside it.
- Race was removed. Use Promise.race inside one step to take the first answer.
- The step timeout shows Cloudflare’s 10-minute default as a hint.
- A workflow or function holds at most 100 nodes. Instance owners can set 50 to 300 under Instance settings → Features.
- Deleting or unsharing a workflow another one calls says who calls it, and that their next deploy will fail.
- Node settings open beside the node, in tabs, with a red dot on a tab that has a problem. A field you hid can be cleared from where it was hidden.
- Expressions in node settings are checked as you type.
- The code editor loads from AwaitStep itself, not a public CDN, and dashboard pages run only the scripts AwaitStep serves.
- Dashboard pages and notifications work on a phone, with a tab bar for getting around.

### Fixes

- Steps in a loop or a parallel run as steps of their own, so a sleep or a restart no longer runs finished ones again.
- A condition or loop list that uses the current time or a random value is refused, since it would change on a replay.
- A step timeout over 30 minutes is refused on save, with a pointer to Wait for Event or a loop with a Sleep.
- A workflow whose branches nest very deep or rejoin many times in a row is refused on save, instead of stalling the server.
- A workflow deploys once at a time: while a deploy runs, the Deploy page shows who started it and holds Deploy until it finishes.

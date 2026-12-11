---
kind: fixes
tag: fixed
date: 2026-12-10T12:00:00.000Z
title: Loops and parallels follow Cloudflare’s rules
---

Loops, parallels, conditions and step timeouts now follow Cloudflare’s rules of Workflows, so a restart no longer repeats finished work. Deploy again to pick this up.

### Improvements

- A loop’s value is a list with one entry per round: the last value its body gave that round, or null.
- A loop or parallel shows once on the run page, with its start, end and the steps inside it.
- Race was removed. Use Promise.race inside one step to take the first answer.
- The step timeout shows Cloudflare’s 10-minute default as a hint.
- A workflow or function holds at most 100 nodes. Instance owners can set 50 to 300 under Instance settings → Features.

### Fixes

- Steps in a loop or a parallel run as steps of their own, so a sleep or a restart no longer runs finished ones again.
- A condition or loop list that uses the current time or a random value is refused, since it would change on a replay.
- A step timeout over 30 minutes is refused on save, with a pointer to Wait for Event or a loop with a Sleep.
- A workflow whose branches nest very deep or rejoin many times in a row is refused on save, instead of stalling the server.

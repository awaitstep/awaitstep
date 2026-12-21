---
kind: short
tag: fixed
date: 2026-12-10T22:44:46.000Z
title: Loops and parallels follow Cloudflare’s rules
---

Steps in a loop or parallel are steps of their own, so a restart never repeats them. Inline code there runs again: totals stay right, what it sends goes again. Race was removed: use Promise.race in one step. Deploy again to pick this up.

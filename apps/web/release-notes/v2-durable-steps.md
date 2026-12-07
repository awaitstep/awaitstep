---
tag: improved
date: 2026-12-07T11:47:00.000Z
title: Steps run, retry and fail on their own
link: projects
linkLabel: Open your projects
image: v2-durable-steps.webp
imageAlt: A workflow on the canvas: steps, a sleep, a wait for an event and its two paths
---

Once you redeploy, each step runs as its own durable step, so a failure in one never reruns the steps before it. A step's code is the module the worker imports, with nothing wrapped around it.

- Steps and durable HTTP calls retry twice by default, the first after five seconds
- Values a step declares reach the steps after it as inputs
- Save keeps files with TypeScript errors back, naming them, so broken code never reaches a version

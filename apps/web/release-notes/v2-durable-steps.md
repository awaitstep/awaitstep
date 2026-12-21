---
kind: feature
tag: improved
date: 2026-12-03T12:00:00.000Z
title: Steps run, retry and fail on their own
link: projects
linkLabel: Open your projects
---

Once you redeploy, each step runs as its own durable step, HTTP Requests included, so a failure in one never reruns the steps before it. Steps retry twice by default, the first after five seconds, and Save holds back files with TypeScript errors so broken code never reaches a version.

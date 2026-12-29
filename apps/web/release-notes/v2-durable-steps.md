---
kind: short
tag: improved
date: 2026-12-03T12:00:00.000Z
title: Steps run, retry and fail on their own
link: projects
linkLabel: Open your projects
---

Once you redeploy, each step runs as its own durable step, HTTP Requests included. A failure in one never reruns the steps before it. Steps retry twice by default, the first time after five seconds.

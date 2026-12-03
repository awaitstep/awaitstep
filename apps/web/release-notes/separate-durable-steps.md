---
tag: improved
date: 2026-12-03T10:00:00.000Z
title: Every step runs as its own step
link: projects
linkLabel: Open your projects
---

Once you redeploy a workflow, steps placed one after another no longer run together as one. Each shows up on its own in a run and retries on its own, so a failure in one step never reruns the steps before it. Redeploy when no runs are waiting, so a paused run does not repeat work. To have several actions retry together, put them in one step.

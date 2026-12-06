---
tag: fixed
date: 2026-12-06T12:01:00.000Z
title: A failed Function fails the step that called it
link: projects
linkLabel: Open a workflow
---

When a called Function answers with an error, the Call Script node now fails instead of passing the error on as its value. In a workflow the step is retried first. Put it in a Try/Catch to handle the failure. This applies from the next deploy.

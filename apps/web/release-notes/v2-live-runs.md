---
kind: launch
tag: new
date: 2026-12-05T12:00:00.000Z
title: Watch every run as it happens
link: projects
linkLabel: Open your projects
image: v2-live-runs.webp
imageAlt: A run's page: the path it took on the canvas, its steps on a time axis and the error of the step that timed out
---

A run's page shows the path it took on the canvas and its steps on one time axis, updating as each step starts and finishes. Deployed workflows report their own runs, so the page fills in without reading from Cloudflare.

- **Every step.** See what each step returned, and how often it was tried.
- **Every source.** Runs started from Cloudflare, a schedule or another service are recorded too.
- **Kept.** A finished run keeps its steps and output however long ago it ended.
- **Run again.** Start a failed run again with the same payload.

---
kind: fixes
tag: fixed
date: 2026-12-08T21:35:57.000Z
title: Fixes to locked versions and API key access
---

A locked live version now blocks take down and delete, and API keys no longer read Library code they can’t open.

### Fixes

- Take down is refused on an account whose live version is locked; other accounts can still be taken down.
- Delete is refused while any account runs a locked live version, and its test sessions keep running.
- Both dialogs name the locked version and its account, with Unlock beside it, so you can lift a lock on any account, not only the newest.
- A locked version that is no longer live blocks neither.
- The audit log records each refused take down and delete.
- Reading a workflow’s source with an API key now needs Library read as well as workflows read.
- A workspace key is refused, with the reason, when the workflow uses Library items from the project, instead of receiving their code.

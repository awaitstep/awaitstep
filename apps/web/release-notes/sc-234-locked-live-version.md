---
kind: fixes
tag: fixed
date: 2026-12-08T08:40:00.000Z
title: A locked live version now blocks take down and delete
---

Locking the version that is live on an account now protects it from being taken down or deleted, not only from a new deploy.

### Fixes

- Take down is refused on an account whose live version is locked; other accounts can still be taken down.
- Delete is refused while any account runs a locked live version, and its test sessions keep running.
- Both dialogs name the locked version and its account, with Unlock beside it, so you can lift a lock on any account, not only the newest.
- A locked version that is no longer live blocks neither.
- The audit log records each refused take down and delete.

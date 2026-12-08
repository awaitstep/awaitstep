---
kind: short
tag: fixed
date: 2026-12-08T21:12:00.000Z
title: API keys no longer read Library code they can’t open
---

Reading a workflow’s source now needs both workflows read and Library read. A workspace key is refused, with the reason, when that workflow uses Library items from the project instead of receiving their code.

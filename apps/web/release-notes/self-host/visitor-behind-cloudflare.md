---
kind: short
tag: fixed
date: 2026-12-08T13:00:00.000Z
title: See the visitor behind Cloudflare
---

Coolify behind Cloudflare now uses the visitor's address in sign-ins, the audit log and rate limits, not Cloudflare's. Set TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP where only Cloudflare can reach the install.

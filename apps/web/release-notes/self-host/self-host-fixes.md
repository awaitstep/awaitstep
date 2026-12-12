---
kind: fixes
tag: fixed
date: 2026-12-08T14:39:20.000Z
title: Fixes to install ownership and visitor addresses
---

The install names its owner, and an install behind Cloudflare sees its visitors' addresses.

### Fixes

- The install script asks for your email, so your account owns the instance. If INSTANCE_OWNER_EMAIL doesn't match an account yet, the dashboard says so, without showing the address, until someone owns it.
- Coolify behind Cloudflare uses the visitor's address in sign-ins, the audit log and rate limits, not Cloudflare's. Set TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP where only Cloudflare can reach the install.

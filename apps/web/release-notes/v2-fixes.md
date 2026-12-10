---
kind: fixes
tag: fixed
date: 2026-12-09T07:19:09.000Z
title: Fixes to locked versions, API key access and workers left running
---

A locked live version now blocks take down and delete, API keys no longer read Library code they can’t open, and nothing deployed is left running where you can’t stop it.

### Improvements

- Deleting a workflow, workspace, project or Cloudflare account waits until what is deployed there is taken down, and so does moving a project to another organization.
- Take down now ends the runs still going on that account, not only the worker.
- When an account can no longer be reached, a project admin can remove the deployment here and delete the worker in Cloudflare.
- Runs are deleted 90 days after they end; a self-hosted install can change this with RUN_RETENTION_DAYS.
- Loops stop at 10,000 iterations, steps retry at most 100 times, and a chain of workflows calling one another stops 5 deep.
- A deploy warns when a queue handler sends to the queue it reads from.
- Removing a queue handler and deploying again detaches the worker from that queue, and the deploy says so.
- A save lands whole or not at all: the version, its files and its Library uses are written together, so a failure partway leaves nothing half saved.
- Two people saving a workflow’s variables at once no longer overwrite each other; the second is told they changed.
- Workers you deploy no longer keep logs and traces in the Cloudflare dashboard by default, where Cloudflare charges for them. Keep them per workflow on its Deploy page; a self-hosted install can change the default under Instance settings → Platform settings.

### Fixes

- Take down is refused on an account whose live version is locked; other accounts can still be taken down.
- Delete is refused while any account runs a locked live version, and its test sessions keep running.
- Both dialogs name the locked version and its account, with Unlock beside it, so you can lift a lock on any account, not only the newest.
- A locked version that is no longer live blocks neither.
- The audit log records each refused take down and delete.
- Reading a workflow’s source with an API key now needs Library read as well as workflows read.
- A workspace key is refused, with the reason, when the workflow uses Library items from the project, instead of receiving their code.
- A schedule you remove stops firing after the next deploy.
- A first deploy that fails no longer leaves its worker on the account.
- A workflow that calls itself is refused at deploy, instead of starting runs without end.

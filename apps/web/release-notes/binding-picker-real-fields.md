---
tag: fixed
date: 2026-12-06T12:00:00.000Z
title: The binding picker only offers fields that exist
link: projects
linkLabel: Open a workflow
---

HTTP Request, Call Script, Loop and Sub-Workflow nodes no longer suggest fields like .status, .body or .results, which were empty when the workflow ran. Insert the node itself and read the fields of what it returns.

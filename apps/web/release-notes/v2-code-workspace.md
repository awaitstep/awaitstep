---
tag: new
date: 2026-12-07T11:59:00.000Z
title: A full code workspace beside the canvas
link: projects
linkLabel: Open a workflow
image: v2-code-workspace.webp
imageAlt: The Code view: the file tree, the generated workflow file and a canvas preview beside it
---

Every workflow now has a Code view next to the canvas: a file tree, editor and test runner in the browser. The canvas and the code are the same workflow, so a change in one shows in the other.

- Each step is a file under steps/, and opening it lights up its step on the canvas
- Add, remove and place steps and custom nodes from Code, including inside branches
- Search across files, and review every unsaved change against its saved version before you save
- Changes wait for Save, come back after a reload, and you are told when someone else changed the same file
- Press Option+Enter (Alt+Enter on Windows and Linux) to run what you are editing

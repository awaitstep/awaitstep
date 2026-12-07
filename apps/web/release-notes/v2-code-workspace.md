---
kind: launch
tag: new
date: 2026-11-15T12:00:00.000Z
title: A full code workspace beside the canvas
link: projects
linkLabel: Open a workflow
image: v2-code-workspace.webp
imageAlt: The Code view: the file tree, the generated workflow file and a canvas preview beside it
---

Every workflow now has a Code view next to the canvas: a file tree, editor and test runner in the browser. The canvas and the code are the same workflow, so a change in one shows in the other.

- **Steps are files.** Each step is a file under steps/, and opening it lights up its step on the canvas.
- **Edit the graph from Code.** Add, remove and place steps and custom nodes, including inside branches.
- **Review before you save.** Search across files, and compare every unsaved change with its saved version.
- **Nothing lost.** Changes wait for Save, come back after a reload, and you are told when someone else changed the same file.
- **Run from the keyboard.** Option+Enter (Alt+Enter on Windows and Linux) runs what you are editing.

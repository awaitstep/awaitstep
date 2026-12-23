---
title: Code view
---

# Code view

The Code view opens a workflow as a small TypeScript project in the browser. Use it to edit a step's code, add your own files and packages, and read what the canvas generates.

## Canvas and Code

The **Canvas / Code** switch in the top bar flips between the two views. Both edit the same workflow, so a change in one shows in the other. Switching with unsaved changes asks first.

Code has a side bar on the left and tabbed editors beside it. The side bar has three tabs, **Steps**, **Files** and **Search**, with **Variables** and **Export** under them. Fold it and every step stays as an icon. With a step's file open, **Settings** and **Test step** sit at the right of its tab.

The status bar shows the problem counts, **Go to file**, **Commands** and the cursor position. **Show panel** opens the bottom panel, which has **Problems**, **Test session** and **Quick test**. **Show canvas** puts the canvas beside the code.

Older versions open read-only. A viewer who cannot edit sees the same view with editing off. The editor says why when it refuses an edit.

## Files

The **Files** tab groups files under three headings:

| Group               | What it holds                                                                                                                 | Editable                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **Project**         | Your files, and one file per step in `steps/`. Also `package.json` and the `handlers/` folder.                                | Yes. Step files are owned by their node.    |
| **Scripts & nodes** | Library modules and custom nodes the workflow uses. Shown only when it uses any.                                              | No. Change them in the Library and publish. |
| **Generated**       | Files compiled from the canvas, such as those under `awaitstep/`. They appear after the first version is saved on the canvas. | No. The canvas rewrites them on every save. |

A step's file is listed under the step's name, and pointing at it shows its path. **Scripts & nodes** and **Generated** start folded. To read what a workflow compiles to, open a generated file. See [Compilation](../concepts/compilation.md) for how the files fit together.

Use the **New file** button (`Mod` + `Alt` + `N`) under your project's files to add a file. **More**, beside it, adds a folder, a handler or a config file. Rename and delete work from a row's menu. New files, renames and deletes wait for Save, like any other edit. A project holds up to 100 files, and one file can be up to 512,000 bytes. The line under the files shows how much of the limits you have used.

## Step modules

A step's code is its own file, `steps/<id>.ts`. The file is a module with a default-exported function, and the function is named after the step:

```typescript
// steps/get_user.ts
export default async function Get_user({ env, event, inputs, ctx }) {
  const res = await fetch(`https://api.example.com/users/${event.payload.userId}`, {
    headers: { Authorization: `Bearer ${env.API_KEY}` },
  })
  return res.json()
}
```

The function receives one object:

| Name     | What it is                                                                                 |
| -------- | ------------------------------------------------------------------------------------------ |
| `env`    | The workflow's environment variables. See [Secrets & Env Vars](./secrets.md).              |
| `event`  | The run's trigger data. The trigger payload is `event.payload`.                            |
| `inputs` | What earlier steps returned, by their variable names. See [Expressions](./expressions.md). |
| `ctx`    | The attempt's context. `ctx.attempt` is the current attempt number, starting at 1.         |

A step passes a value on by returning it. A step does not receive `step`: its code already runs inside one, and the retries and timeout come from the node's settings.

A step file belongs to its node. You cannot rename or delete it like a project file. Add and remove steps from the **Steps** tab, the `steps` folder's menu or the canvas, and the file follows. A step's code can be up to 250,000 characters.

Code you type in a step is saved as part of the workflow's version, the same as an edit on the canvas. Files you add elsewhere in the project are saved as project files.

## Imports

Two prefixes reach code that is not in the file itself.

**`#app/` reaches your project files.** It is rooted at the project, so `#app/lib/retry` is `lib/retry.ts`. It works from a step, a handler or any other file:

```typescript
import { retry } from '#app/lib/retry'
```

Leave the extension off, or use `.ts`. A bare folder name such as `#app/lib` means `lib.ts`, not `lib/index.ts`.

**`#modules/<slug>` reaches a [Library](../nodes/library.md) module.** The module appears under **Scripts & nodes** once a step imports it:

```typescript
import { format } from '#modules/date-tools'
```

A module's files are read-only in the workflow. To change one, edit it in the [Library](../nodes/library.md) and publish a new version.

## npm packages

List packages in the project's `package.json` and import them by name. AwaitStep installs them from the npm registry when it deploys or starts a test run, and bundles them into the worker.

```json
{
  "dependencies": {
    "zod": "^3.23.0"
  }
}
```

The rules:

- A version must be a registry range: `1.2.3`, `^1.2.3`, `~1.2`, `*`, a dist-tag such as `latest`, or a `||` union. Git URLs, `file:` paths and tarball URLs are refused.
- A workflow can have up to 15 dependencies.
- If you set `type`, it must be `"module"`. Workers deploy as ES modules.
- A deploy keeps only these fields: `name`, `version`, `description`, `license`, `type`, `engines`, `imports` and `dependencies`.
- A `package.json` that is not valid JSON is not saved.

## Handlers

A project can hold a `handlers/` folder. `handlers/fetch.ts` answers HTTP requests to the deployed worker, `handlers/scheduled.ts` runs on a cron schedule, `handlers/queue/<name>.ts` consumes a queue, and `handlers/shared.ts` holds code the handlers share. With a Trigger node, the first two call the node. The **Steps** view has a **Trigger** row that opens the node's settings, or **Add trigger** when there is none. Changes to it wait for Save like any other. See [Trigger node and handlers](./handlers.md) for what the handlers do, and [Custom Routes](./custom-routes.md) for the URL.

## Generated files are read-only

Files in **Generated** open with a **Read-only** badge in the status bar. The canvas rewrites them on every save, so an edit there would be lost. To change what they do, change the step, the node's settings or a file of your own that they import.

## Problems

The **Problems** tab lists errors and warnings in two groups:

- **As you type** comes from the editor's own checks and updates while you edit. It includes TypeScript errors.
- **From your saved files** comes from the server, which checks the files you last saved.

Click a problem to open the file at that line. The status bar shows the error and warning counts, and clicking them opens the tab.

## Search

The **Search** tab searches every file as the editor has it, unsaved text included. It offers **Match case**, **Whole word** and **Regular expression**, and **Include generated files**, which is off by default. Press `Mod` + `Shift` + `F` to open it, and `F4` or `Shift` + `F4` to step through the results from the editor.

## Saving

Edits are drafts until you save. A file with unsaved changes shows a dot, and the top bar counts them (for example **3 unsaved**). Your drafts are kept in the browser. If you close the tab and come back, a banner says "Restored N unsaved files from your last session" and offers **Show** and **Discard**. It adds **Compare** for a file that changed on the server in the meantime.

- `Mod` + `S` saves the open file.
- `Mod` + `Alt` + `S`, or the **Save all** button in the top bar, saves every unsaved file. The button shows while there is something to save.

### What holds a save back

- **A file with errors is not saved.** A type error or a syntax error in the file keeps it as a draft, and a notice names it, for example "get_user.ts has 1 error, so it wasn't saved". The other files in the same save go through. Warnings never hold a save back.
- **The workflow must pass the same check as the canvas.** If it does not, the save is refused with "Fix N issues before saving", and the notice names the first issue. See [Checking a workflow](../concepts/canvas.md#checking-a-workflow).
- **A file changed elsewhere.** If the file changed on the server after you opened it, the save is not made. The editor shows a conflict and a **Compare** view, where you can keep your version and overwrite.

### Review changes

Click the unsaved count in the top bar to open **Unsaved changes**. It lists the pending graph changes and file changes at the top, each with a **Discard** button. Below, it shows one file at a time with the saved text on the left and your text on the right. **Revert file** drops your edits to that file, and **Save file** saves it. `F7` and `Shift` + `F7` step to the next and previous change.

## Pending edits wait for Save

Not every change in Code writes at once. These wait for Save, and show under **Unsaved changes**:

- Adding or removing a step.
- New files, renames and deletes in the **Files** tab.
- Edits to file text.

## Adding steps from Code

You do not need the canvas to add a step. In the **Steps** tab, **Add step**, under the list, adds a step, and a step's menu offers **New step after…**. On a Branch or another node that splits, it also offers **Add to a branch**. The dialog has two tabs: **New step**, for a new step with its own file, and **Custom node**, for a node from your Library or the marketplace.

Give the step a name, pick the step it goes after or before, and add it. **Put it in a branch** opens a map of the workflow: pick **Add here** where the step goes. The new step's file opens, or the step is selected. The change is pending until you save. A workflow with no saved version asks you to save one on the canvas first.

## Running code from Code

Press `Alt` + `Enter` (`Option` + `Enter` on a Mac) to run what you are editing. With a step file open, it tries that step on its own. With anything else open, it starts a test session. See [Testing](./testing.md).

## Keyboard shortcuts

`Mod` is `⌘` on macOS and `Ctrl` elsewhere. Press `?` to see every shortcut.

| Shortcut                             | Action                               |
| ------------------------------------ | ------------------------------------ |
| `Mod` + `S`                          | Save the open file                   |
| `Mod` + `Alt` + `S`                  | Save all files                       |
| `Mod` + `Alt` + `N`                  | New file                             |
| `Mod` + `P`                          | Go to file                           |
| `Mod` + `K` or `Mod` + `Shift` + `P` | Command palette                      |
| `Mod` + `Shift` + `F`                | Search in files                      |
| `F4` / `Shift` + `F4`                | Next or previous search result       |
| `Mod` + `B`                          | Show or hide the side bar            |
| `Mod` + `J`                          | Show or hide the bottom panel        |
| `Mod` + `Alt` + `B`                  | Show or hide the canvas              |
| `Mod` + `Alt` + `V`                  | Environment variables                |
| `Mod` + `Shift` + `]` / `[`          | Next or previous tab                 |
| `Mod` + `Alt` + `W`                  | Close tab                            |
| `Alt` + `Enter`                      | Run (quick test a step, or test run) |

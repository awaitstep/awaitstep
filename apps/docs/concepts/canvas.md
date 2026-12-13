# Canvas

The canvas is the visual editor in AwaitStep. It is built on [XYFlow](https://xyflow.com) (formerly React Flow) and gives you a node-graph view of a workflow or function. The **Canvas / Code** switch in the top bar flips between this view and the Code view. Both edit the same graph.

![A workflow on the canvas with a sleep, a wait for an event with two branches and a custom node, beside the node palette](/images/canvas-complex.png)

## Adding nodes

The node palette is a floating panel. Show or hide it with the **Nodes** toggle in the bar under the canvas. It has a search box ("Search nodes…") and groups the nodes: **Custom nodes** (from your [Library](../nodes/library.md), shown first), **Core**, **Communication**, **Data & Storage**, **Business**, **DevOps**, **AI** and **Projects**. Each group shows how many nodes it holds.

Drag a node from the palette onto the canvas, or click it to add it. **Browse Marketplace** at the bottom of the palette opens the marketplace so you can install more nodes. See [Marketplace](../nodes/marketplace.md).

Right-click a node to **Duplicate**, **Copy** or **Delete** it. Right-click an empty area to **Paste**.

## Connecting nodes

Hover over a node to reveal its connection handles. Drag from a source handle to a target handle on another node to create an edge. Edges normally leave a node from the bottom and enter from the top. You can also leave from the right side and enter from the left. When you pick a side by dragging, the canvas keeps it; otherwise it works the sides out from where the nodes sit.

A Branch node's arms and their conditions are set in the node's settings. An edge's label only shows which arm it leads to.

## Node settings

Clicking a node opens its settings beside it. Near the edge of the canvas they open on the node's other side, and on a phone they open as a sheet from the bottom. **Close** hides them and keeps the node selected; the **Settings** button on the node opens them again. The Inspector toggle in the bar under the canvas does the same.

The settings are split into tabs, such as **Request**, **Body**, **Retries** and **Output**, which come from the node's `configSchema`. A tab whose fields are all hidden does not show, and a node with one tab has no tab bar. A tab with a problem has a red dot, and the bar at the bottom of the settings counts the node's problems.

A field is hidden while its `showWhen` condition does not hold. If a hidden field still holds a value, the settings say so and offer **Clear**; otherwise the value comes back when the field shows again. Each field type has one control:

| Type          | Control                                                                           |
| ------------- | --------------------------------------------------------------------------------- |
| `string`      | Single-line text input; a number and a unit for `format: "duration"`              |
| `number`      | Numeric input, with the field's minimum and maximum when it sets them             |
| `boolean`     | Toggle switch                                                                     |
| `select`      | Dropdown with predefined options                                                  |
| `multiselect` | A chip per option, each on or off                                                 |
| `secret`      | A read-only box with the environment variable's name                              |
| `code`        | Monaco editor in TypeScript mode                                                  |
| `json`        | Monaco editor in JSON mode; key and value rows (**Edit as JSON**) if `flatObject` |
| `expression`  | Text input with <code v-pre>{{nodeId.property}}</code> autocomplete               |
| `textarea`    | Multi-line text area                                                              |

Code view's node settings sheet shows the same tabs and controls.

### Expression autocomplete

Fields that take expressions offer autocomplete for the outputs of upstream nodes. Type <code v-pre>{{</code> to open the suggestions. See [Expressions](../building-workflows/expressions.md) for the syntax and the errors it reports.

### Secrets

A secret field does not hold a value. It names an environment variable, set in the node's `configSchema` as `envVarName`, and the chip shows that name. Set the variable's value in **⋮ menu → Environment variables…**. The IR stores the variable name, not a value. Secrets go up with the deploy, in the same wrangler call as the code.

## Code view

The **Code** side of the switch opens the same workflow as a project in the browser. See [Code view](../building-workflows/code-view.md).

## Templates

**⋮ menu → Templates** opens the workflow template picker. A template is a short skeleton to start from, not a finished workflow. See [Templates](../templates/index.md) for what each one does.

## Checking a workflow

**⋮ menu → Check workflow** runs a check and opens the **Publish Check** panel at the bottom of the canvas. It lists errors and warnings, and clicking one selects the node. The panel says **Ready to deploy** when there are no errors.

The check runs in the browser. It looks for:

- an empty workflow name, an empty workflow, or a graph that loops back on itself
- a node that is **Not connected to the rest of the workflow**
- a branch arm that leads straight into a node where paths join
- a node type that is not installed
- an empty step name or empty step code
- a node with more than one outgoing edge where only one is allowed (use a Branch to split)
- a function that contains a node needing a durable runtime (`sleep`, `sleep_until`, `wait_for_event`)
- invalid settings and environment variable problems, such as the same variable name used twice
- expression problems: a node that does not exist, runs later, or is the node itself
- a required field of a custom node that is empty. This is a warning on the canvas, and Deploy refuses it

The check is the editor's own and is not the same code as the server's. The server validates again when you save and when you deploy, and Deploy adds provider, binding, Library and environment checks. A clean check does not guarantee a deploy will pass.

## Keyboard shortcuts

`Mod` is `⌘` on macOS and `Ctrl` elsewhere. Press `?` to see every shortcut in the app.

| Shortcut              | Action                    |
| --------------------- | ------------------------- |
| `Mod` + `S`           | Save                      |
| `Mod` + `Enter`       | Save                      |
| `Mod` + `Z`           | Undo                      |
| `Mod` + `Shift` + `Z` | Redo                      |
| `Mod` + `C`           | Copy steps                |
| `Mod` + `V`           | Paste steps               |
| `Mod` + `D`           | Duplicate steps           |
| `Backspace`           | Delete the selected steps |
| `Mod` + `A`           | Select every step         |
| `Escape`              | Clear the selection       |
| `F`                   | Fit to screen             |
| `+` / `=`             | Zoom in                   |
| `-` / `_`             | Zoom out                  |
| `0`                   | Zoom to 100%              |

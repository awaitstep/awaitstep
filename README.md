<div align="center">

<img src="docs/images/banner.png" alt="AwaitStep: open-source workflow automation on Cloudflare. Design it, write it, or ask Steppy." width="100%" />

**AwaitStep is open-source workflow automation on Cloudflare. You host AwaitStep yourself.**

Design a durable workflow on a canvas, write it in TypeScript, or ask Steppy, AwaitStep's assistant.
Then deploy it to your own Cloudflare account.
AwaitStep retries steps that fail, shows every run, and lets you read all the code it generates.

[![Stable](https://img.shields.io/github/v/release/awaitstep/awaitstep?display_name=tag&label=stable)](https://github.com/awaitstep/awaitstep/releases/latest)
[![Beta](https://img.shields.io/github/v/tag/awaitstep/awaitstep?sort=semver&filter=*-beta.*&label=beta)](https://github.com/awaitstep/awaitstep/releases)
[![License](https://img.shields.io/badge/License-AGPL%203.0-blue.svg)](LICENSE)
[![Deploy on Cloudflare](https://img.shields.io/badge/Deploy%20on-Cloudflare-f6821f?logo=cloudflare&logoColor=white)](https://docs.awaitstep.dev/installation/cloudflare-workers)

[Website](https://awaitstep.dev) &bull; [Self-host](https://docs.awaitstep.dev/installation/docker-compose) &bull; [Documentation](https://docs.awaitstep.dev) &bull; [REST API](https://docs.awaitstep.dev/api/rest) &bull; [Releases](https://github.com/awaitstep/awaitstep/releases)

</div>

---

## Demo

<a href="https://awaitstep.dev/video/demo.mp4">
  <img src="apps/www/public/video/demo-poster.jpg" alt="AwaitStep in one minute: build a workflow on the canvas, edit it in code, deploy it to Cloudflare, start a run with an API call and send the event it waits for" width="100%" />
</a>

<p align="center"><sub>▶ <a href="https://awaitstep.dev/video/demo.mp4">Watch AwaitStep in one minute</a>: build a workflow on the canvas, edit it in code, deploy it and start a run.</sub></p>

---

## Get started

The quickest way is Docker. The script asks a few questions, writes the files and starts AwaitStep:

```bash
mkdir awaitstep && cd awaitstep
curl -fsSL https://raw.githubusercontent.com/awaitstep/awaitstep/main/scripts/install.sh -o install.sh && bash install.sh
```

Then open the URL you entered and follow the [quickstart](https://docs.awaitstep.dev/getting-started/quickstart) to deploy your first workflow.

- **Other ways to install:** [Cloudflare Workers](https://docs.awaitstep.dev/installation/cloudflare-workers) or [from source](https://docs.awaitstep.dev/installation/from-source).
- **To work on AwaitStep itself:** see [local setup](https://docs.awaitstep.dev/contributing/local-setup).
- **Where workflows run:** your own Cloudflare account, on its plan. More providers are planned.
- **Database:** SQLite or Postgres, or D1 on Cloudflare. Your data stays in it.

---

<table>
<tr>
<td width="40%" valign="top">

### Build on the canvas

Lay out steps, branches, loops, parallel paths and waits as a graph. Add the next node from a `+`, and join nodes from any side.

- 12 built-in nodes, plus more than 60 integrations ready to drop in
- Your own modules and custom nodes, kept in the Library
- Start from a template, or import a workflow
- Or tell Steppy what should happen. It builds the workflow with an AI model you connect

</td>
<td width="60%">

<img src="docs/images/canvas.png" alt="The canvas: an entry step, a sleep, and a wait for event with its onEvent and onTimeout paths" />

</td>
</tr>
</table>

---

<table>
<tr>
<td width="60%">

<img src="docs/images/code.png" alt="The Code view: project files, the generated workflow.ts and a live canvas preview" />

</td>
<td width="40%" valign="top">

### Edit it as code

The canvas and the Code view edit the same workflow. Each step is a TypeScript file in your project. The editor knows your types, searches every file and shows your changes before you save.

- The generated `workflow.ts` is readable, and yours to keep
- The canvas preview follows every edit
- Run one step, or the whole workflow in a test session

</td>
</tr>
</table>

---

<table>
<tr>
<td width="40%" valign="top">

### Deploy it and see what's live

Every deploy is a version. See which version is live on each account, roll back, or take a workflow down from one account.

- A Run URL to start runs with an access key
- Version history and deployments per account
- Recent runs on the overview

</td>
<td width="60%">

<img src="docs/images/overview.png" alt="A workflow overview: the live version, its Run URL, versions and recent runs" />

</td>
</tr>
</table>

---

<table>
<tr>
<td width="60%">

<img src="docs/images/run.png" alt="A run page: the path the run took, each step with its timing, and the step's output" />

</td>
<td width="40%" valign="top">

### Watch every run

Each run has its own page: the path it took, every step with its attempts and timing, its output, and the version that ran. Failed runs show in your Inbox.

- Each step, live as it runs
- Step and run output
- Pause, resume and terminate

</td>
</tr>
</table>

---

### Workflows and Functions

|                 | **Workflows**                                                                                                | **Functions**                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| What it is      | Background work that survives restarts and picks up where it stopped                                         | A request in, a response out                                              |
| What you get    | Retries with backoff, sleeps up to a year, waits for events with a timeout path, parallel paths, try / catch | Your own routes, steps that retry inside a request, a response you choose |
| How you call it | Its Run URL, the REST API, or another workflow                                                               | Its own URL, with an access key                                           |

### Building blocks

| Node               | What it does                              | Node              | What it does                             |
| ------------------ | ----------------------------------------- | ----------------- | ---------------------------------------- |
| **Step**           | Run your code with retries and backoff    | **Parallel**      | Run paths at the same time               |
| **Branch**         | Take a path based on a condition          | **Loop**          | Repeat steps (forEach, while, or count)  |
| **Exit**           | Leave a loop early, or stop the run       | **Try / Catch**   | Handle errors with try / catch / finally |
| **Sleep**          | Pause for a duration (up to a year)       | **Sleep Until**   | Pause until a timestamp                  |
| **Wait for Event** | Pause until an event arrives, or time out | **HTTP Request**  | Call an API with retries                 |
| **Call Workflow**  | Start another workflow                    | **Call Function** | Call one of your Functions               |

Add your own nodes and integrations from the Library on top.

### Built for teams, and their agents

- **Organizations, projects and workspaces:** admin, editor and viewer roles, invites and an audit log.
- **Access keys with limits:** give a key one workspace or several, and start runs from your own systems. Try the endpoints in the API playground.
- **Your coding agent:** install the skills, give it a project key and describe the job.

The [agent skills](https://docs.awaitstep.dev/agents/) teach Claude Code, Cursor, Codex and other coding agents to build with AwaitStep. They cover workflows, Functions, modules and custom nodes.

```bash
npx skills add awaitstep/awaitstep
```

Or install it in Claude Code from the plugin marketplace:

```text
/plugin marketplace add awaitstep/awaitstep
/plugin install awaitstep@awaitstep
```

---

## Documentation

- [Quickstart](https://docs.awaitstep.dev/getting-started/quickstart): Build and deploy your first workflow
- [Architecture](docs/architecture.md): System design, data flow, and package structure
- [API reference](docs/api-reference.md): All endpoints and database schema
- [How code is generated](docs/compilation.md): How the graph becomes deployed code
- [Custom nodes](docs/custom-nodes.md): Build and publish your own node types

**Built with** TypeScript &bull; React &bull; Hono &bull; Cloudflare Workers

## Security

To report a security vulnerability, see [SECURITY.md](SECURITY.md).

## AI Usage

This project uses AI tools during development. See [AI_USE.md](AI_USE.md) for details.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup instructions and guidelines.

## License

AwaitStep is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). Copyright 2026 AwaitStep.

The parts that end up inside your own deployed code are licensed under the [Apache License 2.0](packages/sdk/LICENSE) instead: `packages/sdk` (its runtime is copied into every deployed Worker), `packages/templates`, the node registry in `registry/`, and the agent skills in `skills/`. The packages and the registry carry their own `LICENSE` file; each skill declares `license: Apache-2.0` in its `SKILL.md`.

**Your generated code is yours.** Additional permission under GNU AGPL version 3 section 7: the code AwaitStep generates for your workflows and Functions, and the project files it writes for you, may be used, modified, deployed and distributed under terms of your choosing, even where they contain portions of AwaitStep's source. This permission covers that output only, not AwaitStep itself.

Versions 1.4.14 and earlier were released under Apache 2.0, and those releases stay under it.

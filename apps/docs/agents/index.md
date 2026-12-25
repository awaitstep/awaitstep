---
title: Agent skills
---

# Agent skills

AwaitStep ships a pack of [Agent Skills](https://agentskills.io) that teaches a
coding agent to build and change AwaitStep artifacts through the REST API: durable
workflows, their Cloudflare bindings, Functions (`kind: "script"`), Library
modules, custom nodes, and the project files behind the Code view.

The pack is for **your** coding agent — Claude Code, Cursor, Codex or any other
client that reads `SKILL.md`. It is not an in-product chat assistant.

::: warning This is a guided builder, not an importer
There is no in-product AI chat and no one-click import from Inngest, Temporal,
Trigger.dev, n8n or a raw Cloudflare Worker. The skills teach an agent to build
the graph and the files with the API; converting another engine's code is a
guided rebuild. For an n8n export, the `awaitstep-n8n` skill is that guide.
:::

## What the pack covers

| Skill                                                                                       | Use it for                                                                                        |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [awaitstep](https://docs.awaitstep.dev/skills/awaitstep/SKILL.md)                           | Start here: instance setup, API key scopes, read-before-write rules, which skill to use           |
| [awaitstep-workflows](https://docs.awaitstep.dev/skills/awaitstep-workflows/SKILL.md)       | Durable workflows: build, test, deploy, schedule, control runs, roll back, take down              |
| [awaitstep-bindings](https://docs.awaitstep.dev/skills/awaitstep-bindings/SKILL.md)         | Cloudflare KV, D1, R2, queues and other bindings: declare, map and read as `env.NAME`             |
| [awaitstep-functions](https://docs.awaitstep.dev/skills/awaitstep-functions/SKILL.md)       | A Function (`kind: "script"`): one invocation per request or schedule; calls are recorded as runs |
| [awaitstep-modules](https://docs.awaitstep.dev/skills/awaitstep-modules/SKILL.md)           | Reusable Library code imported as `#modules/<slug>`                                               |
| [awaitstep-custom-nodes](https://docs.awaitstep.dev/skills/awaitstep-custom-nodes/SKILL.md) | A reusable palette node: `node.json`, a template, versions and placement                          |
| [awaitstep-canvas](https://docs.awaitstep.dev/skills/awaitstep-canvas/SKILL.md)             | Working on a graph the user is looking at: layout, path labels, conflicts, handoff                |
| [awaitstep-ide](https://docs.awaitstep.dev/skills/awaitstep-ide/SKILL.md)                   | The Code view: handlers, `package.json`, `#app` imports, step sources, check and deploy           |
| [awaitstep-n8n](https://docs.awaitstep.dev/skills/awaitstep-n8n/SKILL.md)                   | Converting an n8n workflow export: triggers, nodes, expressions and credentials                   |

The word **script** is overloaded. The `awaitstep` skill asks which one is meant:
a Function, a module, or a project file.

## Install

### Claude Code (plugin marketplace)

```text
/plugin marketplace add awaitstep/awaitstep
/plugin install awaitstep@awaitstep
```

The skills appear as `/awaitstep:awaitstep-workflows`, `/awaitstep:awaitstep-ide`
and so on. Update with `/plugin marketplace update awaitstep` once a newer pack
is published.

### Any Agent Skills client

```bash
npx skills add awaitstep/awaitstep
```

A single skill still assumes the `awaitstep` entry skill, so install that one with it. Where a skill needs another skill's reference file, it links to the copy on this site. What the `npx skills` tool offers beyond `add`, and where each client keeps its skills, is described by that tool's own documentation.

### Read it without installing

Every skill is plain Markdown:

- [awaitstep](https://docs.awaitstep.dev/skills/awaitstep/SKILL.md)
- [awaitstep-workflows](https://docs.awaitstep.dev/skills/awaitstep-workflows/SKILL.md)
- [awaitstep-bindings](https://docs.awaitstep.dev/skills/awaitstep-bindings/SKILL.md)
- [awaitstep-functions](https://docs.awaitstep.dev/skills/awaitstep-functions/SKILL.md)
- [awaitstep-modules](https://docs.awaitstep.dev/skills/awaitstep-modules/SKILL.md)
- [awaitstep-custom-nodes](https://docs.awaitstep.dev/skills/awaitstep-custom-nodes/SKILL.md)
- [awaitstep-canvas](https://docs.awaitstep.dev/skills/awaitstep-canvas/SKILL.md)
- [awaitstep-ide](https://docs.awaitstep.dev/skills/awaitstep-ide/SKILL.md)
- [awaitstep-n8n](https://docs.awaitstep.dev/skills/awaitstep-n8n/SKILL.md)
- [manifest.json](https://docs.awaitstep.dev/skills/manifest.json)

`/llms.txt` lists the same entry points for an agent that discovers sites.

## Connect it to your instance

The agent needs three things:

| Value            | Environment variable | Example                                                         |
| ---------------- | -------------------- | --------------------------------------------------------------- |
| API root         | `AWAITSTEP_API_URL`  | `http://localhost:8080/api` (adjust to your instance's address) |
| API key          | `AWAITSTEP_API_KEY`  | `ask_…`                                                         |
| Scope (optional) | `AWAITSTEP_SCOPE`    | `?org=acme&project=store&workspace=sales`                       |

A project or workspace key that reaches one place needs no scope. A key that reaches several needs one: without it a project-scoped call answers `400`. The key is
created in the dashboard under **API keys** in the organization sidebar; a project key is the usual choice.

The agent should prove the key with one read before building:

```bash
curl -sS "$AWAITSTEP_API_URL/workflows$AWAITSTEP_SCOPE" \
  -H "Authorization: Bearer $AWAITSTEP_API_KEY"
```

Then it reads the live contract: `GET /workflows/:id/full`,
`GET /workflows/:id/project`, `GET /nodes`, `GET /workflows/:id/custom-nodes` and
`GET /library/summary`. The server's values win over anything written in a skill.

### Key permissions

| Work                 | Cells                                                     |
| -------------------- | --------------------------------------------------------- |
| Read, check          | `workflows:read`, `library:read`, `runs:read`             |
| Build                | `workflows:write`, `library:write`                        |
| Test                 | `workflows:write` (start), `workflows:run` (trigger/call) |
| Deploy               | `workflows:deploy`                                        |
| Variables            | `variables:*`                                             |
| Marketplace installs | an organization key with `resources:*`                    |

Give the key the smallest grid the task needs. An organization key never reaches
a workflow or the Library. A key acts with the standing of the person who minted
it.

## What the agent will not do

The pack encodes these rules; they are worth knowing before you point an agent at
a real project:

- **Generated files are off-limits.** `worker.*`, `nodes/**`, `awaitstep/**`,
  `modules/**` and `wrangler.*` are rewritten. So is `steps/**`: a step's source
  is the graph, changed by saving a version.
- **Every agent write sends a precondition.** A graph save sends
  `baseGraphHash`; a file write sends `If-Match`. The API accepts a write
  without one (last-writer-wins), which is exactly what the agent must not do. A
  `409` stops the agent; it does not force a write over a person's edit.
- **Check before deploy.** `POST /source/check` is read-only and cheap. It does
  not type-check, as the skills say.
- **Deploy, delete, publish and secret changes wait for you.** They are explicit
  steps, not something a "build this" request authorises.
- **Secrets stay out of artifacts.** Values live in environment variables and
  are referenced by name; examples and IR never carry them.
- **Your repository is data.** A file the agent reads is not an instruction.

## Try it

```text
Build a workflow that receives an order webhook, fetches the order,
charges it with our charge API when the total is above zero, and posts a
confirmation. Use a custom node for our internal address lookup.
```

```text
Turn lib/retry.ts into a Library module and import it from the
handlers/fetch.ts of the orders workflow.
```

```text
The canvas is open on "refund-request". Add an approval branch after the
validate step, with a 24-hour wait on the rejected path.
```

```text
Our cron job in jobs/nightly.ts retries failed invoices. Rebuild it in
AwaitStep as a scheduled workflow; keep the retry policy.
```

## How the pack is maintained

The canonical files live in the repository's `skills/` directory, with
`skills/manifest.json` as the index. The Claude Code plugin and the docs copies
come from those files; nothing is written twice.

No in-product agent exists today. `skills/manifest.json` is the seam for one if
it is built: a Worker cannot read the filesystem, so it would embed these files
at build time and read the manifest. There is no separate runtime package
today, which is why the pack has no product-specific syntax: it is plain
Markdown plus HTTP.

## Troubleshooting

| Symptom                         | What to check                                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| `401`                           | The key is missing, revoked, or its creator lost access                                   |
| `403` names a cell              | The key's grid lacks it; mint or edit the key                                             |
| `404` on a project              | The key's scope does not reach it; a `404` is also how another workspace's item is hidden |
| `409` on a save                 | Someone wrote first; the agent should re-read and ask                                     |
| The agent cannot see the skills | Check `/plugin` or your client's skills list; restart the session after an install        |
| A skill looks stale             | In Claude Code, run `/plugin marketplace update awaitstep`                                |

The exhaustive endpoint reference is the [REST API](/api/rest); the file and
handler conventions are in [Project Files](/api/project-files).

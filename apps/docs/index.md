---
title: Introduction
---

# Introduction

AwaitStep builds durable **Workflows** (multi-step, instance-based) and **Functions** (stateless, request-scoped). Design one on the canvas or write it in TypeScript in the Code view. Both edit the same workflow. AwaitStep is open source and runs on your own infrastructure.

Every workflow compiles to readable TypeScript. The default codegen is provider-neutral: a workflow compiles to an `awaitstep/workflow.ts` module that imports `#awaitstep/runtime` and names no deploy target. A provider adapter wraps that module in its own bootstrap. Cloudflare is the first adapter.

## What problem does it solve?

Writing durable workflow code by hand is tedious: retries, waits, branching and state all have to be wired correctly. AwaitStep gives you a canvas and a Code view for the same graph, then handles code generation, type checking, deployment to the account you connect, and a record of every run.

## Who is it for?

- Teams who want durable workflows without writing the structural plumbing by hand
- Developers who switch between designing a flow and writing its steps in TypeScript
- Teams who want their coding agents to build and change workflows through an API

## What AwaitStep is NOT

- **Not no-code.** You write expressions, and TypeScript when a step needs your own logic. AwaitStep generates the structural plumbing.
- **Not a proprietary engine.** Your workflows compile to TypeScript you can read in full in Code and through the API.
- **Not the runtime.** Your provider runs the workflow. AwaitStep builds and deploys it, starts runs, and records them.

## How it works

1. **Canvas or Code**: design the graph on the canvas, or write step modules and imports in the Code view.
2. **IR**: both save the same Intermediate Representation, a JSON document describing the workflow.
3. **Codegen**: AwaitStep compiles the IR to a provider-neutral `awaitstep/workflow.ts` plus one module per node.
4. **Deploy**: a provider adapter adds its bootstrap and deploy configuration. Cloudflare is the adapter shipped today: the bundle is deployed with `wrangler` to your Cloudflare account. <Badge type="warning" text="Cloudflare Only" />

## Workflows vs Functions

AwaitStep produces two artifact kinds:

- **Workflows**: durable, multi-step, instance-based. Compile to a provider-neutral `defineWorkflow` module. Support `sleep`, `sleep_until`, `wait_for_event`, runs/pause/resume/terminate, and the full [run lifecycle](/concepts/run-lifecycle).
- **Functions** (`kind: "script"`): stateless, request-scoped. Compile to a portable `runGraph` module plus a provider fetch handler. Each HTTP request is a fresh invocation, with no instance lifecycle. Each call is one run in the Runs tab, without steps. Designed for webhooks, HTTP proxies and transform-and-forward request handlers.

The discriminator is the `kind` field on the IR. See [Workflow IR](/concepts/workflow-ir#scripts-vs-workflows) for the type-level split and constraints.

## Key features

- A canvas and a Code view for the same workflow, with built-in nodes and Marketplace integrations
- Templates to start from, and a [Library](/nodes/library) of modules and custom nodes your workflows share
- Deploy from the dashboard to one or more connected accounts, with [versions and rollback](/deploying/versions) <Badge type="warning" text="Cloudflare Only" />
- [A page for every run](/monitoring/runs), and [failed runs in your Inbox and email](/monitoring/alerts)
- Scoped [API keys](/api/keys), a [REST API](/api/rest) and [agent skills](/agents/) for coding agents
- [Organizations, projects and workspaces](/concepts/teams), with roles for each
- Self-host with Docker, Node or Cloudflare Workers, on SQLite, PostgreSQL or D1
- Sign in with an email link, GitHub or Google, with [passkeys and authenticator apps](/concepts/teams#passkeys-and-authenticator-apps) as a second step

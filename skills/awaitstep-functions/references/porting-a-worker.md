# Porting an existing Worker

Most of a fetch Worker maps onto a Function (`kind: "script"`) or a workflow:
the handler becomes `handlers/fetch.ts` (or a Trigger node), `env` bindings
become workflow bindings and variables, queues become
`handlers/queue/<queue>.ts`, and cron triggers become Trigger schedules. Some
things do not carry over. A Worker that runs a Cloudflare Workflow
(`WorkflowEntrypoint`) has [its own guide](https://docs.awaitstep.dev/skills/awaitstep-workflows/references/from-cloudflare-workflows.md).

## The request stops at the handler

A step receives `{ env, event, inputs, ctx }`, not the `Request`. Request
method, URL, headers, the body stream and the abort signal are visible only in
`handlers/fetch.ts`; the graph's steps do not see them. In a workflow
`event.payload` is the run's params, which AwaitStep records in the run; do
not copy an authorization header or other secret into it. In a Function the
handler calls `runGraph(env, { payload })`. Put only the values a step needs
(an ID, a verified claim) into the payload.

The request's abort signal is not forwarded to steps. A durable step's timeout
is its node `timeout`; a Function step's wait and attempt timeout are capped at
30 seconds (see the Function's script reference). A long request body or a
streaming response needs the handler; the graph returns JSON.

## Bindings and runtime state

- Cloudflare rate-limiting bindings have no AwaitStep binding kind. Use a KV or
  D1 counter, or a separate Worker reached through a service binding.
- Module-level variables are not a cache: a Function call can get a fresh
  isolate, and a workflow's code can be replayed or restarted. Keep shared state
  in KV, D1, R2 or another durable service.
- Prefer Web APIs over Node-only ones. This provider enables Cloudflare's
  `nodejs_compat`, so some `node:*` modules (`node:path`, `node:process`,
  `node:buffer`) can work there, but another provider may not provide them, and
  `fs`, `eval` and `new Function` should not be relied on.

## Browser callers

`POST /run/:workflowId` needs an access key and takes a body of at most 100 KB;
never ship an access key in a browser. A deployed Function keeps `workersDev` on by
default, so it has a URL of its own, and you can add a custom domain or route
in its deploy config. Call that URL directly; the handler owns CORS headers and
the `OPTIONS` response. Requests sent to that URL are recorded as runs too,
started "Outside AwaitStep".

import { TEST_STEP_ERROR_LIMIT, TEST_STEP_OUTPUT_LIMIT } from '@awaitstep/codegen'
import { RUN_TRACKER_BINDING } from '../codegen/run-tracker.js'
import { MARKER_LINE_BUDGET, MAX_NAME, stepMarker } from './step-records.js'

/** Where a test session's entry module is written; the session's `main`. */
export const TEST_ENTRY_PATH = 'awaitstep-test-entry.js'

/**
 * A module the entry imports before the workflow's own: it holds
 * `console.log` as it was before the workflow's code could replace it, so
 * that code never sees a step line.
 */
export const TEST_LOG_PATH = 'awaitstep-test-log.js'
export const TEST_LOG_SOURCE = `// Generated for an AwaitStep test session: not part of a deploy.
export const log = console.log.bind(console);
`

/** The request header a runner sends to end one instance of a session. */
export const TEST_ACTION_HEADER = 'x-awaitstep-test-action'
/** With it, the session's token: only the runner can end an instance. */
export const TEST_TOKEN_HEADER = 'x-awaitstep-test-token'

export interface TestEntryOptions {
  /** The compiled entry it wraps, relative to the workspace (`worker.js`). */
  entry: string
  /** The workflow class the entry exports. */
  className: string
  /** The session's random token (`stepToken`): its step marker, and the key to terminate. */
  token: string
  /** The names of the session's secrets: their values are kept out of step output. */
  secretNames: readonly string[]
}

/**
 * The module a self-hosted test session runs in place of the workflow's own
 * entry, never part of a deploy. It re-exports the entry, with two changes:
 *
 * - the workflow journals its run as a deployed one does, and what would be
 *   its run tracker is stood in for by one that prints each of the journal's
 *   events as a marker line, which the runner turns into the instance's
 *   steps by the tracker's own rules (`step-records.ts`);
 * - its `fetch` ends one instance when the runner asks
 *   (`x-awaitstep-test-action: terminate`, `?instanceId=`).
 *
 * Names, output and errors leave without the session's secret values and
 * are cut to the limits Cloud keeps. Lines are printed through the
 * `console.log` held before the workflow's module ran (`TEST_LOG_PATH`).
 */
export function testEntrySource(options: TestEntryOptions): string {
  const from = JSON.stringify(`./${options.entry.replace(/^\.\//, '')}`)
  const className = options.className
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(className)) {
    throw new Error(`Not a class name: ${className}`)
  }
  if (!/^[0-9A-Za-z-]{16,128}$/.test(options.token)) throw new Error('Not a session token')
  // Imported first: evaluated before the workflow's module can touch `console`.
  return `// Generated for an AwaitStep test session: not part of a deploy.
import { log } from ${JSON.stringify(`./${TEST_LOG_PATH}`)};
import * as entry from ${from};
export * from ${from};

const MARKER = ${JSON.stringify(stepMarker(options.token))};
const TOKEN = ${JSON.stringify(options.token)};
const TOKEN_HEADER = ${JSON.stringify(TEST_TOKEN_HEADER)};
const SECRET_NAMES = ${JSON.stringify([...options.secretNames])};
const OUTPUT_LIMIT = ${TEST_STEP_OUTPUT_LIMIT};
const ERROR_LIMIT = ${TEST_STEP_ERROR_LIMIT};
const ACTION_HEADER = ${JSON.stringify(TEST_ACTION_HEADER)};
const LINE_BUDGET = ${MARKER_LINE_BUDGET};
const MAX_NAME = ${MAX_NAME};
const TRACKER = ${JSON.stringify(RUN_TRACKER_BINDING)};

function secretsOf(env) {
  return SECRET_NAMES.map((name) => env?.[name]).filter((value) => typeof value === "string" && value.length >= 6);
}

function redact(text, secrets) {
  let out = text;
  for (const secret of secrets) {
    out = out.split(secret).join("[secret]");
    const escaped = JSON.stringify(secret).slice(1, -1);
    if (escaped !== secret) out = out.split(escaped).join("[secret]");
  }
  return out;
}

function cutBytes(text, limit) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= limit) return text;
  return new TextDecoder().decode(bytes.subarray(0, limit)).replace(/\\uFFFD+$/, "");
}

function errorOf(error, secrets) {
  const message = redact(String(error.message ?? ""), secrets);
  const cut = cutBytes(message, ERROR_LIMIT);
  const name = typeof error.name === "string" ? redact(error.name, secrets).slice(0, 100) : "Error";
  return { name: name || "Error", message: cut === message ? cut : cut + "…" };
}

/** One of the journal's events as a line: its name, output and error as a test keeps them. */
function report(run, given, secrets) {
  try {
    const event = { ...given };
    let cut = false;
    if (typeof event.name === "string") event.name = redact(event.name, secrets).slice(0, MAX_NAME);
    if (typeof event.output === "string") {
      const text = redact(event.output, secrets);
      event.output = cutBytes(text, OUTPUT_LIMIT);
      cut = event.output !== text;
    }
    if (event.error && typeof event.error === "object") event.error = errorOf(event.error, secrets);
    // The steps a run's end lists are for a tracker that may have missed some; every line of a test's is read.
    delete event.stepKeys;
    const of = { runId: run.runId, createdAt: run.createdAt, codeAt: run.codeAt };
    let line = JSON.stringify({ ...of, cut, event });
    // Escaping can double cut output: past the budget, the step keeps its state, not its output.
    if (line.length > LINE_BUDGET && event.output !== undefined) {
      line = JSON.stringify({ ...of, cut: true, event: { ...event, output: undefined } });
    }
    log(MARKER + line);
  } catch {
    // A step's record is never worth failing the step over.
  }
}

/**
 * What stands in for the run tracker's namespace: a tracker for every run, which prints what the journal
 * tells it. Printing is none of the calls the platform counts, so the journal's limit on them is lifted.
 */
function printer(env) {
  const tracker = {
    async events(run, events) {
      if (!run || typeof run.runId !== "string" || !Array.isArray(events)) return;
      const secrets = secretsOf(env);
      for (const event of events) if (event && typeof event === "object") report(run, event, secrets);
    },
    async flush() {
      return null;
    },
  };
  return { unmetered: true, idFromName: (name) => name, get: () => tracker };
}

/** The Worker's env with the printer where the tracker's binding would be. */
function traced(env) {
  return { ...env, [TRACKER]: printer(env) };
}

export class ${className} extends entry.${className} {
  constructor(ctx, env) {
    super(ctx, traced(env));
  }
}

function sameToken(given) {
  if (typeof given !== "string" || given.length !== TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < TOKEN.length; i++) diff |= given.charCodeAt(i) ^ TOKEN.charCodeAt(i);
  return diff === 0;
}

async function terminate(request, env) {
  if (!sameToken(request.headers.get(TOKEN_HEADER))) {
    return Response.json({ message: "Not allowed" }, { status: 403 });
  }
  const instanceId = new URL(request.url).searchParams.get("instanceId");
  if (!instanceId) return Response.json({ message: "instanceId is required" }, { status: 400 });
  let instance;
  try {
    instance = await env.WORKFLOW.get(instanceId);
  } catch {
    return Response.json({ message: "No such instance" }, { status: 404 });
  }
  try {
    await instance.terminate();
  } catch {
    return Response.json({ error: "This run has already ended." }, { status: 409 });
  }
  return Response.json({ status: "terminated" });
}

const base = entry.default;
/** A handler that can start a run, given the env that prints the run's first word. */
const starting = (name) =>
  typeof base?.[name] === "function" ? { [name]: (first, env, ctx) => base[name](first, traced(env), ctx) } : {};
export default base && typeof base === "object"
  ? {
      ...base,
      ...starting("scheduled"),
      ...starting("queue"),
      async fetch(request, env, ctx) {
        if (request.headers.get(ACTION_HEADER) === "terminate") return terminate(request, env);
        if (typeof base.fetch !== "function") return new Response("Not found", { status: 404 });
        return base.fetch(request, traced(env), ctx);
      },
    }
  : base;
`
}

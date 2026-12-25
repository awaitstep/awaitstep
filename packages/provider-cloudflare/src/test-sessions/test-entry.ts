import type { HiddenText } from './hidden-text.js'
import { TEST_STEP_ERROR_LIMIT, TEST_STEP_OUTPUT_LIMIT } from '@awaitstep/codegen'
import { RUN_TRACKER_BINDING } from '../codegen/run-tracker.js'
import { scheduleMarker } from './schedule-records.js'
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

// The built-ins the session's token passes through, as they were before the
// workflow's code (or a library it imports) could replace them.
const apply = Reflect.apply;
const headersOf = Object.getOwnPropertyDescriptor(Request.prototype, "headers")?.get;
const getHeader = Headers.prototype.get;
const codeAt = String.prototype.charCodeAt;

/** One request header, read without the workflow's code seeing it. */
export function header(request, name) {
  const headers = headersOf ? apply(headersOf, request, []) : request.headers;
  return apply(getHeader, headers, [name]);
}

/** Whether two strings are the same, in time that does not depend on where they differ. */
export function sameText(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string" || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= apply(codeAt, given, [i]) ^ apply(codeAt, expected, [i]);
  return diff === 0;
}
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
  /** The names of the bindings with a test database: its address and password are kept out as well. */
  databaseNames?: readonly string[]
  /** The databases' hosts, which an error can name. */
  hiddenHosts?: readonly HiddenText[]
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
  const className = options.className
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(className)) {
    throw new Error(`Not a class name: ${className}`)
  }
  return `${entryHead(options)}
const MARKER = ${JSON.stringify(stepMarker(options.token))};
const TOKEN = ${JSON.stringify(options.token)};
const TOKEN_HEADER = ${JSON.stringify(TEST_TOKEN_HEADER)};
const ACTION_HEADER = ${JSON.stringify(TEST_ACTION_HEADER)};
const TRACKER = ${JSON.stringify(RUN_TRACKER_BINDING)};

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

async function terminate(request, env) {
  if (!sameText(header(request, TOKEN_HEADER), TOKEN)) {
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
      ...reportingScheduled(base, traced),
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

/** How long a test session waits on a function's answer to its schedule before showing what came. */
export const SCHEDULE_ANSWER_MS = 5_000

/** What a Function's test session runs in place of its entry: the entry, with its schedules' results shown. */
export type TestScriptEntryOptions = Omit<TestEntryOptions, 'className'>

/**
 * The module a self-hosted Function test session runs in place of its own
 * entry, never part of a deploy: the entry as it is, with its `scheduled`
 * printing what each run returned (see {@link testEntrySource}).
 */
export function testScriptEntrySource(options: TestScriptEntryOptions): string {
  return `${entryHead(options)}
const base = entry.default;
export default base && typeof base === "object"
  ? { ...base, ...reportingScheduled(base, (env) => env) }
  : base;
`
}

/**
 * The head both entries share: the held `log`, the entry re-exported, the
 * limits, the helpers that keep secrets out and cut what is printed, and the
 * `scheduled` that reports each run (`schedule-records.ts` reads it).
 */
function entryHead(options: TestScriptEntryOptions): string {
  const from = JSON.stringify(`./${options.entry.replace(/^\.\//, '')}`)
  if (!/^[0-9A-Za-z-]{16,128}$/.test(options.token)) throw new Error('Not a session token')
  // Imported first: evaluated before the workflow's module can touch `console`.
  return `// Generated for an AwaitStep test session: not part of a deploy.
import { header, log, sameText } from ${JSON.stringify(`./${TEST_LOG_PATH}`)};
import * as entry from ${from};
export * from ${from};

const SCHEDULE_MARKER = ${JSON.stringify(scheduleMarker(options.token))};
const SECRET_NAMES = ${JSON.stringify([...options.secretNames])};
const DATABASE_NAMES = ${JSON.stringify([...(options.databaseNames ?? [])])};
const HOSTS = ${JSON.stringify(options.hiddenHosts ?? [])}.map(({ source, flags }) => new RegExp(source, flags));
const OUTPUT_LIMIT = ${TEST_STEP_OUTPUT_LIMIT};
const ERROR_LIMIT = ${TEST_STEP_ERROR_LIMIT};
const LINE_BUDGET = ${MARKER_LINE_BUDGET};
const MAX_NAME = ${MAX_NAME};
const ANSWER_MS = ${SCHEDULE_ANSWER_MS};

/** A database's address as \`URL\` writes it, and its password as written there, raw and encoded. */
function addressParts(database) {
  const password = database?.password;
  const parts = [password];
  if (typeof password === "string") parts.push(encodeURIComponent(password));
  try {
    const url = new URL(database.connectionString);
    parts.unshift(url.href);
    parts.push(url.password);
  } catch {
    // Not an address: what it says is hidden as a whole.
  }
  return parts;
}

function secretsOf(env) {
  const databases = DATABASE_NAMES.map((name) => env?.[name]);
  return [
    ...SECRET_NAMES.map((name) => env?.[name]),
    ...databases.map((database) => database?.connectionString),
    ...databases.flatMap(addressParts),
  ].filter((value) => typeof value === "string" && value.length >= 6);
}

function redact(text, secrets) {
  let out = text;
  for (const secret of secrets) {
    out = out.split(secret).join("[secret]");
    const escaped = JSON.stringify(secret).slice(1, -1);
    if (escaped !== secret) out = out.split(escaped).join("[secret]");
  }
  for (const host of HOSTS) out = out.replace(host, "[secret]");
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

/** A run's result as text: a string as it came, anything else as JSON, or a word when it can't be printed. */
function textOf(result) {
  if (typeof result === "string") return result;
  try {
    const json = JSON.stringify(result, null, 2);
    if (typeof json === "string") return json;
  } catch {
    // Cyclic, a BigInt: said as a word below.
  }
  try {
    return String(result);
  } catch {
    return "[unprintable]";
  }
}

/**
 * A function's answer to its schedule (the generated call returns it unread):
 * JSON or plain text, read for at most ANSWER_MS and OUTPUT_LIMIT bytes, then
 * let go, so a stream that never ends holds the report back only so long.
 */
async function answerOf(response) {
  const type = response.headers.get("content-type") ?? "";
  if (!response.body || !/^(application\\/json|text\\/plain)\\s*(;|$)/i.test(type)) return undefined;
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  const deadline = Date.now() + ANSWER_MS;
  let timer;
  try {
    while (size <= OUTPUT_LIMIT) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      const next = await Promise.race([
        reader.read(),
        new Promise((resolve) => (timer = setTimeout(() => resolve(null), left))),
      ]);
      clearTimeout(timer);
      if (!next || next.done) break;
      chunks.push(next.value);
      size += next.value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(Math.min(size, OUTPUT_LIMIT + 4));
  let at = 0;
  for (const chunk of chunks) {
    if (at >= bytes.length) break;
    const part = chunk.subarray(0, bytes.length - at);
    bytes.set(part, at);
    at += part.length;
  }
  const text = new TextDecoder().decode(bytes);
  try {
    return JSON.parse(text);
  } catch {
    return text || undefined;
  }
}

/** What a run returned, as Output shows it: secrets out, cut to the limit. Never throws. */
async function shownResult(result, secrets) {
  try {
    const value = result instanceof Response ? await answerOf(result) : result;
    if (value === undefined) return {};
    const text = redact(textOf(value), secrets);
    const output = cutBytes(text, OUTPUT_LIMIT);
    return { output, cut: output !== text };
  } catch {
    return {};
  }
}

function scheduleReport(fields) {
  try {
    let line = JSON.stringify(fields);
    // Escaping can double cut output: past the budget, the run is reported without it.
    if (line.length > LINE_BUDGET) line = JSON.stringify({ ...fields, output: undefined, cut: true });
    log(SCHEDULE_MARKER + line);
  } catch {
    // A report is never worth failing the run over.
  }
}

/**
 * The entry's \`scheduled\`, reporting each run it made (the generated one
 * returns them) or the error it ended with; \`envOf\` is the env it runs with.
 */
function reportingScheduled(base, envOf) {
  if (typeof base?.scheduled !== "function") return {};
  return {
    async scheduled(controller, env, ctx) {
      const name = typeof controller?.cron === "string" ? controller.cron.slice(0, MAX_NAME) : "";
      const secrets = secretsOf(env);
      try {
        const runs = await base.scheduled(controller, envOf(env), ctx);
        const reported = Array.isArray(runs)
          ? runs.filter((run) => run && typeof run === "object" && typeof run.schedule === "string")
          : [];
        // An empty list: no schedule by this name, so nothing ran. Anything else (a handler or an
        // annotation of its own answered) ran with nothing to show.
        if (!Array.isArray(runs)) scheduleReport({ schedule: name, ok: true });
        for (const run of reported) {
          const schedule = redact(run.schedule, secrets).slice(0, MAX_NAME);
          scheduleReport({ schedule, ok: true, ...(await shownResult(run.result, secrets)) });
        }
        return runs;
      } catch (error) {
        const given = error && typeof error === "object" ? error : { message: String(error) };
        scheduleReport({ schedule: name, ok: false, error: errorOf(given, secrets) });
        throw error;
      }
    },
  };
}
`
}

import { TEST_STEP_ERROR_LIMIT, TEST_STEP_OUTPUT_LIMIT } from '@awaitstep/codegen'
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
 * - the workflow class runs with its `step` wrapped, so each step's events
 *   (a wait began, an attempt began or failed, it finished or failed) are
 *   printed as one marker line each, which the runner turns into the
 *   instance's steps, as Cloud's runner records them;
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
  const thrown = error instanceof Error ? error : new Error(String(error));
  const message = redact(String(thrown.message ?? ""), secrets);
  const cut = cutBytes(message, ERROR_LIMIT);
  const name = typeof thrown.name === "string" ? redact(thrown.name, secrets).slice(0, 100) : "Error";
  return { name: name || "Error", message: cut === message ? cut : cut + "…" };
}

function outputOf(value, secrets) {
  if (value === undefined) return {};
  let text;
  try {
    text = JSON.stringify(value) ?? "null";
  } catch {
    return { output: "[output that cannot be shown as JSON]" };
  }
  text = redact(text, secrets);
  const cut = cutBytes(text, OUTPUT_LIMIT);
  if (cut !== text) return { output: cut, outputTruncated: true };
  try {
    return { output: JSON.parse(text) };
  } catch {
    return { output: text, outputTruncated: true };
  }
}

function report(record) {
  try {
    let line = JSON.stringify(record);
    // Escaping can double cut output: past the budget, the step keeps its state, not its output.
    if (line.length > LINE_BUDGET && record.output !== undefined) {
      line = JSON.stringify({ ...record, output: undefined, outputTruncated: true });
    }
    log(MARKER + line);
  } catch {
    // A step's record is never worth failing the step over.
  }
}

function traced(step, instanceId, env) {
  const seen = new Map();
  const secrets = () => secretsOf(env);
  const next = (kind, name) => {
    const key = kind + ":" + name;
    const index = (seen.get(key) ?? 0) + 1;
    seen.set(key, index);
    const label = redact(String(name), secrets()).slice(0, MAX_NAME);
    return (event, extra) => report({ instanceId, name: label, kind, index, event, at: Date.now(), ...extra });
  };
  const wait = async (record, run, withOutput) => {
    record("waiting");
    let value;
    try {
      value = await run();
    } catch (error) {
      record("failed", { error: errorOf(error, secrets()) });
      throw error;
    }
    record("done", withOutput ? outputOf(value, secrets()) : {});
    return value;
  };
  const wrapped = {
    async do(name, ...rest) {
      const record = next("do", name);
      const at = rest.findIndex((arg) => typeof arg === "function");
      if (at >= 0) {
        const callback = rest[at];
        rest[at] = async (context) => {
          const attempt = context?.attempt ?? 1;
          record("attempt", { attempt });
          let value;
          try {
            value = await callback(context);
          } catch (error) {
            record("attemptFailed", { attempt, error: errorOf(error, secrets()) });
            throw error;
          }
          record("done", outputOf(value, secrets()));
          return value;
        };
      }
      try {
        return await step.do(name, ...rest);
      } catch (error) {
        record("failed", { error: errorOf(error, secrets()) });
        throw error;
      }
    },
    sleep(name, duration) {
      return wait(next("sleep", name), () => step.sleep(name, duration), false);
    },
    sleepUntil(name, at) {
      return wait(next("sleep", name), () => step.sleepUntil(name, at), false);
    },
    waitForEvent(name, options) {
      return wait(next("waitForEvent", name), () => step.waitForEvent(name, options), true);
    },
  };
  return new Proxy(step, {
    get(target, prop) {
      if (Object.prototype.hasOwnProperty.call(wrapped, prop)) return wrapped[prop];
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export class ${className} extends entry.${className} {
  async run(event, step) {
    const instanceId = typeof event?.instanceId === "string" ? event.instanceId : "";
    return super.run(event, instanceId ? traced(step, instanceId, this.env) : step);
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
export default base && typeof base === "object"
  ? {
      ...base,
      async fetch(request, env, ctx) {
        if (request.headers.get(ACTION_HEADER) === "terminate") return terminate(request, env);
        if (typeof base.fetch !== "function") return new Response("Not found", { status: 404 });
        return base.fetch(request, env, ctx);
      },
    }
  : base;
`
}

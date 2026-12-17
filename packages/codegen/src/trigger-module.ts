import {
  hasHandlerModules,
  inputSourceOf,
  inputsTypeSource,
  type ProjectHandlerModules,
  type WorkflowTrigger,
} from '@awaitstep/ir'
import type { HandlerTarget } from './handlers.js'
import { INPUTS_RUNTIME_SOURCE } from './inputs-source.js'
import { INSTANCE_ID } from './run-contract.js'
import { AWAITSTEP_MODULE_DIR } from './runtime.js'
import type { GeneratedFile } from './types.js'

/** Bundle path of the module generated from the Trigger node, imported as `#awaitstep/trigger`. */
export const TRIGGER_MODULE_PATH = `${AWAITSTEP_MODULE_DIR}trigger.ts`

/** Bundle path of the inputs validator the trigger module calls, `#awaitstep/inputs`. */
export const INPUTS_MODULE_PATH = `${AWAITSTEP_MODULE_DIR}inputs.ts`

/** The answer a worker gives every request when its trigger has HTTP off. */
export const NO_HTTP_TRIGGER_MESSAGE = 'This workflow has no HTTP trigger'

/** The same for a function. */
export const NO_HTTP_FUNCTION_TRIGGER_MESSAGE = 'This function has no HTTP trigger'

// No prototype: `?__proto__=` or `?toString=` is a value like any other.
const READ_QUERY = `  const query: Record<string, string | string[]> = Object.create(null);
  for (const [key, value] of new URL(request.url).searchParams) {
    const known = query[key];
    query[key] = known === undefined ? value : Array.isArray(known) ? [...known, value] : [known, value];
  }
  const value: unknown = query;`

const READ_BODY = `  const text = await request.text();
  let value: unknown = undefined;
  if (text.trim() !== "") {
    try {
      value = JSON.parse(text);
    } catch {
      return { ok: false, response: Response.json({ error: "The body must be JSON" }, { status: 400 }) };
    }
  }`

/**
 * A path as the trigger compares it: no slash at its end, the root as "/". `/v1/` and `/v1` are one
 * place.
 */
const normalPath = (path: string): string => path.replace(/\/+$/, '') || '/'

/** Where the trigger answers when a deploy says nothing more: the root of its address. */
export const TRIGGER_ROOT = '/'

/** What says how a bundle's trigger module is generated. */
export interface TriggerModuleOptions {
  /**
   * The root of each address the deploy answers at, as a path: "/" for a domain of its own, "/v1" for
   * one mounted under a route. The trigger answers at these and nowhere else. "/" is always one.
   */
  roots?: readonly string[]
}

function startRun(target: HandlerTarget): string {
  return target === 'script'
    ? `    return Response.json(await runGraph(env, { payload: read.params }));`
    : `    const options = read.instanceId ? { instanceId: read.instanceId } : undefined;
    return Response.json(await startWorkflow(env, read.params, options), { status: 202 });`
}

/**
 * `awaitstep/trigger.ts`: the HTTP entry the Trigger node describes. Read-only
 * and rebuilt on every generate. `readInputs` checks a request against the
 * declared inputs; the default export answers as the node is set up, and a
 * project's own `handlers/fetch.ts` may call either.
 */
export function triggerModuleSource(
  trigger: WorkflowTrigger,
  target: HandlerTarget,
  options: TriggerModuleOptions = {},
): string {
  const method = trigger.http?.method
  const roots = [...new Set([TRIGGER_ROOT, ...(options.roots ?? [])].map(normalPath))]
  const source = inputSourceOf(method ?? 'POST')
  const graphImport =
    target === 'script'
      ? 'import { runGraph } from "#awaitstep/function";'
      : `import { startWorkflow${method && method !== 'GET' ? ', workflowStatus' : ''} } from "#awaitstep/workflow";`
  const run =
    target === 'script'
      ? 'return runGraph(env, { payload: runInputs(params) });'
      : 'return startWorkflow(env, runInputs(params));'

  const header = `// Generated from the Trigger node — do not edit. Change the node, or edit
// handlers/fetch.ts and handlers/scheduled.ts, which call what this exports.
${graphImport}
import { validateInputs, type TriggerInput } from "#awaitstep/inputs";
import type { FetchContext } from "#awaitstep/runtime";
import type { Env } from "#awaitstep/env";

const INPUTS: TriggerInput[] = ${JSON.stringify(trigger.inputs)};

const TURNED_AWAY = new WeakSet<Response>();

function turnedAway(response: Response): Response {
  TURNED_AWAY.add(response);
  return response;
}

/**
 * Whether \`response\` answered a request that was not for this trigger: one to
 * another path, with another method, or any at all while HTTP is off. Nothing
 * ran for it, so a deploy that records its runs keeps none.
 */
export function wasTurnedAway(response: Response): boolean {
  return TURNED_AWAY.has(response);
}

/** What a run is given, as the Trigger node declares it. */
export type Inputs = ${inputsTypeSource(trigger.inputs)};

/**
 * The request's inputs, checked against the Trigger node: read from the
 * ${source === 'query' ? 'query string' : 'JSON body'}, with defaults filled in. \`instanceId\`, when the request
 * sent one, names the run. On a problem, the answer to give: \`400\` for a body
 * that isn't JSON, \`422\` for inputs or an \`instanceId\` that break the rules.
 */
export async function readInputs(
  request: Request,
): Promise<{ ok: true; params: Inputs; instanceId?: string } | { ok: false; response: Response }> {
${source === 'query' ? READ_QUERY : READ_BODY}
  const checked = validateInputs(INPUTS, value, "${source}");
  if (checked.ok === false) {
    return {
      ok: false,
      response: Response.json({ error: "The inputs are not valid", fields: checked.fields }, { status: 422 }),
    };
  }
  const named = (value as { instanceId?: unknown } | null | undefined)?.instanceId;
  const instanceId = typeof named === "string" && named.trim() !== "" ? named : undefined;
  if (instanceId !== undefined && !/${INSTANCE_ID.source}/.test(instanceId)) {
    return {
      ok: false,
      response: Response.json(
        { error: "instanceId takes up to 100 letters, digits, - or _, not starting with -" },
        { status: 422 },
      ),
    };
  }
  return { ok: true, params: checked.params as Inputs, ...(instanceId !== undefined && { instanceId }) };
}

/**
 * \`params\` checked against the Trigger node, with defaults filled in, as a
 * request's would be.${
   target === 'script'
     ? ''
     : ` Every run's payload passes through this before its
 * first step, however the run was started: a request, a schedule, another
 * workflow's call, the AwaitStep API or \`env.WORKFLOW.create\` in your own code.`
 }
 * Throws on a problem${target === 'script' ? '' : ', which fails the run'}.
 */
export function runInputs(params: unknown): Inputs {
  const checked = validateInputs(INPUTS, params);
  if (checked.ok === false) {
    // The first few are enough to fix it: the message never grows with the payload.
    const problems = checked.fields.slice(0, 5).map((field) => \`\${field.path || "payload"}: \${field.message}\`);
    const more = checked.fields.length > 5 ? \`; and \${checked.fields.length - 5} more\` : "";
    throw new Error(\`The inputs are not valid (\${problems.join("; ")}\${more})\`);
  }
  return checked.params as Inputs;
}

/**
 * ${target === 'script' ? 'Runs the function' : 'Starts a run'} with \`params\` checked and defaulted as a request's
 * would be, whatever the HTTP settings: each schedule calls this.
 */
export async function runTrigger(env: Env, params: unknown): Promise<unknown> {
  ${run}
}
`

  if (!method) {
    return `${header}
/** HTTP is off on the Trigger node: nothing starts over HTTP. */
export default async function httpTrigger(_context: FetchContext<Env>): Promise<Response> {
  return turnedAway(Response.json({ error: ${JSON.stringify(target === 'script' ? NO_HTTP_FUNCTION_TRIGGER_MESSAGE : NO_HTTP_TRIGGER_MESSAGE)} }, { status: 404 }));
}
`
  }

  // A workflow's status stays one GET away, unless GET is how it starts.
  const statusRoute =
    target === 'workflow' && method !== 'GET'
      ? `    if (request.method === "GET") {
      const instanceId = new URL(request.url).searchParams.get("instanceId");
      if (instanceId) {
        const status = await workflowStatus(env, instanceId);
        if (!status) return Response.json({ error: "Instance not found" }, { status: 404 });
        return Response.json(status);
      }
    }
`
      : ''

  return `${header}
/** The paths this trigger answers at: the root of each address the deploy has. */
const ROOTS: string[] = ${JSON.stringify(roots)};

/**
 * Answers as the Trigger node is set up: a ${method} to the root with valid inputs ${target === 'script' ? 'runs the function' : 'starts a run'}.
 * Any other path is not found: a browser's request for /favicon.ico ${target === 'script' ? 'runs' : 'starts'} nothing.
 */
export default async function httpTrigger({ request, env }: FetchContext<Env>): Promise<Response> {
  try {
    const path = new URL(request.url).pathname.replace(/\\/+$/, "") || "/";
    if (!ROOTS.includes(path)) {
      return turnedAway(Response.json({ error: "Not found" }, { status: 404 }));
    }
${statusRoute}    if (request.method !== "${method}") {
      return turnedAway(
        Response.json({ error: "Send a ${method} request" }, { status: 405, headers: { Allow: "${method}" } }),
      );
    }
    const read = await readInputs(request);
    if (read.ok === false) return read.response;
${startRun(target)}
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
`
}

/**
 * The `handlers/fetch.ts` a project with a Trigger node holds: the node's own
 * answer, with room to add checks before it. The node's settings keep applying.
 */
export function triggerFetchScaffold(): string {
  return `import httpTrigger from "#awaitstep/trigger";
import type { FetchContext } from "#awaitstep/runtime";
import type { Env } from "#awaitstep/env";

// Your HTTP entry. \`httpTrigger\` answers as the Trigger node is set up; add
// your own checks (a token, a signature) before it, or call \`readInputs\` to
// take the request's inputs and answer yourself (import it from the same module).
export default async function (context: FetchContext<Env>): Promise<Response> {
  return httpTrigger(context);
}
`
}

/**
 * The `handlers/scheduled.ts` a project with a Trigger node holds while the
 * node has schedules: each starts a run with its inputs, checked as a
 * request's would be.
 */
export function triggerScheduledScaffold(): string {
  return `import { runTrigger } from "#awaitstep/trigger";
import type { ScheduledContext } from "#awaitstep/runtime";
import type { Env } from "#awaitstep/env";

// Runs on each of the Trigger node's schedules. \`runTrigger\` checks the
// schedule's inputs and starts the run; add your own work around it. What it
// returns shows in a test session's Output.
export default async function ({ env, params }: ScheduledContext<Env>): Promise<unknown> {
  return runTrigger(env, params);
}
`
}

/**
 * What the Code view shows for `awaitstep/inputs.ts`: its contract, not its
 * workings. The validator is built on zod, which stays an implementation
 * detail; a deploy bundles the real module.
 */
const INPUTS_DECLARATIONS = `// Generated — do not edit. Checks a request's inputs against the Trigger node.
export interface TriggerInput {
  name: string;
  type: "string" | "number" | "integer" | "boolean" | "object" | "array";
  required?: boolean;
  default?: unknown;
  enum?: string[];
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: "email" | "url" | "uuid" | "datetime";
  min?: number;
  max?: number;
  items?: Omit<TriggerInput, "name">;
  fields?: TriggerInput[];
}

/** One problem with one value: its dotted path (\`items.0.sku\`) and what is wrong. */
export interface InputProblem {
  path: string;
  message: string;
}

/** Checks a JSON body, or a query string's text values, against the declared inputs. */
export declare function validateInputs(
  inputs: readonly TriggerInput[],
  value: unknown,
  source?: "body" | "query",
): { ok: true; params: unknown } | { ok: false; fields: InputProblem[] };
`

/**
 * The modules a bundle carries for its Trigger node, or none without one:
 * `awaitstep/trigger.ts` and the validator it calls. `presentation` is the
 * Code view's bundle, which shows the validator's declarations only.
 */
export function triggerBundleFiles(
  trigger: WorkflowTrigger | undefined,
  target: HandlerTarget,
  options: { presentation?: boolean } & TriggerModuleOptions = {},
): GeneratedFile[] {
  if (!trigger) return []
  const source = triggerModuleSource(trigger, target, { roots: options.roots })
  return [
    { path: TRIGGER_MODULE_PATH, source, role: 'module' },
    {
      path: INPUTS_MODULE_PATH,
      source: options.presentation
        ? INPUTS_DECLARATIONS
        : `// Generated from @awaitstep/ir — do not edit.\n${INPUTS_RUNTIME_SOURCE}`,
      role: 'module',
    },
  ]
}

/** How a workflow's entry imports the check every run's payload passes through. */
export const TRIGGER_RUN_INPUTS_IMPORT =
  'import { runInputs as awaitstepRunInputs } from "#awaitstep/trigger";'

/** The name an entry knows the trigger's check of a turned-away answer by. */
export const TRIGGER_TURNED_AWAY = 'awaitstepTurnedAway'

/** How an entry imports that check: an entry that records its runs keeps none for such an answer. */
export const TRIGGER_TURNED_AWAY_IMPORT = `import { wasTurnedAway as ${TRIGGER_TURNED_AWAY} } from "#awaitstep/trigger";`

/** How an entry imports the Trigger node's non-HTTP run, for its schedules. */
export const TRIGGER_RUN_IMPORT =
  'import { runTrigger as awaitstepRunTrigger } from "#awaitstep/trigger";'

/**
 * The handler modules an entry wires, with the Trigger node's module as the
 * fetch handler when the project has none of its own: `handlers/fetch.ts`
 * always wins, and a document without a trigger, or still on annotated
 * trigger code, keeps what it has.
 */
export function withTriggerFetch(
  modules: ProjectHandlerModules,
  trigger: WorkflowTrigger | undefined,
  legacyTriggerCode?: string,
): ProjectHandlerModules {
  if (!trigger || modules.fetch) return modules
  // A project still on annotated trigger code keeps it: wiring a module would
  // switch the entry to handler modules and drop that code.
  if (legacyTriggerCode?.trim() && !hasHandlerModules(modules)) return modules
  return { ...modules, fetch: TRIGGER_MODULE_PATH }
}

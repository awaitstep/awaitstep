import { CORE_RUNTIME_IMPORT, RUNTIME_MODULE_PATH, type GeneratedFile } from '@awaitstep/codegen'
import { RUNTIME_MODULE_SOURCE } from '@awaitstep/sdk/runtime-source'
import { CLOUDFLARE_PRIMITIVES_SOURCE } from '../runtime/cloudflare-source.js'

// Re-exported for the browser IDE, which declares the same modules globally.
export { CLOUDFLARE_PRIMITIVES_SOURCE, RUNTIME_MODULE_SOURCE }

/** Header on every emitted runtime module, so a reader knows where it came from. */
const GENERATED_HEADER = '// Generated from @awaitstep/sdk — do not edit.\n'
const CLOUDFLARE_HEADER = '// Generated from @awaitstep/provider-cloudflare — do not edit.\n'

/** Bundle path of the Cloudflare product-primitive module. */
export const CLOUDFLARE_PRIMITIVES_MODULE_PATH = 'awaitstep/cloudflare.ts'

/** The import specifier generated code uses for Cloudflare-only primitives. */
export const CLOUDFLARE_PRIMITIVES_IMPORT = '#awaitstep/cloudflare'

/**
 * The core runtime module emitted into a workflow bundle: the authoring
 * surface the generated workflow imports through `#awaitstep/runtime`. It is
 * the SDK's own source, so the package and the bundle cannot drift.
 */
export function runtimeModuleFile(): GeneratedFile {
  return {
    path: RUNTIME_MODULE_PATH,
    source: `${GENERATED_HEADER}${RUNTIME_MODULE_SOURCE}`,
    role: 'module',
  }
}

/**
 * The Cloudflare primitive module, emitted only when the workflow uses one.
 * Importing it is the capability declaration the deploy checks.
 */
export function cloudflarePrimitivesModuleFile(): GeneratedFile {
  return {
    path: CLOUDFLARE_PRIMITIVES_MODULE_PATH,
    source: `${CLOUDFLARE_HEADER}${CLOUDFLARE_PRIMITIVES_SOURCE}`,
    role: 'module',
  }
}

/**
 * The import the provider bootstrap needs: the context factory and the types
 * its host adapter is declared against.
 */
export const BOOTSTRAP_RUNTIME_IMPORT = `import { createWorkflowContext } from "${CORE_RUNTIME_IMPORT}";`

/**
 * The Cloudflare platform adapter. The stable name is
 * `createAwaitstepPlatform`; the generated entry never names Cloudflare. It
 * reads the node's provider-scoped `params.cf` (a binding name, retention) and
 * otherwise derives the binding from the export/script name.
 *
 * `retention` is baked in because a child workflow create needs the same
 * retention the rest of the bundle uses.
 */
export function cloudflarePlatformHelper(retention: string): string {
  return `function cfParams(options: { params?: Record<string, unknown> }): Record<string, unknown> {
  const cf = options.params?.cf;
  return cf && typeof cf === "object" ? (cf as Record<string, unknown>) : {};
}

function cfExplicitBinding(options: { params?: Record<string, unknown> }): string {
  const explicit = cfParams(options).binding;
  return typeof explicit === "string" ? explicit.trim() : "";
}

// An AwaitStep target is bound under a name derived from its id (awaitstepCallBinding in naming.ts):
// letters and digits stay, "_" doubles, anything else becomes "_<hex>_". The two must agree.
function awaitstepCallBinding(kind: "workflow" | "script", id: string): string {
  const encoded = id
    .trim()
    .replace(/[^A-Za-z0-9]/g, (c) => (c === "_" ? "__" : "_" + c.charCodeAt(0).toString(16) + "_"));
  return (kind === "workflow" ? "AWAITSTEP_WF_" : "AWAITSTEP_FN_") + encoded;
}

function cfUpperSnake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
}

// The bindings a workflow call may be reached through, in the deploy's order (subWorkflowBindingName):
// cf.binding; a class typed on the Cloudflare side (or exportName); else the AwaitStep id's binding, then
// one named as the workflow's name, for code that names a Cloudflare workflow outright.
function cfWorkflowBindings(options: { exportName?: string; workflow?: string; params?: Record<string, unknown> }): string[] {
  const explicit = cfExplicitBinding(options);
  if (explicit) return [explicit];
  const className = cfParams(options).className;
  const typed = typeof className === "string" && className.trim() ? className : options.exportName;
  if (typed) return [cfUpperSnake(typed)];
  const name = options.workflow ?? "";
  if (!name.trim()) return [];
  return [awaitstepCallBinding("workflow", name), cfUpperSnake(name.replace(/^awaitstep-/i, "") || name)];
}

// A Worker name as the deploy binds it (workerNameToBinding): the two must agree.
function cfWorkerBinding(name: string): string {
  if (!name.trim()) return "";
  const stripped = name.replace(/^awaitstep-/i, "");
  const base = stripped.trim().length > 0 ? stripped : name;
  const sanitized = base
    .replace(/[^A-Za-z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  if (!sanitized) return "";
  return /^[0-9]/.test(sanitized) ? "W_" + sanitized : sanitized;
}

// The bindings a function call may be reached through, in the deploy's order (subScriptBindingName):
// cf.binding; a Worker typed on the Cloudflare side; else the AwaitStep id's binding, then one named
// after the Worker, for code that names a Worker outright.
function cfScriptBindings(options: { script?: string; params?: Record<string, unknown> }): string[] {
  const explicit = cfExplicitBinding(options);
  if (explicit) return [explicit];
  const scriptName = cfParams(options).scriptName;
  if (typeof scriptName === "string" && scriptName.trim()) return [cfWorkerBinding(scriptName)];
  const name = options.script ?? "";
  if (!name.trim()) return [];
  return [awaitstepCallBinding("script", name), cfWorkerBinding(name)];
}

// How many workflows may start one another in a chain. Without it, a workflow that calls itself through
// others (A calls B, B calls A) starts runs for as long as it stays deployed.
const AWAITSTEP_MAX_CALL_DEPTH = 5;

// A run another workflow started says how deep it is at the end of its instance id, as startWorkflow
// below names it. Any other run is the first of its chain.
function awaitstepCallDepth(instanceId: string | undefined): number {
  const marked = /_depth(\\d{1,3})$/.exec(instanceId ?? "");
  return marked ? Number(marked[1]) : 0;
}

// A function has no run id to carry its place in the chain: a call to it says how deep its caller is in
// this header, and the env its handler is given for that request is remembered with it. Without it a
// workflow that calls a function that starts the workflow again would count from one every time.
const AWAITSTEP_CALL_DEPTH_HEADER = "x-awaitstep-call-depth";
const awaitstepCallerDepths = new WeakMap<object, number>();

/** A function's handlers, so that what it starts when another artifact called it counts from the caller. */
export function awaitstepCalled<H extends object>(handlers: H): H {
  const inner = (handlers as { fetch?: (...args: any[]) => unknown }).fetch;
  if (!inner) return handlers;
  return {
    ...handlers,
    fetch(request: Request, env: Env, ...rest: unknown[]) {
      const said = /^\\d{1,3}$/.exec(request.headers.get(AWAITSTEP_CALL_DEPTH_HEADER) ?? "");
      if (!said) return inner.call(handlers, request, env, ...rest);
      const called = { ...(env as object) } as Env;
      awaitstepCallerDepths.set(called as object, Number(said[0]));
      return inner.call(handlers, request, called, ...rest);
    },
  } as H;
}

/** \`instanceId\`: the run this is made for, when it is a workflow's. */
export function createAwaitstepPlatform(env: Env, instanceId?: string): PlatformHost {
  const depth =
    Math.max(awaitstepCallDepth(instanceId), awaitstepCallerDepths.get(env as object) ?? 0) + 1;
  const bindings = env as unknown as Record<string, any>;
  // Another workflow is bound only when the graph has a Call Workflow node for it.
  const workflowBinding = (options: { workflow: string; exportName?: string; params?: Record<string, unknown> }) => {
    const names = cfWorkflowBindings(options);
    const name = names.find((candidate) => bindings[candidate]);
    if (!name) {
      throw new Error(\`Workflow "\${options.workflow}" is not bound here: add a Call Workflow node for it\`);
    }
    return bindings[name];
  };
  return {
    async startWorkflow(options) {
      if (depth > AWAITSTEP_MAX_CALL_DEPTH) {
        throw new NonRetryableError(\`Workflow "\${options.workflow}" was not started: this run is already \${AWAITSTEP_MAX_CALL_DEPTH} calls deep. A workflow in the chain is calling itself, directly or through another.\`);
      }
      const cf = cfParams(options);
      const retention = cf.retention ?? ${retention};
      const instance = await workflowBinding(options).create({
        id: crypto.randomUUID() + "_depth" + depth,
        ...(options.input !== undefined && { params: options.input }),
        ...(retention !== undefined && { retention }),
      });
      return { instanceId: instance.id };
    },
    async getInstance(instanceId, options) {
      const instance = await workflowBinding(options).get(instanceId).catch(() => null);
      if (!instance) return null;
      return {
        instanceId,
        status: () => instance.status(),
        sendEvent: (type: string, payload?: unknown) => instance.sendEvent({ type, payload }),
      };
    },
    async workflowStatus(instanceId, options) {
      const instance = await workflowBinding(options).get(instanceId);
      const status = await instance.status();
      if (status.status === "errored") {
        throw new NonRetryableError(status.error?.message ?? "Sub-workflow failed");
      }
      if (status.status === "terminated") {
        throw new NonRetryableError("Sub-workflow was terminated");
      }
      return status;
    },
    async callScript(options) {
      const name = cfScriptBindings(options).find((candidate) => bindings[candidate]);
      if (!name) {
        throw new Error(\`Function "\${options.script}" is not bound here: add a Call Function node for it\`);
      }
      const binding = bindings[name];
      const method = options.method ?? "POST";
      // A path is the function's to route on; a service binding needs a whole URL to send it.
      // A path, with or without its leading slash, goes to the called Worker on a placeholder host.
      const url = /^[a-z][a-z0-9+.-]*:\\/\\//i.test(options.url ?? "") ? options.url! : "https://invoke/" + (options.url ?? "").replace(/^\\/+/, "");
      const response = await binding.fetch(url, {
        method,
        headers: { ...options.headers, [AWAITSTEP_CALL_DEPTH_HEADER]: String(depth) },
        ...(options.body !== undefined && {
          body: typeof options.body === "string" ? options.body : JSON.stringify(options.body),
        }),
      });
      const text = await response.text();
      // An error reply fails the call, as an HTTP request's does: it is not
      // the function's value.
      if (!response.ok) {
        throw httpReplyError(method, url, response, text, \`Function "\${options.script}"\`);
      }
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    },
  };
}`
}

/**
 * The Cloudflare host: the platform adapter plus the durable-step primitives.
 * It lives in the provider entry module, not in the portable workflow module.
 */
export function cloudflareHostHelper(stepMarks = false): string {
  // Where the Worker that runs this code keeps the run's journal, an inline node's marks go to it through
  // the step object it handed over. Nothing of it can fail the run: not a throw, not a call that is refused.
  // A block (a loop or parallel run as code around its own steps) is told the same way, by its own call,
  // when the runner has one.
  const tell = (
    method: 'mark' | 'markBlock',
  ) => `    ${method}(name: string, what: "start" | "end" | "failed", error?: unknown): void {
      try {
        let said: { name: string; message: string } | undefined;
        if (error !== undefined) {
          said = { name: "Error", message: "" };
          try {
            const thrown = error as { name?: unknown; message?: unknown } | null;
            if (typeof thrown?.name === "string") said.name = thrown.name;
            said.message = typeof thrown?.message === "string" ? thrown.message : String(error);
          } catch {
            // A thrown value that cannot be read still marks the node as failed.
          }
        }
        const told = (step as unknown as { ${method}?(name: string, what: string, error?: { name: string; message: string }): unknown }).${method}?.(name, what, said);
        Promise.resolve(told).catch(() => {});
      } catch {
        // The journal is not this code's to keep.
      }
    },
`
  const mark = stepMarks ? tell('mark') + tell('markBlock') : ''
  return `function createAwaitstepHost(step: WorkflowStep, env: Env, instanceId?: string): WorkflowHost {
  return {
    ...createAwaitstepPlatform(env, instanceId),
${mark}    do<T>(name: string, config: StepConfig | undefined, fn: (ctx: StepAttempt) => T | Promise<T>): Promise<T> {
      const attempt = (ctx: { attempt: number }) => Promise.resolve(fn({ attempt: ctx.attempt }));
      return config ? step.do(name, config, attempt) : step.do(name, attempt);
    },
    sleep(name: string, duration: string | number): Promise<void> {
      return step.sleep(name, duration);
    },
    sleepUntil(name: string, at: Date | number): Promise<void> {
      return step.sleepUntil(name, at);
    },
    waitForEvent<T>(name: string, options: WaitForEventOptions): Promise<T> {
      return step.waitForEvent<T>(name, options);
    },
  };
}`
}

/** Bundle path of the generated provider platform adapter. */
export const PLATFORM_MODULE_PATH = 'awaitstep/platform.ts'

/**
 * The platform module the provider entry imports. It is provider-generated and
 * only present in a deploy bundle; the portable workflow never names it.
 */
export function platformModuleFile(retention: string, envModule = '#awaitstep/env'): GeneratedFile {
  return {
    path: PLATFORM_MODULE_PATH,
    source: `// Generated from @awaitstep/provider-cloudflare — do not edit.
import { NonRetryableError } from "cloudflare:workflows";
import { httpReplyError, type PlatformHost } from "${CORE_RUNTIME_IMPORT}";
import type { Env } from "${envModule}";

${cloudflarePlatformHelper(retention)}
`,
    role: 'module',
  }
}

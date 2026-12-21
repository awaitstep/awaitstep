import {
  isBuiltinNodeType,
  isDurableHttpRequest,
  type RuntimeHints,
  type StepConfig,
  type WorkflowNode,
} from '@awaitstep/ir'
import { DEFAULT_STEP_CONFIG, resolveStepConfig } from './step.js'
import { isInlineTemplateNode, templateStepConfig } from './custom.js'

type SettingsNode = Pick<WorkflowNode, 'type' | 'data' | 'config'>

/** Builtin kinds whose generated code takes no retry policy or step timeout. */
const WITHOUT_STEP_CONFIG = new Set([
  'sleep',
  'sleep_until',
  'branch',
  'parallel',
  'try_catch',
  'loop',
  'break',
  'sub_workflow',
])

export interface AppliedStepSettings {
  /** The generated code can carry a retry policy for this node. */
  retries: boolean
  /** The generated code can carry a timeout for this node. */
  timeout: boolean
  /** What the generated code actually carries; undefined means the runtime defaults. */
  config: StepConfig | undefined
}

/**
 * The retry policy and timeout the Cloudflare generators really emit for a
 * node, so what a person is told about a step matches the deployed code.
 *
 * It mirrors the generators: `step` and `http_request` also read the loose
 * fields on `data` (see `resolveStepConfig`); `sub_script` and every registry
 * node read only `node.config`; `wait_for_event` reads `data.timeout`; and
 * the rest take nothing (a `sub_workflow` ignores its timeout, an inline
 * step or template node is not a step at all). A template node's own
 * defaults are its node.json `runtime` hints, passed in as `runtime`.
 */
export function appliedStepSettings(
  node: SettingsNode,
  runtime?: RuntimeHints,
  /** The artifact's kind: an HTTP request's default differs between the two. */
  kind: 'workflow' | 'script' = 'workflow',
): AppliedStepSettings {
  const none = { retries: false, timeout: false, config: undefined }
  if (node.type === 'step') {
    if (node.data.inline === true) return none
    return {
      retries: true,
      timeout: true,
      config: resolveStepConfig(node as WorkflowNode) ?? DEFAULT_STEP_CONFIG,
    }
  }
  if (node.type === 'wait_for_event') {
    const timeout = node.data.timeout
    return {
      retries: false,
      timeout: true,
      config: timeout ? { timeout: timeout as string | number } : undefined,
    }
  }
  if (WITHOUT_STEP_CONFIG.has(node.type)) return none
  // A durable HTTP node reads its loose fields, like a step; its generator
  // resolves them. Not durable, it runs with no step at all, so it takes neither.
  if (node.type === 'http_request') {
    if (!isDurableHttpRequest(node, kind)) return none
    return {
      retries: true,
      timeout: true,
      config: resolveStepConfig(node as WorkflowNode) ?? DEFAULT_STEP_CONFIG,
    }
  }
  // sub_script and registry nodes read only node.config — their loose data
  // fields are their own params, not a step config.
  if (node.type === 'sub_script') {
    return {
      retries: true,
      timeout: true,
      config: resolveStepConfig(node as WorkflowNode) ?? DEFAULT_STEP_CONFIG,
    }
  }
  // A template node: Inline is no step; durable, its placement's config,
  // else its node.json runtime hints (passed in when known).
  if (!isBuiltinNodeType(node.type)) {
    if (isInlineTemplateNode(node)) return none
    return { retries: true, timeout: true, config: templateStepConfig(node, runtime) }
  }
  return none
}

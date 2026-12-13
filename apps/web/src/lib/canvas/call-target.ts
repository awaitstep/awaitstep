import type { CallTargetSide, ItemCallOption, WorkflowNode } from '@awaitstep/ir'
import {
  CALL_ID_FIELDS,
  callTargetProblems,
  callTargetSide,
  cloudflareCallParams,
  configFields,
  isCallNodeType,
  type ConfigSchemaSource,
} from '@awaitstep/ir'

/** The Cloudflare names a call node types: a Worker, and for a workflow its name and class. */
export type CloudflareNameKey = 'scriptName' | 'workflowName' | 'className'

/** A call node's Cloudflare fields, in the order they are drawn, with what each one says. */
export interface CloudflareNameField {
  key: CloudflareNameKey
  label: string
  hint: string
  placeholder: string
}

const WORKER_FIELD: CloudflareNameField = {
  key: 'scriptName',
  label: 'Worker name',
  hint: 'Workers & Pages, the Worker’s name.',
  placeholder: 'billing-worker',
}

/** The Cloudflare fields a call node of `nodeType` draws: a function needs the Worker alone. */
export function cloudflareNameFields(nodeType: string): CloudflareNameField[] {
  if (nodeType !== 'sub_workflow') return [WORKER_FIELD]
  return [
    WORKER_FIELD,
    {
      key: 'workflowName',
      label: 'Workflow name',
      hint: 'Workflows, the workflow’s name.',
      placeholder: 'charge-card',
    },
    {
      key: 'className',
      label: 'Class name',
      hint: 'Enter the class the Worker exports.',
      placeholder: 'ChargeCard',
    },
  ]
}

/** What a call node picks on AwaitStep: workflows for Call Workflow, functions for Call Function. */
export function callTargetKind(nodeType: string): 'workflow' | 'script' {
  return nodeType === 'sub_workflow' ? 'workflow' : 'script'
}

/** The field holding a call node's picked id. */
export function pickField(nodeType: string): 'workflowId' | 'scriptId' {
  return CALL_ID_FIELDS[nodeType] ?? 'scriptId'
}

/** The picked id of a call node's data, '' when none. */
export function pickedId(nodeType: string, data: Record<string, unknown>): string {
  const value = data[pickField(nodeType)]
  return typeof value === 'string' ? value.trim() : ''
}

export { callTargetSide }
export type { CallTargetSide }

/** "This workspace" or "Shared · Ops": where a picker entry comes from. */
export function optionFrom(option: Pick<ItemCallOption, 'sharedFrom'>): string {
  return option.sharedFrom === null ? 'This workspace' : `Shared · ${option.sharedFrom}`
}

/** "v4 live on Acme production, v2 live on Staging", or that it isn't deployed yet. */
export function liveSummary(option: Pick<ItemCallOption, 'liveOn'>): string {
  if (option.liveOn.length === 0) return 'Not deployed yet'
  return option.liveOn
    .map(({ account, version }) =>
      version === null ? `Live on ${account}` : `v${version} live on ${account}`,
    )
    .join(', ')
}

/** A picker entry's second line: where it comes from, and the accounts it is live on. */
export function optionDetail(option: Pick<ItemCallOption, 'sharedFrom' | 'liveOn'>): string {
  const accounts = option.liveOn.map((live) => live.account)
  return accounts.length > 0
    ? `${optionFrom(option)} · ${accounts.join(', ')}`
    : `${optionFrom(option)} · Not deployed`
}

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** The value at a dotted key of a node's params (`cf.binding`), '' when unset. */
export function paramAt(params: unknown, dottedKey: string): string {
  let at: unknown = params
  for (const part of dottedKey.split('.')) at = recordOf(at)[part]
  return typeof at === 'string' ? at : ''
}

/**
 * `params` with the value at a dotted key set, every other key kept. An empty
 * value removes the key, and a group it leaves empty goes with it.
 */
export function withParam(
  params: unknown,
  dottedKey: string,
  value: string,
): Record<string, unknown> {
  const [head, ...rest] = dottedKey.split('.')
  const next = { ...recordOf(params) }
  if (rest.length === 0) {
    if (value === '') delete next[head!]
    else next[head!] = value
    return next
  }
  const inner = withParam(next[head!], rest.join('.'), value)
  if (Object.keys(inner).length === 0) delete next[head!]
  else next[head!] = inner
  return next
}

/** What a call node's subtitle on the canvas names: the typed Cloudflare name, or that it is picked on AwaitStep. */
export function callSubtitle(node: Pick<WorkflowNode, 'type' | 'data'>): string {
  if (callTargetSide(node.data) === 'cloudflare') {
    const cf = cloudflareCallParams(node.data)
    return (node.type === 'sub_workflow' ? cf.workflowName : cf.scriptName) ?? ''
  }
  return pickedId(node.type, node.data) ? 'On AwaitStep' : ''
}

/** The fields a call node's problems are keyed by: the pick, and the Cloudflare names. */
const CALL_TARGET_FIELDS: ReadonlySet<string> = new Set([
  'workflowId',
  'scriptId',
  'cf.scriptName',
  'cf.workflowName',
  'cf.className',
])

/** Whether a problem's field is one the call target control draws. */
export function isCallTargetField(field: string): boolean {
  return CALL_TARGET_FIELDS.has(field)
}

/** The id of the field drawing a call node's target (the "Deployed on" switch), if its schema has one. */
export function callTargetFieldId(schema: ConfigSchemaSource | undefined): string | undefined {
  return Object.entries(configFields(schema)).find(([, field]) => field.type === 'callTarget')?.[0]
}

/** Whether a call node's tabs other than its target's wait: nothing is picked or typed yet. */
export function callTabsLocked(node: Pick<WorkflowNode, 'type' | 'data'>): boolean {
  return isCallNodeType(node.type) && callTargetProblems(node).length > 0
}

import type { NodeDefinition, NodeTab, WorkflowNode } from '@awaitstep/ir'
import { isBuiltinNodeType, nodeTabs, STEP_SETTINGS_FIELDS } from '@awaitstep/ir'
import { isExportableNodeType } from '@awaitstep/codegen'
import { callTabsLocked, isCallTargetField } from './call-target'

/**
 * How a tab is drawn: the node's own fields, a feature's layout (a step's
 * code, a branch's conditions, a block's paths), or the Retries and Output
 * tabs added after the node's own.
 */
export type SettingsTabRole = 'fields' | 'code' | 'conditions' | 'paths' | 'retries' | 'output'

export interface SettingsTab extends Omit<NodeTab, 'role'> {
  role: SettingsTabRole
}

export interface SettingsTabsOptions {
  kind: 'workflow' | 'script'
  /** In Code a step's code is its file, so its Code tab is left out. */
  codeInFile?: boolean
}

/** The block nodes whose declared tabs hold no fields: the settings draw their paths. */
const PATH_TABS: Readonly<Record<string, Readonly<Record<string, SettingsTabRole>>>> = {
  branch: { conditions: 'conditions', paths: 'paths' },
  wait_for_event: { paths: 'paths' },
  loop: { paths: 'paths' },
  try_catch: { tryCatch: 'paths' },
  parallel: { parallel: 'paths' },
}

/** Kinds whose value later steps read by the node's name. */
const VALUE_KINDS: ReadonlySet<string> = new Set([
  'step',
  'http_request',
  'sub_workflow',
  'sub_script',
])

/**
 * Kinds that run as a step whose retries the settings show: a step, a durable
 * call, a library node, and Call Function in a workflow (in a function it runs
 * inline, where nothing retries it).
 */
function showsRetries(node: WorkflowNode, kind: SettingsTabsOptions['kind']): boolean {
  if (node.type === 'sub_script') return kind === 'workflow'
  return node.type === 'step' || node.type === 'http_request' || !isBuiltinNodeType(node.type)
}

/** Whether the node has a value to name or return. */
function showsOutput(
  node: WorkflowNode,
  definition: NodeDefinition,
  kind: SettingsTabsOptions['kind'],
): boolean {
  if (VALUE_KINDS.has(node.type)) return true
  if (isBuiltinNodeType(node.type)) return false
  if (Object.keys(definition.outputSchema ?? {}).length > 0) return true
  return kind === 'script' && isExportableNodeType(node.type)
}

/**
 * The tabs a node's settings show, in order: the tabs its definition lists
 * with those whose fields all hide dropped (a GET has no Body), then Retries
 * and Output where they apply. One tab means no tab bar.
 */
export function settingsTabs(
  node: WorkflowNode,
  definition: NodeDefinition,
  options: SettingsTabsOptions,
): SettingsTab[] {
  const tabs = nodeTabs(definition, node.data, {
    kind: options.kind === 'script' ? 'function' : 'workflow',
    retries: showsRetries(node, options.kind),
    output: showsOutput(node, definition, options.kind),
  })
  const layouts = Object.hasOwn(PATH_TABS, node.type) ? PATH_TABS[node.type] : undefined
  const shown: SettingsTab[] = []
  for (const tab of tabs) {
    if (tab.role !== 'fields') {
      shown.push({ ...tab, role: tab.role })
      continue
    }
    if (node.type === 'step' && tab.id === 'code') {
      if (!options.codeInFile) shown.push({ ...tab, role: 'code' })
      continue
    }
    const layout = layouts && Object.hasOwn(layouts, tab.id) ? layouts[tab.id]! : 'fields'
    shown.push({ ...tab, role: layout })
  }
  return shown
}

/** The step settings the Retries tab draws, and the fields it places itself. */
const RETRIES_FIELDS: ReadonlySet<string> = new Set([
  ...Object.keys(STEP_SETTINGS_FIELDS),
  'inline',
  'durable',
])

/**
 * The tab a problem's field is in: the tab declaring it, else the tab a
 * feature draws it in. `undefined` for the name, which is in the header.
 */
export function tabOfField(
  field: string,
  tabs: readonly SettingsTab[],
  nodeType: string,
): string | undefined {
  const declared = tabs.find((tab) => tab.role !== 'code' && Object.hasOwn(tab.fields, field))
  if (declared) return declared.id
  // A call's pick and Cloudflare names are drawn by its target's control.
  if (isCallTargetField(field)) {
    return tabs.find((tab) => Object.values(tab.fields).some((f) => f.type === 'callTarget'))?.id
  }
  const byRole = (role: SettingsTabRole) => tabs.find((tab) => tab.role === role)?.id
  if (field === 'code' && nodeType === 'step') return byRole('code')
  if (field === 'branches') return byRole('conditions')
  if (RETRIES_FIELDS.has(field)) return byRole('retries')
  if (field === 'export' || field === 'exportAs') return byRole('output')
  return undefined
}

/** The tabs holding a problem: each gets a red dot. */
export function tabsWithProblems(
  fields: Iterable<string>,
  tabs: readonly SettingsTab[],
  nodeType: string,
): Set<string> {
  const marked = new Set<string>()
  for (const field of fields) {
    const tab = tabOfField(field, tabs, nodeType)
    if (tab) marked.add(tab)
  }
  return marked
}

/**
 * The tabs that wait for a call node's target: every tab but the one choosing
 * it, until something is picked or typed. None for any other node.
 */
export function lockedTabs(
  node: Pick<WorkflowNode, 'type' | 'data'>,
  tabs: readonly SettingsTab[],
): Set<string> {
  if (!callTabsLocked(node)) return new Set()
  const target = tabs.find((tab) => Object.values(tab.fields).some((f) => f.type === 'callTarget'))
  return new Set(tabs.filter((tab) => tab !== target).map((tab) => tab.id))
}

/** The tab to show: the one asked for while it is shown and open, else the first open one. */
export function shownTab(
  requested: string | null,
  tabs: readonly SettingsTab[],
  locked: ReadonlySet<string> = new Set(),
): string | null {
  const open = tabs.filter((tab) => !locked.has(tab.id))
  if (requested && open.some((tab) => tab.id === requested)) return requested
  return open[0]?.id ?? tabs[0]?.id ?? null
}

import { normalizeStepModules } from '@awaitstep/codegen'
import { DEFAULT_TRIGGER, loadArtifact, migrateArtifact } from '@awaitstep/ir'
import type { ArtifactIR, WorkflowNode, WorkflowRuntime } from '@awaitstep/ir'
import { secretDisplayName } from './env-var-parser'
import type { WorkflowSummary, WorkflowVersion, WorkflowFull, VersionSummary } from './api-client'
import { toFlowType } from '../stores/workflow-store'
import { pinnedHandles } from './canvas/node-sides'
import { isTriggerNodeId } from './trigger/trigger-view'

/**
 * The URL's node to select on this hydration, or undefined when that node was
 * already applied by an earlier one. The graph is hydrated again after every
 * save; re-selecting then would undo the person deselecting it.
 */
export function nodeToSelectOnce(param: string | undefined, applied: string | undefined) {
  return param !== applied ? param : undefined
}

/**
 * The URL's node once a hydration has dealt with it: selected, or nothing
 * to select. A hydration from a cached read that predates the node (Code
 * saved it a moment ago) leaves it pending, so the fresh read selects it.
 */
export function nodeParamApplied(input: {
  param: string | undefined
  applied: string | undefined
  wanted: string | undefined
  selected: string | null
}): string | undefined {
  if (input.wanted === undefined || input.selected === input.wanted) return input.param
  return input.applied
}

/**
 * Store edges from a document's edges: only the fields an edge has, with its
 * chosen sides as handle ids. A legacy save is not schema-checked, so
 * anything else on it (or an entry that is not an edge) is left behind.
 */
function storeEdges(irEdges: readonly unknown[]) {
  return irEdges.flatMap((raw) => {
    if (raw === null || typeof raw !== 'object') return []
    const e = raw as Record<string, unknown>
    if (typeof e.id !== 'string' || typeof e.source !== 'string' || typeof e.target !== 'string') {
      return []
    }
    return [
      {
        id: e.id,
        source: e.source,
        target: e.target,
        ...(typeof e.label === 'string' && { label: e.label }),
        ...pinnedHandles(e),
      },
    ]
  })
}

/** What of the store is drawn on the canvas, or counts from the version it was drawn on. */
const DRAWN = new Set([
  'nodes',
  'edges',
  'selectedNodeId',
  'selectedEdgeId',
  'trigger',
  'savedTrigger',
  'deployConfig',
  'runtimeResources',
  'runtimeProvider',
  'graphHash',
  'nameStyle',
  'validationResult',
  'simulationResult',
  'isDirty',
])

/**
 * The part of a fresh read a canvas with unsaved edits takes: all but the
 * graph. It keeps the version it was drawn on, so a save over a newer one is
 * refused and asks for a Reload.
 */
export function besideUnsavedEdits(state: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(state).filter(([key]) => !DRAWN.has(key)))
}

export function buildWorkflowStoreState(
  serverWorkflow: WorkflowSummary,
  versionData: WorkflowVersion | null | undefined,
  currentVersion: number,
  isReadOnly: boolean,
  options: {
    /**
     * The project is on handler modules: whatever trigger code an older
     * version's IR still carries is history, not something to mirror.
     */
    handlerModules?: boolean
    /**
     * A node to open selected (the editor URL's `?node=`). An id the version
     * does not have is ignored, so a link to a deleted step opens the canvas
     * with nothing selected rather than failing.
     */
    selectNodeId?: string
    /**
     * The node selected right now. A rebuilt graph (after a save, a refetch)
     * has fresh flow nodes with no ring on them, so the selection is applied
     * to them again; one the new graph no longer has is dropped.
     */
    keepSelectedNodeId?: string | null
    /**
     * `WorkflowFull.graphHash` of the version being loaded: the base the
     * canvas's next save names, so a save that landed in Code meanwhile is
     * refused rather than overwritten. Null without a version. Taken only
     * when the version's graph is actually loaded: a base must name the
     * graph the canvas shows, never one whose IR could not be read.
     */
    graphHash?: string | null
    /**
     * The graph hash the canvas holds now. With one held and no version read,
     * the only version was undone: its graph goes too. With none, what is
     * drawn was never saved, and stays.
     */
    heldGraphHash?: string | null
  } = {},
) {
  const state: Record<string, unknown> = {
    kind: serverWorkflow.kind ?? 'workflow',
    // A document that names no style writes names as typed; a new workflow starts in lowercase.
    nameStyle: versionData?.ir ? 'typed' : 'lowercase',
    graphHash: null,
    workflowEnvVars: [],
    dependencies: {},
    triggerCode: '',
    // Must reset on every hydrate — a leftover value from the previously
    // opened workflow would leak into this workflow's exported runtime.
    runtimeResources: [],
    runtimeProvider: null,
    // A workflow with no version yet is new: it starts with a Trigger node.
    // One with a version shows its document's, or none once it was removed.
    trigger: versionData?.ir ? null : DEFAULT_TRIGGER,
    savedTrigger: null,
    deployConfig: {},
    validationResult: null,
    simulationResult: null,
    isDirty: false,
    readOnly: isReadOnly,
    metadata: {
      name: serverWorkflow.name,
      // The API answers null for none, but refuses null when it's sent back on save.
      description: serverWorkflow.description ?? undefined,
      // The IR counts from 1; 0 means nothing is saved yet, so its first save is version 1.
      version: Math.max(currentVersion, 1),
      createdAt: serverWorkflow.createdAt,
      updatedAt: serverWorkflow.updatedAt,
    },
  }

  if (serverWorkflow.envVars) {
    try {
      const parsed = JSON.parse(serverWorkflow.envVars)
      if (Array.isArray(parsed)) {
        state.workflowEnvVars = parsed.map(
          (v: { name: string; value: string; isSecret?: boolean }) => ({
            name: secretDisplayName(v.name, v.isSecret ?? false),
            value: v.value,
          }),
        )
      }
    } catch {
      /* ignore malformed */
    }
  }

  if (serverWorkflow.triggerCode) {
    state.triggerCode = serverWorkflow.triggerCode
  }

  if (serverWorkflow.dependencies) {
    try {
      const parsed = JSON.parse(serverWorkflow.dependencies)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        state.dependencies = parsed
      }
    } catch {
      /* ignore malformed */
    }
  }

  if (serverWorkflow.deployConfig) {
    try {
      const parsed = JSON.parse(serverWorkflow.deployConfig)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        state.deployConfig = parsed
      }
    } catch {
      /* ignore malformed */
    }
  }

  if (!versionData && options.heldGraphHash) {
    state.nodes = []
    state.edges = []
    state.selectedNodeId = null
    state.selectedEdgeId = null
  }

  if (versionData?.ir) {
    // Parse once; loadArtifact (lazy v1→v2 migration + schema check) runs on
    // the parsed object. Rows saved before the versions route validated IR can
    // be schema-invalid yet still canvas-editable, so on schema failure fall
    // back to the legacy lenient shape check — the canvas must never present
    // stored work as an empty graph.
    let raw: unknown
    try {
      raw = JSON.parse(versionData.ir)
    } catch {
      /* ignore malformed IR */
    }
    let irNodes: WorkflowNode[] | undefined
    let irEdges: unknown[] | undefined
    let migrated: ArtifactIR | undefined
    if (raw !== null && typeof raw === 'object') {
      const loaded = loadArtifact(raw)
      if (loaded.ok) {
        // A version saved before steps were modules opens as modules, so the
        // editor shows the function and the next save stores it.
        migrated = loaded.value
        state.trigger = loaded.value.trigger ?? null
        state.nameStyle = loaded.value.nameStyle ?? 'typed'
        state.savedTrigger = state.trigger
        irNodes = normalizeStepModules(loaded.value).nodes
        irEdges = loaded.value.edges
      } else {
        // Converted all the same: the next save stores these nodes as a current document's.
        const legacy = convertedOrRaw(raw) as {
          nodes?: WorkflowNode[]
          edges?: { id: string; source: string; target: string; label?: string }[]
        }
        if (Array.isArray(legacy.nodes) && Array.isArray(legacy.edges)) {
          irNodes = legacy.nodes
          irEdges = legacy.edges
          if ((raw as { nameStyle?: unknown }).nameStyle === 'lowercase')
            state.nameStyle = 'lowercase'
        }
      }
    }
    if (irNodes && irEdges) {
      const hydratedNodes: WorkflowNode[] = irNodes
      state.graphHash = options.graphHash ?? null
      state.nodes = hydratedNodes.map((irNode: WorkflowNode, i: number) => ({
        id: irNode.id,
        type: toFlowType(irNode.type),
        position: irNode.position ?? fallbackPosition(i),
        data: { irNode },
      }))
      // An edge's chosen sides travel in the store as its handle ids.
      state.edges = storeEdges(irEdges) as typeof state.edges
      const wanted = [options.selectNodeId, options.keepSelectedNodeId].find(
        (id) =>
          id && (hydratedNodes.some((n) => n.id === id) || (isTriggerNodeId(id) && state.trigger)),
      )
      if (wanted) {
        state.selectedNodeId = wanted
        if (wanted === options.selectNodeId) state.selectedEdgeId = null
        // The flow node's own flag draws the ring; the id alone only opens the panel.
        state.nodes = (state.nodes as { id: string }[]).map((n) =>
          n.id === wanted ? { ...n, selected: true } : n,
        )
      } else if (options.keepSelectedNodeId) {
        state.selectedNodeId = null
      }
    }
    // Runtime block: columns win while dual-write is active (they are updated
    // on every save); runtime fills in for pure-IR imports with empty columns.
    if (
      migrated?.runtime !== undefined ||
      (raw !== null && typeof raw === 'object' && 'runtime' in (raw as object))
    ) {
      const runtime = migrated?.runtime ?? (raw as { runtime?: WorkflowRuntime }).runtime
      if (runtime) {
        if (!state.triggerCode && runtime.triggerCode && !options.handlerModules) {
          state.triggerCode = runtime.triggerCode
        }
        if (
          Object.keys(state.dependencies as Record<string, string>).length === 0 &&
          runtime.dependencies
        ) {
          state.dependencies = runtime.dependencies
        }
        // Declarations must survive the round-trip: without this, a pure-IR
        // import's env names would be absent from the store and the next
        // autosave would rebuild runtime.env from empty state, dropping them.
        // Values are intentionally blank — declarations never carry values.
        if ((state.workflowEnvVars as unknown[]).length === 0 && runtime.env) {
          state.workflowEnvVars = runtime.env.map((declaration) => ({
            name: secretDisplayName(declaration.name, declaration.secret ?? false),
            value: '',
          }))
        }
        if (runtime.resources) state.runtimeResources = runtime.resources
        if (runtime.provider) state.runtimeProvider = runtime.provider
        else if (runtime.resources?.some((resource) => resource.provider)) {
          state.runtimeProvider = runtime.resources.find((resource) => resource.provider)?.provider
        }
      }
    }
  }

  return state
}

function convertedOrRaw(raw: unknown): unknown {
  try {
    return migrateArtifact(raw)
  } catch {
    return raw
  }
}

/**
 * Grid cascade for nodes without a stored position (code-derived workflows).
 * Deterministic so re-hydration is stable until a real auto-layout pass runs.
 * Shared by every irNode→FlowNode mapping site so previews and the editor
 * agree on where position-less nodes land.
 */
export function fallbackPosition(index: number): { x: number; y: number } {
  // Columns clear a node's 220px width with a gap.
  return { x: 80 + (index % 4) * 340, y: 80 + Math.floor(index / 4) * 160 }
}

export function deriveReadOnlyState(
  versionParam: string | undefined,
  currentVersionId: string | null | undefined,
  versions: VersionSummary[] | undefined,
): { isReadOnly: boolean; readOnlyVersion: number | undefined } {
  const isReadOnly = !!(versionParam && currentVersionId && versionParam !== currentVersionId)
  const readOnlyVersion = isReadOnly
    ? versions?.find((v) => v.id === versionParam)?.version
    : undefined
  return { isReadOnly, readOnlyVersion }
}

/**
 * What is deployed, per account: `deployedVersion` is the newest live one, and
 * there are undeployed changes while the latest version is live on no account.
 */
export function deriveDeploymentState(fullData: WorkflowFull | undefined) {
  const serverWorkflow = fullData?.workflow
  const live = fullData?.liveDeployments ?? []
  const versions = fullData?.versions
  const hasActiveDeployment = live.length > 0
  const currentVersion = versions?.[0]?.version ?? 0
  const newest = live[0]
  const deployedVersion =
    newest && newest.version !== null
      ? { id: newest.versionId, version: newest.version }
      : undefined

  return {
    serverWorkflow,
    versions,
    hasActiveDeployment,
    currentVersion,
    deployedVersion,
    hasUndeployedChanges:
      hasActiveDeployment && !live.some((l) => l.versionId === serverWorkflow?.currentVersionId),
  }
}

import {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  useState,
  type ChangeEvent,
} from 'react'
import { actionToast } from '../../lib/action-toast'
import { X, Trash2, Info, Plus } from 'lucide-react'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Separator } from '../ui/separator'
import { CodeEditor } from '../ui/code-editor'
import { Select } from '../ui/select'
import { DynamicFields } from './dynamic-fields'
import { ExportFields } from './export-fields'
import { HttpRequestFields } from './http-request-fields'
import { StepEnlargedEditor, StepFields } from './step-fields'
import { buildIRFromState } from '../../lib/build-ir'
import { stepScope } from '../../lib/step-scope'
import {
  computeVarNames,
  nestedStepProblem,
  stepModuleProblem,
  stepReturnsValue,
} from '@awaitstep/codegen'
import { ExpressionEditor } from './expression-editor'
import { getNodeVisuals } from '../../lib/node-icon-map'
import { cn } from '../../lib/utils'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useShallow } from 'zustand/react/shallow'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { isCustomNodeType } from '../../lib/node-categories'
import { TemplateExecution } from './template-execution'
import {
  CustomNodeSourceLine,
  CustomNodeUnavailable,
  CustomNodesLoadFailed,
} from './custom-node-source'
import { customAlphabet } from 'nanoid'

const nanoid = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789_', 12)
import type { BranchCondition, ConfigField, WorkflowNode } from '@awaitstep/ir'
import { useNodeExpressionErrors } from '../../hooks/use-node-expression-errors'
import { asFlowNodes, useIrNodes } from '../../hooks/use-ir-nodes'
import {
  isBuiltinNodeType,
  isSleepUntilTimestamp,
  MAX_LOOP_COUNT,
  MAX_LOOP_ITERATIONS,
  maxLoopIterations,
  SLEEP_UNTIL_TIMESTAMP_RULE,
} from '@awaitstep/ir'
import { retargetEdge } from '../../lib/canvas/node-sides'
import { isTriggerNodeId } from '../../lib/trigger/trigger-view'
import { CanvasTriggerPanel } from '../trigger/canvas-trigger-panel'

export function validateNode(node: WorkflowNode, expectedFunctionName?: string): string[] {
  const errors: string[] = []
  if (!node.name.trim()) errors.push('Step name is required')

  switch (node.type) {
    case 'step': {
      const code = String(node.data.code ?? '')
      if (!code.trim()) errors.push('Step code cannot be empty')
      const nested = nestedStepProblem(node)
      if (nested) errors.push(nested)
      const moduleProblem =
        expectedFunctionName !== undefined ? stepModuleProblem(node, expectedFunctionName) : null
      if (moduleProblem) errors.push(moduleProblem)
      break
    }
    case 'sleep': {
      const raw = String(node.data.duration ?? '').trim()
      if (!raw) errors.push('Duration is required')
      break
    }
    case 'sleep_until': {
      const ts = String(node.data.timestamp ?? '')
      if (!ts.trim()) errors.push('Timestamp is required')
      else if (!isSleepUntilTimestamp(ts)) errors.push(`Timestamp ${SLEEP_UNTIL_TIMESTAMP_RULE}`)
      break
    }
    case 'http_request':
      if (!String(node.data.url ?? '').trim()) errors.push('URL is required')
      break
    case 'wait_for_event': {
      const et = String(node.data.eventType ?? '').trim()
      if (!et) errors.push('Event type is required')
      else if (!/^[a-zA-Z0-9_-]+$/.test(et)) errors.push('Event type contains invalid characters')
      break
    }
    case 'branch': {
      const branches = (node.data.branches ?? []) as BranchCondition[]
      if (branches.length < 1) errors.push('At least 1 branch is required')
      break
    }
    case 'loop': {
      const loopType = String(node.data.loopType ?? '')
      if (!['forEach', 'while', 'times'].includes(loopType)) errors.push('Loop type is required')
      if (loopType === 'forEach' && !String(node.data.collection ?? '').trim())
        errors.push('Collection expression is required for forEach loops')
      if (loopType === 'times') {
        const count = Number(node.data.count ?? 0)
        if (count < 1) errors.push('Count must be at least 1')
        else if (count > MAX_LOOP_COUNT) errors.push(`Count must be at most ${MAX_LOOP_COUNT}`)
      }
      break
    }
    case 'sub_workflow':
      if (!String(node.data.workflowId ?? '').trim()) errors.push('Workflow is required')
      break
    case 'sub_script':
      if (!String(node.data.scriptId ?? node.data.workerName ?? '').trim()) {
        errors.push('Script is required')
      }
      if (!String(node.data.url ?? '').trim()) errors.push('URL is required')
      break
  }
  return errors
}

/** The node the panel shows: its arm and branch pickers connect from it. */
const PanelNodeContext = createContext<string | null>(null)

/** One connection out of the panel's node, as its pickers change it. */
export interface PanelEdge {
  id: string
  target: string
  label?: string
}

/**
 * How the panel's changes land. On the canvas they go to the workflow
 * store; Code passes a writer that records each one as a pending edit.
 */
export interface NodeWriter {
  setField: (nodeId: string, fieldId: string, value: unknown) => void
  rename: (nodeId: string, name: string) => void
  /** The connections out of the node, changed as a list (order kept, new ones last). */
  setOutgoing: (nodeId: string, update: (edges: PanelEdge[]) => PanelEdge[]) => void
}

const storeWriter: NodeWriter = {
  setField: (nodeId, fieldId, value) =>
    useWorkflowStore.getState().updateNodeField(nodeId, fieldId, value),
  rename: (nodeId, name) => useWorkflowStore.getState().renameNode(nodeId, name),
  setOutgoing: (nodeId, update) => {
    const store = useWorkflowStore.getState()
    const outgoing = store.edges.filter((edge) => edge.source === nodeId)
    const next = update(
      outgoing.map((edge) => ({
        id: edge.id,
        target: edge.target,
        ...(typeof edge.label === 'string' && { label: edge.label }),
      })),
    )
    const byId = new Map(next.map((edge) => [edge.id, edge]))
    const kept = store.edges.flatMap((edge) => {
      if (edge.source !== nodeId) return [edge]
      const updated = byId.get(edge.id)
      if (!updated) return []
      byId.delete(edge.id)
      return [{ ...retargetEdge(edge, updated.target), label: updated.label }]
    })
    const added = [...byId.values()].map((edge) => ({
      id: edge.id,
      source: nodeId,
      target: edge.target,
      ...(edge.label !== undefined && { label: edge.label }),
    }))
    useWorkflowStore.setState({ edges: [...kept, ...added], isDirty: true })
  },
}

const NodeWriterContext = createContext<NodeWriter>(storeWriter)

function useNodeWriter(): NodeWriter {
  return useContext(NodeWriterContext)
}

/** One connection out of the node set by its label: retargeted, added, or (no target) removed. */
function withTarget(edges: PanelEdge[], label: string, targetId: string): PanelEdge[] {
  const existing = edges.find((edge) => edge.label === label)
  if (targetId === '') return existing ? edges.filter((edge) => edge !== existing) : edges
  if (existing) {
    return edges.map((edge) => (edge === existing ? { ...edge, target: targetId } : edge))
  }
  return [...edges, { id: nanoid(), target: targetId, label }]
}

function usePanelNodeId(): string | null {
  return useContext(PanelNodeContext)
}

export function NodeConfigPanel() {
  const selectedNodeId = useWorkflowStore((s) => s.selectedNodeId)
  // Keyed by the node, so the enlarged editor and the folded section start
  // afresh when another node is picked.
  if (!selectedNodeId) return null
  if (isTriggerNodeId(selectedNodeId)) return <CanvasTriggerPanel />
  return <NodeConfigBody key={selectedNodeId} nodeId={selectedNodeId} />
}

/**
 * The same panel as Code opens it from a node's details (in a sheet): its
 * header (with Close from `onClose`, no Delete — Code's Remove reconnects
 * the steps), every field, arm and branch, a step's code left to its file.
 * Its changes go through `writer`, which records them as pending edits.
 */
export function NodeSettingsPanel({
  nodeId,
  readOnly,
  writer,
  onClose,
}: {
  nodeId: string
  readOnly: boolean
  writer: NodeWriter
  onClose: () => void
}) {
  return (
    <NodeWriterContext.Provider value={writer}>
      <NodeConfigBody key={nodeId} nodeId={nodeId} embedded readOnly={readOnly} onClose={onClose} />
    </NodeWriterContext.Provider>
  )
}

function NodeConfigBody({
  nodeId: selectedNodeId,
  embedded = false,
  readOnly: readOnlyOverride,
  onClose,
}: {
  nodeId: string
  embedded?: boolean
  readOnly?: boolean
  /** Embedded: closes the panel where it is shown (Code's settings sheet). */
  onClose?: () => void
}) {
  // What the nodes are and hold, not where they sit: a drag does not re-render the panel.
  const irNodes = useIrNodes()
  const {
    edges,
    kind,
    readOnly: storeReadOnly,
  } = useWorkflowStore(
    useShallow((s) => ({
      edges: s.edges,
      kind: s.kind,
      readOnly: s.readOnly,
    })),
  )
  const readOnly = readOnlyOverride ?? storeReadOnly
  // Actions only: never re-rendered by a graph change.
  const { removeNode, selectNode } = useWorkflowStore(
    useShallow((s) => ({ removeNode: s.removeNode, selectNode: s.selectNode })),
  )
  const writer = useNodeWriter()
  const { registry, customNodes, customNodesStatus } = useNodeRegistry()
  // 'collapsed' is 'fields' after a visit to the enlarged editor, so focus returns to Enlarge.
  const [editorView, setEditorView] = useState<'fields' | 'enlarged' | 'collapsed'>('fields')
  const nameId = useId()

  const irNode = irNodes.find((n) => n.id === selectedNodeId) ?? null
  // What this node's body can read and the names its value travels under —
  // from the same graph codegen will read.
  // The graph as the scope reads it: ids, kinds, names, the flags and
  // whether a body returns — not positions, which change on every drag frame.
  const graphSignature = useMemo(
    () =>
      JSON.stringify({
        nodes: irNodes.map((irNode) => [
          irNode.id,
          irNode.type,
          irNode.name,
          irNode.data.inline === true,
          irNode.data.export ?? null,
          irNode.data.exportAs ?? null,
          stepReturnsValue(String(irNode.data.code ?? '')),
          irNode.data.loopType ?? null,
          irNode.data.itemVar ?? null,
        ]),
        edges: edges.map((edge) => [edge.source, edge.target, edge.label ?? null]),
      }),
    [irNodes, edges],
  )
  // What this node's body can read and the names its value travels under —
  // from the same graph codegen will read. Keyed on the signature above:
  // `irNodes` and `edges` inside are the ones it was built from.
  const scope = useMemo(() => {
    if (!selectedNodeId) return null
    const { metadata, workflowEnvVars, runtimeResources, runtimeProvider } =
      useWorkflowStore.getState()
    return stepScope(
      buildIRFromState({
        metadata,
        workflowEnvVars,
        runtimeResources,
        runtimeProvider,
        // A step's scope is the graph's; the Trigger node adds nothing to it.
        trigger: null,
        nodes: asFlowNodes(irNodes),
        edges,
        kind,
      }),
      selectedNodeId,
      kind,
    )
  }, [graphSignature, kind, selectedNodeId])

  const tryClose = useCallback(() => {
    if (!selectedNodeId) return
    // The editors write a pending edit on blur, so what was just typed is
    // checked — not the node as it was when this panel last rendered.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const irNodes = useWorkflowStore.getState().nodes.map((n) => n.data.irNode)
    const current = irNodes.find((n) => n.id === selectedNodeId)
    if (!current) return
    const errors = validateNode(current, computeVarNames(irNodes).get(selectedNodeId))
    if (errors.length > 0) {
      // The form marks no field, so the reason rides as the description (D-AT-4).
      actionToast.error('Fix this step before leaving it', { description: errors[0] })
      return
    }
    selectNode(null)
  }, [selectedNodeId, selectNode])

  if (!irNode || !scope) return null

  const definition = registry.get(irNode.type)
  const visuals = getNodeVisuals(irNode.type, definition?.icon)
  const customSource = customNodes.get(irNode.type)
  // A Library node missing from the registry: unavailable once the list is
  // known (unpublished, or another workspace's), else still loading or failed.
  const missingCustom = !definition && isCustomNodeType(irNode.type)
  const unavailableCustom = missingCustom && customNodesStatus === 'ready'
  const customUnknown = missingCustom && customNodesStatus !== 'ready'

  // Merged at write time by the store: a debounced edit landing after a
  // reload must not put this render's snapshot of the node back.
  const updateData = (fieldId: string, value: unknown) => {
    writer.setField(irNode.id, fieldId, value)
  }

  function handleEnlarge() {
    setEditorView('enlarged')
  }

  function handleCollapse() {
    setEditorView('collapsed')
  }

  const handleDelete = () => {
    removeNode(irNode.id)
  }

  const handleNameChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    writer.rename(irNode.id, event.target.value.slice(0, 256))
  }

  if (!embedded && editorView === 'enlarged' && irNode.type === 'step') {
    return (
      <StepEnlargedEditor
        node={irNode}
        kind={kind}
        visuals={visuals}
        readOnly={readOnly}
        onChange={updateData}
        onCollapse={handleCollapse}
        onClose={tryClose}
      />
    )
  }

  const form = (
    <PanelNodeContext.Provider value={irNode.id}>
      {/* A disabled fieldset disables every control in it, so a read-only version is read-only here too. */}
      <fieldset disabled={readOnly} className="min-w-0 space-y-4">
        {customSource && <CustomNodeSourceLine source={customSource} />}
        {unavailableCustom && <CustomNodeUnavailable />}
        {customUnknown && customNodesStatus === 'error' && <CustomNodesLoadFailed />}
        <Field label="Name" htmlFor={nameId}>
          <Input
            id={nameId}
            value={irNode.name}
            onChange={handleNameChange}
            debounceMs={300}
            placeholder="My node"
            maxLength={256}
          />
        </Field>

        <Separator className="!bg-muted/60" />

        {irNode.type === 'branch' ? (
          <BranchFields node={irNode} onUpdateField={updateData} />
        ) : irNode.type === 'parallel' ? (
          <ForkFields hint="Connect several nodes to this output to run them at the same time. Branches aren’t durable on their own. Use separate Workflow instances for durable parallelism." />
        ) : irNode.type === 'race' ? (
          <ForkFields hint="Connect several nodes to this output to run them at the same time. The first to finish wins, and the other branches are abandoned." />
        ) : irNode.type === 'wait_for_event' ? (
          <>
            {definition && (
              <DynamicFields
                configSchema={definition.configSchema}
                data={irNode.data}
                onChange={updateData}
                nodeId={irNode.id}
                readOnly={readOnly}
              />
            )}
            <WaitForEventFields node={irNode} onUpdateField={updateData} />
          </>
        ) : irNode.type === 'try_catch' ? (
          <TryCatchFields />
        ) : irNode.type === 'loop' ? (
          <LoopFields node={irNode} onUpdateField={updateData} />
        ) : irNode.type === 'break' ? (
          <>
            <Field label="Condition" hint="Leave blank to always break.">
              <Input
                value={String(irNode.data.condition ?? '')}
                onChange={(e) => updateData('condition', e.target.value)}
                debounceMs={300}
                placeholder='poll_result.status === "complete"'
                className="font-mono text-xs"
              />
            </Field>
            <Hint>
              Inside a loop: exits the loop (break). Outside a loop: stops workflow execution
              (return). Leave the condition empty for unconditional exit.
            </Hint>
          </>
        ) : irNode.type === 'step' && definition ? (
          <StepFields
            node={irNode}
            kind={kind}
            scope={scope}
            schema={definition.configSchema}
            readOnly={readOnly}
            onChange={updateData}
            onEnlarge={handleEnlarge}
            focusEnlarge={editorView === 'collapsed'}
            codeInFile={embedded}
          />
        ) : definition ? (
          <>
            {irNode.type === 'http_request' ? (
              <HttpRequestFields
                node={irNode}
                schema={definition.configSchema}
                onChange={updateData}
                readOnly={readOnly}
              />
            ) : (
              <DynamicFields
                configSchema={definition.configSchema}
                data={irNode.data}
                onChange={updateData}
                nodeId={irNode.id}
                readOnly={readOnly}
              />
            )}
            {irNode.type === 'sleep' && (
              <Hint>The run pauses durably and resumes after the delay. No code, no retries.</Hint>
            )}
            {!isBuiltinNodeType(irNode.type) && (
              <TemplateExecution node={irNode} runtime={definition.runtime} onChange={updateData} />
            )}
            <ExportFields node={irNode} kind={kind} scope={scope} onChange={updateData} />
          </>
        ) : missingCustom ? null : (
          <div className="flex items-start gap-1.5 rounded-lg bg-destructive/10 px-2.5 py-2 text-xs leading-relaxed text-destructive">
            <Info className="mt-0.5 h-3 w-3 shrink-0" />
            <span>
              Unknown node type: <strong>{irNode.type}</strong>. This node isn’t in the registry. It
              may have been removed or never installed.
            </span>
          </div>
        )}
        <ExpressionProblemsList
          node={irNode}
          schema={definition?.configSchema}
          shownUnderFields={fieldsWithOwnMessages(irNode.type, definition?.configSchema)}
        />
      </fieldset>
    </PanelNodeContext.Provider>
  )

  return (
    <div className={cn('flex h-full flex-col', embedded ? 'w-full' : 'w-[480px]')}>
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div
            className={cn(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
              visuals.accent,
            )}
          >
            {visuals.paletteIcon}
          </div>
          <div>
            <span className="text-sm font-semibold text-foreground">Edit node</span>
            {!missingCustom && (
              <span className="ml-2 rounded bg-muted/60 px-1.5 py-0.5 font-mono text-xs text-muted-foreground/60">
                {definition?.name ?? irNode.type}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1">
          {/* In Code, Remove is in the node's details, where it reconnects the steps. */}
          {!embedded && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-destructive hover:text-destructive"
              aria-label="Delete node"
              disabled={readOnly}
              onClick={handleDelete}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            aria-label="Close panel"
            onClick={embedded ? onClose : tryClose}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 scrollbar-none">{form}</div>

      <div className="border-t border-border px-4 py-2.5">
        <span className="font-mono text-xs text-muted-foreground/40">ID {irNode.id}</span>
      </div>
    </div>
  )
}

/**
 * The fields whose `{{ … }}` problems show under the field itself: those
 * rendered through `DynamicFields`. Every other field's (a branch condition,
 * a loop's collection, an HTTP URL, a step's code) is listed once below.
 */
function fieldsWithOwnMessages(
  type: string,
  schema: Record<string, ConfigField> | undefined,
): ReadonlySet<string> {
  if (!schema || ['branch', 'loop', 'break', 'http_request', 'try_catch'].includes(type)) {
    return new Set()
  }
  const fields = new Set(Object.keys(schema))
  if (type === 'step') fields.delete('code')
  return fields
}

function ExpressionProblemsList({
  node,
  schema,
  shownUnderFields,
}: {
  node: WorkflowNode
  schema: Record<string, ConfigField> | undefined
  shownUnderFields: ReadonlySet<string>
}) {
  const errors = useNodeExpressionErrors(node.id, node.data, schema)
  const listed = Object.entries(errors).filter(([field]) => !shownUnderFields.has(field))
  if (listed.length === 0) return null
  return (
    <div role="alert" className="space-y-1 rounded-lg bg-destructive/10 px-2.5 py-2 text-xs">
      {listed.map(([field, message]) => (
        <p key={field} className="text-destructive">
          <span className="font-medium">{schema?.[field]?.label ?? field}:</span> {message}
        </p>
      ))}
    </div>
  )
}

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string
  hint?: string
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Label htmlFor={htmlFor} className="text-xs text-muted-foreground">
          {label}
        </Label>
        {hint && <span className="text-xs text-muted-foreground/40">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-1.5 rounded-lg bg-muted/40 px-2.5 py-2 text-xs leading-relaxed text-muted-foreground/60">
      <Info className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground/40" />
      <span>{children}</span>
    </div>
  )
}

// ── Shared hook for edge-management sub-components ──
// Subscribes to edges + a stable node-names map instead of the full nodes array,
// so position drags don't trigger re-renders in config panel sub-components.

function useEdgeManagement() {
  const selectedNodeId = usePanelNodeId()
  const { edges, nodes } = useWorkflowStore(useShallow((s) => ({ edges: s.edges, nodes: s.nodes })))

  const outgoingEdges = useMemo(
    () => edges.filter((e) => e.source === selectedNodeId),
    [edges, selectedNodeId],
  )

  const targetOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = []
    for (const n of nodes) {
      if (n.id !== selectedNodeId) opts.push({ value: n.id, label: n.data.irNode.name })
    }
    return opts
  }, [nodes, selectedNodeId])

  const getTargetForLabel = useCallback(
    (label: string) => outgoingEdges.find((e) => e.label === label)?.target ?? '',
    [outgoingEdges],
  )

  const writer = useNodeWriter()
  const setTargetForLabel = useCallback(
    (label: string, targetId: string) => {
      if (!selectedNodeId) return
      writer.setOutgoing(selectedNodeId, (out) => withTarget(out, label, targetId))
    },
    [selectedNodeId, writer],
  )

  return { selectedNodeId, outgoingEdges, targetOptions, getTargetForLabel, setTargetForLabel }
}

// ── Branch (if/else if/else) — kept as custom component for edge management ──

function BranchFields({
  node,
  onUpdateField,
}: {
  node: WorkflowNode
  onUpdateField: (fieldId: string, value: unknown) => void
}) {
  const selectedNodeId = usePanelNodeId()
  const { nodes: allNodes, edges } = useWorkflowStore(
    useShallow((s) => ({ nodes: s.nodes, edges: s.edges })),
  )

  const branches = (node.data.branches ?? []) as BranchCondition[]
  const outgoingEdges = edges.filter((e) => e.source === selectedNodeId)

  const targetOptions = allNodes
    .filter((n) => n.id !== selectedNodeId)
    .map((n) => ({ value: n.id, label: n.data.irNode.name }))

  const getTargetForLabel = (label: string) => {
    const edge = outgoingEdges.find((e) => e.label === label)
    return edge?.target ?? ''
  }

  const writer = useNodeWriter()

  const setTargetForBranch = (label: string, targetId: string) => {
    if (!selectedNodeId) return
    writer.setOutgoing(selectedNodeId, (out) => withTarget(out, label, targetId))
  }

  const updateBranch = (index: number, field: 'label' | 'condition', value: string) => {
    if (field === 'label' && selectedNodeId) {
      const oldLabel = branches[index]!.label
      writer.setOutgoing(selectedNodeId, (out) =>
        out.map((edge) => (edge.label === oldLabel ? { ...edge, label: value } : edge)),
      )
    }
    const updated = branches.map((b, i) => (i === index ? { ...b, [field]: value } : b))
    onUpdateField('branches', updated)
  }

  const addBranch = () => {
    const existingLabels = new Set(branches.map((b) => b.label))
    let label = 'branch'
    let i = 1
    while (existingLabels.has(label)) {
      label = `branch-${i++}`
    }
    const updated = [...branches]
    const lastBranch = updated[updated.length - 1]
    if (lastBranch && lastBranch.condition === '') {
      updated.splice(updated.length - 1, 0, { label, condition: 'true' })
    } else {
      updated.push({ label, condition: 'true' })
    }
    onUpdateField('branches', updated)
  }

  const removeBranch = (index: number) => {
    if (branches.length <= 1) return
    const label = branches[index]!.label
    if (selectedNodeId) {
      writer.setOutgoing(selectedNodeId, (out) => out.filter((edge) => edge.label !== label))
    }
    onUpdateField(
      'branches',
      branches.filter((_, i) => i !== index),
    )
  }

  return (
    <>
      <div className="space-y-2">
        {branches.map((branch, index) => (
          <BranchCard
            key={index}
            branch={branch}
            index={index}
            isLast={index === branches.length - 1}
            branchCount={branches.length}
            currentTarget={getTargetForLabel(branch.label)}
            targetOptions={targetOptions}
            onUpdateLabel={(v) => updateBranch(index, 'label', v)}
            onUpdateCondition={(v) => updateBranch(index, 'condition', v)}
            onSetTarget={(v) => setTargetForBranch(branch.label, v === '__none__' ? '' : v)}
            onRemove={() => removeBranch(index)}
          />
        ))}
      </div>

      <Button variant="outline" size="sm" className="w-full gap-1.5" onClick={addBranch}>
        <Plus className="h-3 w-3" />
        <span>Add condition</span>
      </Button>

      <div className="overflow-hidden rounded-lg border border-border">
        <div className="bg-muted/40 px-3 py-1.5">
          <span className="text-xs font-medium text-muted-foreground">After branch</span>
        </div>
        <div className="p-3">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground/60">Continue to</Label>
            <Select
              value={getTargetForLabel('then') || '__none__'}
              onValueChange={(v) => setTargetForBranch('then', v === '__none__' ? '' : v)}
              options={[{ value: '__none__', label: 'Not connected' }, ...targetOptions]}
              className="h-8 text-xs"
            />
          </div>
        </div>
      </div>

      <Hint>
        Pick a target for each branch. A single condition is fine (no else needed). Use{' '}
        <strong>Continue to</strong> for a node that runs after the entire if/else.
      </Hint>
    </>
  )
}

// ── Parallel / Race — continuation edge management ──

function ForkFields({ hint }: { hint: string }) {
  const { targetOptions, getTargetForLabel, setTargetForLabel } = useEdgeManagement()

  return (
    <>
      <Hint>{hint}</Hint>

      <div className="overflow-hidden rounded-lg border border-border">
        <div className="bg-muted/40 px-3 py-1.5">
          <span className="text-xs font-medium text-muted-foreground">After completion</span>
        </div>
        <div className="p-3">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground/60">Continue to</Label>
            <Select
              value={getTargetForLabel('then') || '__none__'}
              onValueChange={(v) => setTargetForLabel('then', v === '__none__' ? '' : v)}
              options={[{ value: '__none__', label: 'Not connected' }, ...targetOptions]}
              className="h-8 text-xs"
            />
          </div>
        </div>
      </div>
    </>
  )
}

// ── Wait for Event — event/timeout target selectors ──

function WaitForEventFields({
  node,
  onUpdateField,
}: {
  node: WorkflowNode
  onUpdateField: (fieldId: string, value: unknown) => void
}) {
  const { targetOptions, getTargetForLabel, setTargetForLabel } = useEdgeManagement()
  const slots = [
    { field: 'onEventNode', label: 'onEvent', heading: 'When the event arrives' },
    { field: 'onTimeoutNode', label: 'onTimeout', heading: 'When the wait times out' },
  ] as const

  return (
    <>
      <div className="space-y-2">
        {slots.map((slot) => (
          <div key={slot.field} className="overflow-hidden rounded-lg border border-border">
            <div className="bg-muted/40 px-3 py-1.5">
              <span className="text-xs font-medium text-muted-foreground">{slot.heading}</span>
            </div>
            <div className="p-3">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground/60">Go to</Label>
                <Select
                  value={
                    getTargetForLabel(slot.label) ||
                    String(node.data[slot.field] ?? '') ||
                    '__none__'
                  }
                  onValueChange={(value) => {
                    const target = value === '__none__' ? '' : value
                    setTargetForLabel(slot.label, target)
                    onUpdateField(slot.field, target)
                  }}
                  options={[{ value: '__none__', label: 'Not connected' }, ...targetOptions]}
                  className="h-8 text-xs"
                />
              </div>
            </div>
          </div>
        ))}
      </div>
      <ThenSlot heading="After the wait" />
      <Hint>
        The event path runs with the event payload. The timeout path runs when Cloudflare throws
        <code> WorkflowTimeoutError</code>; other errors are rethrown. After the wait runs once
        either path is done.
      </Hint>
    </>
  )
}

/** The block's way on: the node that runs once its arms are done. */
function ThenSlot({ heading }: { heading: string }) {
  const { targetOptions, getTargetForLabel, setTargetForLabel } = useEdgeManagement()

  function handleChange(value: string) {
    setTargetForLabel('then', value === '__none__' ? '' : value)
  }

  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-border">
      <div className="bg-muted/40 px-3 py-1.5">
        <span className="text-xs font-medium text-muted-foreground">{heading}</span>
      </div>
      <div className="p-3">
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground/60">Continue to</Label>
          <Select
            value={getTargetForLabel('then') || '__none__'}
            onValueChange={handleChange}
            options={[{ value: '__none__', label: 'Not connected' }, ...targetOptions]}
            className="h-8 text-xs"
          />
        </div>
      </div>
    </div>
  )
}

// ── Try/Catch — edge management for try, catch, finally paths ──

function TryCatchFields() {
  const { targetOptions, getTargetForLabel, setTargetForLabel } = useEdgeManagement()

  const slots = [
    { label: 'try', heading: 'Try path' },
    { label: 'catch', heading: 'Catch path' },
    { label: 'finally', heading: 'Finally path (optional)' },
    { label: 'then', heading: 'After try/catch' },
  ]

  return (
    <>
      <div className="space-y-2">
        {slots.map((slot) => (
          <div key={slot.label} className="overflow-hidden rounded-lg border border-border">
            <div className="bg-muted/40 px-3 py-1.5">
              <span className="text-xs font-medium text-muted-foreground">{slot.heading}</span>
            </div>
            <div className="p-3">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground/60">Go to</Label>
                <Select
                  value={getTargetForLabel(slot.label) || '__none__'}
                  onValueChange={(v) => setTargetForLabel(slot.label, v === '__none__' ? '' : v)}
                  options={[{ value: '__none__', label: 'Not connected' }, ...targetOptions]}
                  className="h-8 text-xs"
                />
              </div>
            </div>
          </div>
        ))}
      </div>
      <Hint>
        The catch path receives the error as <code>err</code>. Finally runs regardless of success or
        failure.
      </Hint>
    </>
  )
}

// ── Loop — loop type config + body edge management ──

function LoopFields({
  node,
  onUpdateField,
}: {
  node: WorkflowNode
  onUpdateField: (fieldId: string, value: unknown) => void
}) {
  const { targetOptions, getTargetForLabel, setTargetForLabel } = useEdgeManagement()

  const loopType = String(node.data.loopType ?? 'forEach')

  const updateField = (field: string, value: unknown) => {
    onUpdateField(field, value)
  }

  const handleMostIterationsChange = (e: ChangeEvent<HTMLInputElement>) => {
    const most = parseInt(e.target.value)
    updateField('maxIterations', most >= 1 ? Math.min(most, MAX_LOOP_ITERATIONS) : undefined)
  }

  return (
    <>
      <Field label="Loop type">
        <Select
          value={loopType}
          onValueChange={(v) => updateField('loopType', v)}
          options={[
            { value: 'forEach', label: 'For each' },
            { value: 'while', label: 'While' },
            { value: 'times', label: 'Times' },
          ]}
          className="h-8 text-xs"
        />
      </Field>

      {loopType === 'forEach' && (
        <>
          <Field label="Collection" hint="An expression that returns a list">
            <ExpressionEditor
              value={String(node.data.collection ?? '')}
              onChange={(value) => updateField('collection', value)}
              nodeId={node.id}
              placeholder="{{get_customers.customers}}"
            />
          </Field>
          <Field label="Item variable">
            <Input
              value={String(node.data.itemVar ?? 'item')}
              onChange={(e) => updateField('itemVar', e.target.value)}
              debounceMs={300}
              placeholder="item"
              className="font-mono text-xs"
            />
          </Field>
        </>
      )}

      {loopType === 'while' && (
        <>
          <Field label="Condition" hint="Leave blank to loop until a Break.">
            <Input
              value={String(node.data.condition ?? '')}
              onChange={(e) => updateField('condition', e.target.value)}
              debounceMs={300}
              placeholder="status !== 'done'"
              className="font-mono text-xs"
            />
          </Field>
          <Field label="Most iterations" hint="The loop fails after this many.">
            <Input
              type="number"
              min={1}
              max={MAX_LOOP_ITERATIONS}
              value={String(maxLoopIterations(node.data))}
              onChange={handleMostIterationsChange}
              debounceMs={300}
              className="text-xs"
            />
          </Field>
        </>
      )}

      {loopType === 'times' && (
        <Field label="Count" hint="How many times to loop">
          <Input
            type="number"
            min={1}
            max={MAX_LOOP_COUNT}
            value={String(node.data.count ?? 5)}
            onChange={(e) => updateField('count', parseInt(e.target.value) || 1)}
            debounceMs={300}
            className="text-xs"
          />
        </Field>
      )}

      <Separator className="!bg-muted/60" />

      {[
        { lbl: 'body', heading: 'Loop body', hint: 'First node in body' },
        { lbl: 'then', heading: 'After loop', hint: 'Runs after loop completes' },
      ].map((slot) => (
        <div key={slot.lbl} className="overflow-hidden rounded-lg border border-border">
          <div className="bg-muted/40 px-3 py-1.5">
            <span className="text-xs font-medium text-muted-foreground">{slot.heading}</span>
          </div>
          <div className="p-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground/60">{slot.hint}</Label>
              <Select
                value={getTargetForLabel(slot.lbl) || '__none__'}
                onValueChange={(v) => setTargetForLabel(slot.lbl, v === '__none__' ? '' : v)}
                options={[{ value: '__none__', label: 'Not connected' }, ...targetOptions]}
                className="h-8 text-xs"
              />
            </div>
          </div>
        </div>
      ))}

      <Hint>
        Connect the first node of the loop body. Chain additional nodes from it.
        {loopType === 'while' && ' Use a Break node inside the body to exit the loop.'}
      </Hint>
    </>
  )
}

function BranchCard({
  branch,
  index,
  isLast,
  branchCount,
  currentTarget,
  targetOptions,
  onUpdateLabel,
  onUpdateCondition,
  onSetTarget,
  onRemove,
}: {
  branch: BranchCondition
  index: number
  isLast: boolean
  branchCount: number
  currentTarget: string
  targetOptions: { value: string; label: string }[]
  onUpdateLabel: (value: string) => void
  onUpdateCondition: (value: string) => void
  onSetTarget: (value: string) => void
  onRemove: () => void
}) {
  const isElse = branch.condition === '' && isLast
  const heading =
    index === 0
      ? 'When this is true'
      : isElse
        ? 'Otherwise (default)'
        : 'Otherwise, when this is true'

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="flex items-center justify-between bg-muted/40 px-3 py-1.5">
        <span className="text-xs font-medium text-muted-foreground">{heading}</span>
        {branchCount > 1 && (
          <Button
            variant="ghost"
            size="icon"
            className="h-5 w-5 text-muted-foreground/40 hover:text-destructive"
            onClick={onRemove}
          >
            <Trash2 className="h-2.5 w-2.5" />
          </Button>
        )}
      </div>

      <div className="space-y-2 p-3">
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground/60">Label</Label>
          <Input
            value={branch.label}
            onChange={(e) => onUpdateLabel(e.target.value)}
            debounceMs={300}
            placeholder="e.g. approved, rejected"
            className="h-8 text-xs"
          />
        </div>

        {!isElse && (
          <CodeEditor
            value={branch.condition}
            onChange={onUpdateCondition}
            debounceMs={300}
            language="typescript"
            height="40px"
          />
        )}

        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground/60">Go to</Label>
          <Select
            value={currentTarget || '__none__'}
            onValueChange={onSetTarget}
            options={[{ value: '__none__', label: 'Not connected' }, ...targetOptions]}
            className="h-8 text-xs"
          />
        </div>
      </div>
    </div>
  )
}

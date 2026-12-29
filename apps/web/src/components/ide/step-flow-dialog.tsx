import { useWorkflowStore } from '../../stores/workflow-store'
import { useEffect, useMemo, useRef, useState } from 'react'
import { computeVarNames, sanitizeIdentifier } from '@awaitstep/codegen'
import type { StepPlacement } from '@awaitstep/codegen'
import {
  configFields,
  missingRequiredFields,
  stepSourcePath,
  type WorkflowNode,
} from '@awaitstep/ir'
import { fieldExpressionErrors, scopeForNewNode } from '../../lib/expressions/field-errors'
import { InlineSwitch } from '../canvas/inline-switch'
import { useAddNodeDraft, type AddKind } from '../../hooks/use-add-node-draft'
import type { CreateStepOutcome, NewTemplateNode } from '../../lib/ide/step-create'
import { placeLabel } from '../../lib/ide/placement-map'
import type { PlacementChoice } from '../../lib/ide/step-placements'
import type { StepRow } from '../../lib/ide/step-order'
import {
  afterChoices,
  beforeChoices,
  choiceKey,
  flowChoices,
  isPlainAfter,
  placementKey,
  uniqueStepId,
  type FlowSide,
} from '../../lib/ide/step-flow-choices'
import { escapeCss } from '../../lib/ide/css-escape'
import { Dialog, DialogContent } from '../ui/dialog'
import { AddNodeFields } from './add-node-fields'
import { AddNodeList } from './add-node-list'
import { StepFlowFast } from './step-flow-fast'
import { StepFlowFooter } from './step-flow-footer'
import { StepFlowHeader } from './step-flow-header'
import { StepFlowMap } from './step-flow-map'
import { StepNameField } from './step-name-field'
import type { StepSyncEdge } from './step-sync-context'
import { useFileLabel } from './file-labels-context'
import { newStepFileLabel } from '../../lib/ide/step-labels'

/** The id the not-yet-placed node is judged under: never a real node's. */
const NEW_NODE_ID = '__new_node__'

interface StepFlowDialogProps {
  open: boolean
  preferredNodeId: string | null
  /** A connection chosen from a row menu; the form opens with it as the place. */
  initialPlacement: StepPlacement | null
  rows: readonly StepRow[]
  nodes: ReadonlyMap<string, WorkflowNode>
  edges: readonly StepSyncEdge[]
  entryNodeId: string | null
  reachable: ReadonlySet<string>
  takenStepIds: ReadonlySet<string>
  kind: 'workflow' | 'script'
  onCreate: (
    placement: StepPlacement,
    name: string,
    nodeId: string,
    template?: NewTemplateNode,
  ) => CreateStepOutcome
  onClose: () => void
}

type Mode = 'fast' | 'map'

/**
 * Add a step or a custom node: the fast path places it after/before one step;
 * the map only picks a place, branches included, and goes back to the form. A custom
 * node is picked from the palette's list first, then named and filled in.
 * The name, header, footer, fast form, node list and map each live in their
 * own file.
 */
export function StepFlowDialog({
  open,
  preferredNodeId,
  initialPlacement,
  rows,
  nodes,
  edges,
  entryNodeId,
  reachable,
  takenStepIds,
  kind,
  onCreate,
  onClose,
}: StepFlowDialogProps) {
  const draft = useAddNodeDraft()
  const { name, picked, picking, reset: resetDraft } = draft
  const [mode, setMode] = useState<Mode>('fast')
  const [side, setSide] = useState<FlowSide>('after')
  const [anchorId, setAnchorId] = useState<string | null>(null)
  // Picked on the map, where "after" or "before" one step can't say it.
  const [branchPlacement, setBranchPlacement] = useState<StepPlacement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const wasOpen = useRef(false)
  // A created step's editor focus must not be replaced by the Steps row when
  // the dialog's close auto-focus runs.
  const restoreFocus = useRef(true)
  // A custom node added by this open: the close focuses its Steps row.
  const createdNodeId = useRef<string | null>(null)

  const allChoices = useMemo(
    () => flowChoices(open, rows, nodes, edges, entryNodeId),
    [open, rows, nodes, edges, entryNodeId],
  )
  const afters = useMemo(() => afterChoices(allChoices), [allChoices])
  const befores = useMemo(
    () => (open ? beforeChoices(rows, nodes, edges, entryNodeId) : []),
    [open, rows, nodes, edges, entryNodeId],
  )
  const fastChoices = side === 'after' ? afters : befores
  const fastChoice = fastChoices.find((choice) => choice.nodeId === anchorId) ?? fastChoices[0]
  // Dropped when the workflow no longer has that place.
  const branchChoice =
    branchPlacement === null
      ? undefined
      : allChoices.find((choice) => choiceKey(choice) === placementKey(branchPlacement))
  const activePlacement = (branchChoice ?? fastChoice)?.placement ?? null

  // Reset once per open: the dialog stays mounted between opens.
  useEffect(() => {
    if (!open) {
      wasOpen.current = false
      return
    }
    if (wasOpen.current) return
    wasOpen.current = true
    restoreFocus.current = true
    createdNodeId.current = null
    resetDraft()
    setError(null)
    setMode('fast')
    setSide('after')
    setAnchorId(afters[0]?.nodeId ?? null)
    setBranchPlacement(null)

    if (rows.length === 0) {
      setBranchPlacement(allChoices[0]?.placement ?? null)
      return
    }
    if (initialPlacement !== null) {
      if ('first' in initialPlacement) {
        setSide('before')
        setAnchorId(entryNodeId)
      } else if (isPlainAfter(initialPlacement)) {
        setAnchorId(initialPlacement.after)
      } else {
        setBranchPlacement(initialPlacement)
      }
      return
    }
    if (preferredNodeId === null) return
    if (afters.some((choice) => choice.nodeId === preferredNodeId)) {
      setAnchorId(preferredNodeId)
      return
    }
    const inBranch = allChoices.find(
      (choice) => choice.nodeId === preferredNodeId && !('first' in choice.placement),
    )
    if (inBranch) {
      setBranchPlacement(inBranch.placement)
      return
    }
    if (befores.some((choice) => choice.nodeId === preferredNodeId)) {
      setSide('before')
      setAnchorId(preferredNodeId)
    }
  }, [
    open,
    preferredNodeId,
    initialPlacement,
    entryNodeId,
    afters,
    befores,
    allChoices,
    rows.length,
    resetDraft,
  ])

  const nameStyle = useWorkflowStore((s) => s.nameStyle)
  const previewName = useMemo(() => {
    if (!open) return null
    const trimmed = name.trim()
    if (trimmed === '' || sanitizeIdentifier(trimmed) === '') return null
    let placeholder = '__new_step__'
    while (nodes.has(placeholder)) placeholder += '_'
    return computeVarNames({
      nodes: [...nodes.values(), { id: placeholder, name: trimmed }],
      nameStyle,
    }).get(placeholder)
  }, [open, name, nodes, nameStyle])

  const newStepId = uniqueStepId(name, nodes, takenStepIds)
  // What the file shows as once made (`stepFileLabels`), which can differ from its id.
  const labels = useFileLabel()
  const fileStem = newStepFileLabel(name, stepSourcePath(newStepId), labels).replace(/\.ts$/, '')
  const pickedFields = picked ? configFields(picked) : {}
  const missing =
    draft.kind === 'custom' && picked ? missingRequiredFields(picked, draft.fields) : []
  const missingLabels = missing.map((fieldId) => pickedFields[fieldId]?.label ?? fieldId)
  // A `{{ … }}` that isn't valid, or reads a step or a name not in scope at this place.
  const expressionErrors = useMemo(
    () =>
      draft.kind === 'custom' && picked
        ? fieldExpressionErrors(
            draft.fields,
            scopeForNewNode(
              { nodes: nodes.values(), edges, entryNodeId, kind, nameStyle },
              activePlacement,
              {
                id: NEW_NODE_ID,
                name,
                type: picked.id,
                data: draft.fields,
              },
            ),
            picked.configSchema,
          )
        : {},
    [
      draft.kind,
      draft.fields,
      picked,
      nodes,
      edges,
      entryNodeId,
      kind,
      nameStyle,
      activePlacement,
      name,
    ],
  )
  const badLabels = Object.keys(expressionErrors).map(
    (fieldId) => pickedFields[fieldId]?.label ?? fieldId,
  )
  const missingNotice =
    missing.length > 0
      ? `Fill in ${listLabels(missingLabels)}`
      : badLabels.length > 0
        ? `Fix the expression in ${listLabels(badLabels)}`
        : null
  const canInsert =
    !picking &&
    missing.length === 0 &&
    badLabels.length === 0 &&
    name.trim() !== '' &&
    activePlacement !== null &&
    previewName !== null
  const noun = draft.kind === 'step' ? 'step' : 'node'
  // The map adds something only where a flow splits or has an empty branch, or nothing fits here.
  const mapHasMore =
    fastChoice === undefined ||
    allChoices.some((choice) => !('first' in choice.placement) && !isPlainAfter(choice.placement))

  function handleNameChange(next: string) {
    draft.setName(next)
    setError(null)
  }

  function handleKindChange(next: AddKind) {
    draft.setKind(next)
    setError(null)
  }

  function handleChangeNode() {
    draft.unpick()
    setError(null)
  }

  function handleMapSelect(next: StepPlacement) {
    const list = 'first' in next ? befores : isPlainAfter(next) ? afters : []
    const same = list.find((choice) => choiceKey(choice) === placementKey(next))
    if (same) {
      setSide('first' in next ? 'before' : 'after')
      setAnchorId(same.nodeId)
    }
    setBranchPlacement(same ? null : next)
    openForm()
  }

  function chooseSide(next: FlowSide) {
    setSide(next)
    const list = next === 'after' ? afters : befores
    if (!list.some((choice) => choice.nodeId === anchorId)) {
      setAnchorId(list[0]?.nodeId ?? null)
    }
    setError(null)
  }

  function chooseAnchor(choice: PlacementChoice) {
    setAnchorId(choice.nodeId)
    setError(null)
  }

  function openMap() {
    setMode('map')
    setError(null)
  }

  function openForm() {
    setMode('fast')
    setError(null)
  }

  // Esc on the map goes back, as its arrow does.
  function handleEscape(event: KeyboardEvent) {
    if (mode !== 'map') return
    event.preventDefault()
    openForm()
  }

  function closeDialog() {
    onClose()
  }

  function handleCloseAutoFocus(event: Event) {
    event.preventDefault()
    if (!restoreFocus.current) return
    const created = createdNodeId.current
    requestAnimationFrame(() => {
      const tree = '[role="tree"][aria-label="Steps"]'
      const row =
        (created !== null
          ? document.querySelector<HTMLElement>(`${tree} [data-step-id="${escapeCss(created)}"]`)
          : null) ?? document.querySelector<HTMLElement>(`${tree} [tabindex="0"]`)
      const add = document.querySelector<HTMLElement>('[data-steps-add]')
      ;(row ?? add)?.focus()
    })
  }

  function handleSubmit(event: React.FormEvent) {
    // React bubbles a submit through portals: one from a dialog opened over
    // this one (the marketplace) must not insert.
    if (event.target !== event.currentTarget) return
    event.preventDefault()
    const trimmed = name.trim()
    if (picking) {
      setError('Choose a node to add.')
      return
    }
    // Add is disabled meanwhile; this only guards a submit that slips through.
    if (missing.length > 0 || badLabels.length > 0) return
    if (trimmed === '') {
      setError(`Enter a ${noun} name.`)
      return
    }
    if (activePlacement === null) {
      setError(`Choose where the ${noun} goes.`)
      return
    }
    setError(null)
    const outcome = onCreate(activePlacement, trimmed, newStepId, draft.template())
    if (outcome.status === 'created') {
      // A new step's file takes focus. A custom node has none: it is selected,
      // so its Steps row is the one the close focuses.
      if (outcome.path !== null) restoreFocus.current = false
      else createdNodeId.current = outcome.nodeId
      closeDialog()
      return
    }
    setError(outcome.reason)
    const nameLabel = noun === 'step' ? 'Step name' : 'Node name'
    requestAnimationFrame(() =>
      document.querySelector<HTMLInputElement>(`input[aria-label="${nameLabel}"]`)?.focus(),
    )
  }

  // A new step's own setting: whether it runs in the body without a durable step.
  const stepOptions =
    draft.kind === 'step' ? (
      <InlineSwitch checked={draft.stepInline} onChange={draft.setStepInline} />
    ) : undefined

  // What is being added: a new step's name, or the picked custom node's fields.
  const nodeForm =
    draft.kind === 'custom' && picked ? (
      <AddNodeFields
        definition={picked}
        name={name}
        data={draft.fields}
        error={error}
        missing={missing.filter((fieldId) => draft.touched.has(fieldId))}
        expressionErrors={expressionErrors}
        kind={kind}
        onNameChange={handleNameChange}
        onFieldChange={draft.setField}
        onChangeNode={handleChangeNode}
      />
    ) : (
      <StepNameField
        name={name}
        fileStem={fileStem}
        error={error}
        onNameChange={handleNameChange}
      />
    )

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : closeDialog())}>
      <DialogContent
        className="top-[10%] flex max-h-[85vh] w-[460px] max-w-[calc(100vw-2rem)] -translate-y-0 flex-col overflow-hidden p-0"
        onCloseAutoFocus={handleCloseAutoFocus}
        onEscapeKeyDown={handleEscape}
      >
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <StepFlowHeader
            mode={mode}
            kind={draft.kind}
            onKindChange={handleKindChange}
            onClose={closeDialog}
            onBack={openForm}
          />
          {mode === 'map' ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <StepFlowMap
                rows={rows}
                nodes={nodes}
                edges={edges}
                entryNodeId={entryNodeId}
                reachable={reachable}
                name={name}
                choices={allChoices}
                placement={activePlacement}
                onSelect={handleMapSelect}
              />
            </div>
          ) : (
            <>
              {picking ? (
                <AddNodeList onPick={draft.pick} error={error} />
              ) : (
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <StepFlowFast
                    side={side}
                    fastChoice={fastChoice}
                    fastChoices={fastChoices}
                    onSideChange={chooseSide}
                    onAnchorChange={chooseAnchor}
                    onOpenMap={mapHasMore ? openMap : undefined}
                    place={branchChoice ? placeLabel(branchChoice, edges, nodes) : undefined}
                    nodeForm={nodeForm}
                    stepOptions={stepOptions}
                  />
                </div>
              )}
              <StepFlowFooter
                picking={picking}
                notice={missingNotice}
                noun={noun}
                canInsert={canInsert}
                onCancel={closeDialog}
              />
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}

// "Action", "Action and User Message", "Action, Model and User Message".
function listLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? ''
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

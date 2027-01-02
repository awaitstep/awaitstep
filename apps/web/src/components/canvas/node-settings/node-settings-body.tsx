import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { BookOpen } from 'lucide-react'
import type { NodeDefinition, WorkflowNode } from '@awaitstep/ir'
import { configFields } from '@awaitstep/ir'
import { stepReturnsValue } from '@awaitstep/codegen'
import { Banner } from '../../ui/banner'
import { EnlargedEditorDialog } from '../../ui/enlarged-editor'
import { Input } from '../../ui/input'
import { ShellLink } from '../../ui/shell-link'
import { DynamicFields } from '../dynamic-fields'
import { StepCode, StepEnlargedEditor } from '../step-fields'
import { buildIRFromState, graphOnScreen } from '../../../lib/build-ir'
import { stepScope, type StepScope } from '../../../lib/step-scope'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { useNodeRegistry, type CustomNodeSource } from '../../../contexts/node-registry-context'
import { useEditorScope } from '../../../contexts/editor-scope-context'
import { libraryItemHref } from '../../../lib/library/item-links'
import { isCustomNodeType } from '../../../lib/node-categories'
import { useNodeExpressionErrors } from '../../../hooks/use-node-expression-errors'
import { asFlowNodes, useIrNodes } from '../../../hooks/use-ir-nodes'
import {
  loopItemProblem,
  NAME_PROBLEM,
  nodeProblems,
  rangeProblems,
  RULE_REQUIRED_FIELDS,
} from '../../../lib/canvas/node-problems'
import {
  lockedTabs,
  settingsTabs,
  shownTab,
  tabsWithProblems,
  type SettingsTab,
} from '../../../lib/canvas/node-settings-tabs'
import { SettingsFrame } from './settings-frame'
import { PanelNodeContext, useNodeWriter } from './panel-context'
import { BranchConditions, BranchPaths } from './branch-tabs'
import { HttpRequestTab } from './http-request-tab'
import { LoopPaths, ParallelPaths, TryCatchPaths, WaitPaths } from './paths-tab'
import { OutputTab } from './output-tab'
import { RetriesTab } from './retries-tab'

interface NodeSettingsBodyProps {
  nodeId: string
  /** In Code: the step's code is its file, and the node is removed from its details. */
  embedded?: boolean
  readOnly?: boolean
  onClose: () => void
}

/**
 * A node's settings: its name, its tabs and the open tab's controls, its
 * problems. The canvas shows it beside the node (or in a bottom sheet on a
 * phone); Code shows it in the same card, writing pending edits.
 */
export function NodeSettingsBody({
  nodeId,
  embedded = false,
  readOnly: readOnlyOverride,
  onClose,
}: NodeSettingsBodyProps) {
  // What the nodes are and hold, not where they sit: a drag does not re-render the settings.
  const irNodes = useIrNodes()
  const {
    edges,
    kind,
    readOnly: storeReadOnly,
    nameStyle,
  } = useWorkflowStore(
    useShallow((s) => ({
      edges: s.edges,
      kind: s.kind,
      readOnly: s.readOnly,
      nameStyle: s.nameStyle,
    })),
  )
  const removeNode = useWorkflowStore((s) => s.removeNode)
  const readOnly = readOnlyOverride ?? storeReadOnly
  const writer = useNodeWriter()
  const { registry, customNodes, customNodesStatus } = useNodeRegistry()
  const [requestedTab, setRequestedTab] = useState<string | null>(null)
  // 'collapsed' is 'fields' after a visit to the larger editor, so focus returns to Open larger.
  const [editorView, setEditorView] = useState<'fields' | 'enlarged' | 'collapsed'>('fields')

  const irNode = irNodes.find((n) => n.id === nodeId) ?? null
  const definition = irNode ? registry.get(irNode.type) : undefined
  const expressionErrors = useNodeExpressionErrors(
    irNode?.id,
    irNode?.data ?? EMPTY,
    definition?.configSchema,
  )

  // The graph as the scope reads it: ids, kinds, names, the flags and
  // whether a body returns — not positions, which change on every drag frame.
  const graphSignature = useMemo(
    () =>
      JSON.stringify({
        nodes: irNodes.map((n) => [
          n.id,
          n.type,
          n.name,
          n.data.inline === true,
          n.data.export ?? null,
          n.data.exportAs ?? null,
          stepReturnsValue(String(n.data.code ?? '')),
          n.data.loopType ?? null,
          n.data.itemVar ?? null,
        ]),
        edges: edges.map((edge) => [edge.source, edge.target, edge.label ?? null]),
      }),
    [irNodes, edges],
  )
  // What this node's body can read and the names its value travels under —
  // from the same graph codegen will read. Keyed on the signature above.
  const scope = useMemo(() => {
    const { metadata, workflowEnvVars, runtimeResources, runtimeProvider, nameStyle } =
      useWorkflowStore.getState()
    return stepScope(
      buildIRFromState({
        metadata,
        workflowEnvVars,
        runtimeResources,
        runtimeProvider,
        nameStyle,
        // A step's scope is the graph's; the Trigger node adds nothing to it.
        trigger: null,
        nodes: asFlowNodes(irNodes),
        edges,
        kind,
      }),
      nodeId,
      kind,
    )
  }, [graphSignature, kind, nodeId])

  // A loop's item is judged by the other nodes' names and its collection: only a loop pays for it.
  const isLoop = irNode?.type === 'loop'
  const graphProblems = useMemo(
    () =>
      isLoop
        ? loopItemProblem(graphOnScreen(asFlowNodes(irNodes), edges, kind, nameStyle), nodeId)
        : [],
    [isLoop, irNodes, edges, kind, nameStyle, nodeId],
  )

  if (!irNode) return null

  const customSource = customNodes.get(irNode.type)
  // A Library node missing from the registry: unavailable once the list is
  // known (unpublished, or another workspace's), else still loading or failed.
  const missingCustom = !definition && isCustomNodeType(irNode.type)

  // Merged at write time by the store: a debounced edit landing after a
  // reload must not put this render's snapshot of the node back.
  function updateField(fieldId: string, value: unknown) {
    writer.setField(nodeId, fieldId, value)
  }

  function handleNameChange(event: React.ChangeEvent<HTMLInputElement>) {
    writer.rename(nodeId, event.target.value.slice(0, 256))
  }

  function handleDelete() {
    removeNode(nodeId)
  }

  function handleEnlarge() {
    setEditorView('enlarged')
  }

  function handleEnlargedOpenChange(open: boolean) {
    if (!open) setEditorView('collapsed')
  }

  function handleCollapse() {
    setEditorView('collapsed')
  }

  const own = [...nodeProblems(irNode, scope.varName), ...graphProblems]
  const problems = [
    ...own,
    // A rule of the node's own already speaks for its field (a loop's Count).
    ...rangeProblems(irNode, definition?.configSchema).filter(
      (range) => !own.some((problem) => problem.field === range.field),
    ),
  ]
  const fields = configFields(definition?.configSchema)
  const errors: Record<string, string> = { ...expressionErrors }
  for (const problem of problems) errors[problem.field] ??= problem.message
  const tabs = definition ? settingsTabs(irNode, definition, { kind, codeInFile: embedded }) : []
  const marked = tabsWithProblems(Object.keys(errors), tabs, irNode.type)
  const locked = lockedTabs(irNode, tabs)
  const active = shownTab(requestedTab, tabs, locked)
  const activeTab = tabs.find((tab) => tab.id === active)
  const messages = [
    ...problems.map((problem) => problem.message),
    ...Object.entries(expressionErrors).map(
      ([field, message]) => `${fields[field]?.label ?? field}: ${message}`,
    ),
  ]

  const title = (
    <Input
      aria-label="Node name"
      aria-invalid={errors[NAME_PROBLEM] !== undefined || undefined}
      value={irNode.name}
      onChange={handleNameChange}
      debounceMs={300}
      placeholder="Name"
      maxLength={256}
      readOnly={readOnly}
      className="h-7 border-transparent px-1 text-sm font-semibold hover:border-input"
    />
  )

  return (
    <PanelNodeContext.Provider value={irNode.id}>
      <SettingsFrame
        title={title}
        onDelete={embedded ? undefined : handleDelete}
        deleteDisabled={readOnly}
        onClose={onClose}
        tabs={tabs.map((tab) => ({
          id: tab.id,
          label: tab.label,
          // A waiting tab's own problems aren't the next thing to fix.
          problem: marked.has(tab.id) && !locked.has(tab.id),
          disabled: locked.has(tab.id),
        }))}
        activeTab={active}
        onTabChange={setRequestedTab}
        notice={<NodeNotice node={irNode} definition={definition} status={customNodesStatus} />}
        problems={messages}
        footerEnd={customSource && <CustomNodeFooter source={customSource} />}
      >
        {/* A disabled fieldset disables every control in it, so a read-only version is read-only here too. */}
        <fieldset disabled={readOnly} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          {definition && activeTab && !missingCustom && (
            <TabContent
              tab={activeTab}
              node={irNode}
              definition={definition}
              kind={kind}
              scope={scope}
              errors={errors}
              readOnly={readOnly}
              onChange={updateField}
              onEnlarge={handleEnlarge}
              focusEnlarge={editorView === 'collapsed'}
            />
          )}
        </fieldset>
      </SettingsFrame>
      {!embedded && irNode.type === 'step' && (
        <EnlargedEditorDialog
          open={editorView === 'enlarged'}
          onOpenChange={handleEnlargedOpenChange}
          label={`${irNode.name} code`}
          description={readOnly ? 'Read-only.' : 'Edits apply to the step.'}
        >
          <StepEnlargedEditor
            node={irNode}
            kind={kind}
            readOnly={readOnly}
            onChange={updateField}
            onCollapse={handleCollapse}
          />
        </EnlargedEditorDialog>
      )}
    </PanelNodeContext.Provider>
  )
}

const EMPTY: Readonly<Record<string, unknown>> = Object.freeze({})

interface TabContentProps {
  tab: SettingsTab
  node: WorkflowNode
  definition: NodeDefinition
  kind: 'workflow' | 'script'
  scope: StepScope
  errors: Readonly<Record<string, string>>
  readOnly: boolean
  onChange: (fieldId: string, value: unknown) => void
  onEnlarge: () => void
  focusEnlarge: boolean
}

/** The open tab's controls, by what the tab is. */
function TabContent({
  tab,
  node,
  definition,
  kind,
  scope,
  errors,
  readOnly,
  onChange,
  onEnlarge,
  focusEnlarge,
}: TabContentProps) {
  const schema = definition.configSchema
  switch (tab.role) {
    case 'code': {
      const rest = Object.keys(tab.fields).filter((id) => id !== 'code' && id !== 'inline')
      return (
        <>
          <StepCode
            node={node}
            scope={scope}
            onChange={onChange}
            onEnlarge={onEnlarge}
            problems={Object.hasOwn(errors, 'code') ? [errors.code!] : []}
            focusEnlarge={focusEnlarge}
            readOnly={readOnly}
          />
          {rest.length > 0 && (
            <DynamicFields
              configSchema={schema}
              data={node.data}
              onChange={onChange}
              only={rest}
              nodeId={node.id}
              readOnly={readOnly}
            />
          )}
        </>
      )
    }
    case 'conditions':
      return <BranchConditions node={node} onChange={onChange} readOnly={readOnly} />
    case 'paths':
      return (
        <PathsContent
          node={node}
          definition={definition}
          scope={scope}
          onChange={onChange}
          readOnly={readOnly}
        />
      )
    case 'retries':
      return (
        <RetriesTab
          node={node}
          definition={definition}
          kind={kind}
          onChange={onChange}
          errors={errors}
        />
      )
    case 'output':
      return (
        <OutputTab
          node={node}
          definition={definition}
          kind={kind}
          scope={scope}
          returnable={tab.returnable === true}
          onChange={onChange}
        />
      )
    case 'fields':
      if (node.type === 'http_request' && tab.id === 'request') {
        return <HttpRequestTab node={node} schema={schema} onChange={onChange} errors={errors} />
      }
      return (
        <DynamicFields
          configSchema={schema}
          data={node.data}
          onChange={onChange}
          only={Object.keys(tab.fields)}
          nodeId={node.id}
          readOnly={readOnly}
          errors={errors}
          requiredFields={ruleRequiredFields(node.type)}
          nodeType={node.type}
        />
      )
  }
}

function PathsContent({
  node,
  definition,
  scope,
  onChange,
  readOnly,
}: {
  node: WorkflowNode
  definition: NodeDefinition
  scope: StepScope
  onChange: (fieldId: string, value: unknown) => void
  readOnly: boolean
}) {
  switch (node.type) {
    case 'branch':
      return <BranchPaths node={node} onChange={onChange} readOnly={readOnly} />
    case 'wait_for_event':
      return (
        <WaitPaths
          node={node}
          varName={scope.varName}
          outputSchema={definition.outputSchema ?? {}}
          onChange={onChange}
        />
      )
    case 'loop':
      return <LoopPaths loopType={String(node.data.loopType ?? 'forEach')} />
    case 'try_catch':
      return <TryCatchPaths />
    case 'parallel':
      return <ParallelPaths />
    default:
      return null
  }
}

/** What is said about the node itself: an unknown type, or a custom node this workflow can't use. */
function NodeNotice({
  node,
  definition,
  status,
}: {
  node: WorkflowNode
  definition: NodeDefinition | undefined
  status: string
}) {
  if (definition) return null
  if (isCustomNodeType(node.type)) {
    // No name: the item may be another workspace's, and the palette never named it here (28o).
    if (status === 'ready') {
      return (
        <Banner tone="warn">This custom node isn’t published, or isn’t in this workspace.</Banner>
      )
    }
    if (status === 'error') {
      return <Banner tone="warn">Couldn’t load your custom nodes. Reload to try again.</Banner>
    }
    return null
  }
  return (
    <Banner tone="warn">
      Unknown node type <code className="font-mono">{node.type}</code>. It may have been removed or
      never installed.
    </Banner>
  )
}

/** A placed Library node's version and where to change it (48j). */
function CustomNodeFooter({ source }: { source: CustomNodeSource }) {
  const scope = useEditorScope()
  return (
    <>
      <span className="rounded-full bg-muted px-2 py-px font-mono text-2xs text-foreground/80">
        v{source.version}
      </span>
      {scope && (
        <ShellLink
          href={libraryItemHref(scope, source)}
          className="flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
        >
          <BookOpen className="size-3" aria-hidden="true" />
          Library
        </ShellLink>
      )}
    </>
  )
}

function ruleRequiredFields(type: string): Set<string> {
  return new Set(Object.hasOwn(RULE_REQUIRED_FIELDS, type) ? RULE_REQUIRED_FIELDS[type] : [])
}

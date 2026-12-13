import type { WorkflowNode } from '@awaitstep/ir'
import { stepSourcePath } from '@awaitstep/ir'
import { stepMeta, type StepSettingsOptions } from '../../lib/ide/step-summary'
import type { StepScope } from '../../lib/step-scope'
import { CodeEditor } from '../ui/code-editor'
import { EnlargedEditorBar, OpenLargerButton } from '../ui/enlarged-editor'
import { useStepCodeErrorsStore } from '../../stores/step-code-errors-store'
import { useWorkflowStore, type FlowNode } from '../../stores/workflow-store'
import { graphStepLabels } from '../../lib/ide/node-source'
import type { FileLabels } from '../../lib/ide/step-labels'
import { useWorkspaceFileLabels } from '../ide/file-labels-context'

type Kind = NonNullable<StepSettingsOptions['kind']>

function irNodeOf(node: FlowNode): WorkflowNode {
  return node.data.irNode
}

// Worked out once per nodes array, not on every store update while the editor is open.
const canvasLabels = new WeakMap<readonly FlowNode[], FileLabels>()

function canvasStepPath(nodes: readonly FlowNode[], nodeId: string): string {
  let labels = canvasLabels.get(nodes)
  if (!labels) {
    labels = graphStepLabels(nodes.map(irNodeOf))
    canvasLabels.set(nodes, labels)
  }
  return labels.path(stepSourcePath(nodeId))
}

function stepCode(node: WorkflowNode): string {
  return String(node.data.code ?? '')
}

interface StepCodeProps {
  node: WorkflowNode
  /** What the body can read, and the names its value travels under. */
  scope: StepScope
  onChange: (fieldId: string, value: unknown) => void
  onEnlarge: () => void
  /** The problems with the code, shown under it. */
  problems: readonly string[]
  /** True when the code returns from the enlarged editor, so focus lands back on Open larger. */
  focusEnlarge?: boolean
  readOnly?: boolean
}

/** A step's Code tab (48i): its code, a way to open it larger, and what it can read. */
export function StepCode({
  node,
  scope,
  onChange,
  onEnlarge,
  problems,
  focusEnlarge = false,
  readOnly = false,
}: StepCodeProps) {
  function handleCodeChange(value: string) {
    onChange('code', value)
  }

  // What Monaco found in the code, so a save can hold it back as Code's Save does.
  function handleValidate(errors: number, text: string) {
    useStepCodeErrorsStore.getState().record(node.id, text, errors)
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-hidden rounded-md border border-input bg-background">
        <CodeEditor
          value={stepCode(node)}
          onChange={handleCodeChange}
          onValidate={handleValidate}
          debounceMs={300}
          language="typescript"
          height="180px"
          bordered={false}
          expandable={false}
          readOnly={readOnly}
        />
        {/* Focus returns here from Back to settings. */}
        <OpenLargerButton onClick={onEnlarge} autoFocus={focusEnlarge} />
      </div>
      {problems.map((problem) => (
        <p key={problem} role="alert" className="text-xs text-status-error">
          {problem}
        </p>
      ))}
      <ScopeHint scope={scope} inline={node.data.inline === true} />
    </div>
  )
}

interface StepEnlargedEditorProps {
  node: WorkflowNode
  kind: Kind
  readOnly?: boolean
  onChange: (fieldId: string, value: unknown) => void
  onCollapse: () => void
}

/**
 * The step's code filling the screen (48i, "Open larger"): the same editor,
 * with the step's name, file and settings in the bar. Back to settings
 * brings the settings back.
 */
export function StepEnlargedEditor({
  node,
  kind,
  readOnly = false,
  onChange,
  onCollapse,
}: StepEnlargedEditorProps) {
  const meta = node.data.inline === true ? 'inline' : stepMeta(node, { kind })
  // Code names step files after their steps; the canvas works the same name out from its nodes.
  const workspace = useWorkspaceFileLabels()
  const canvasPath = useWorkflowStore((s) => (workspace ? null : canvasStepPath(s.nodes, node.id)))
  const shownPath = workspace ? workspace.path(stepSourcePath(node.id)) : canvasPath!

  function handleCodeChange(value: string) {
    onChange('code', value)
  }

  // What Monaco found in the code, so a save can hold it back as Code's Save does.
  function handleValidate(errors: number, text: string) {
    useStepCodeErrorsStore.getState().record(node.id, text, errors)
  }

  return (
    <div className="flex h-full flex-col">
      <EnlargedEditorBar
        title={node.name}
        detail="Code"
        path={shownPath}
        meta={`TypeScript${meta ? ` · ${meta}` : ''}`}
        collapseLabel="Back to settings"
        onCollapse={onCollapse}
      />
      <div className="min-h-0 flex-1 bg-background">
        <CodeEditor
          value={stepCode(node)}
          onChange={handleCodeChange}
          onValidate={handleValidate}
          debounceMs={300}
          language="typescript"
          height="100%"
          bordered={false}
          expandable={false}
          readOnly={readOnly}
        />
      </div>
    </div>
  )
}

function Code({ children }: { children: string }) {
  return <code className="font-mono text-foreground/80">{children}</code>
}

/**
 * What the code can read. A step module reads earlier steps as
 * `inputs.<name>` and returns its value; an inline step runs in the body
 * itself, so it reads them bare, has no attempt, and passes its own
 * top-level names on instead of returning.
 */
function ScopeHint({ scope, inline }: { scope: StepScope; inline: boolean }) {
  if (scope.status !== 'ok') {
    return (
      <p className="text-xs text-muted-foreground">
        {scope.status === 'cycle'
          ? 'The graph has a cycle, so nothing can be listed as in scope.'
          : 'What is in scope could not be read.'}
      </p>
    )
  }
  const names = [...scope.bindings, ...scope.upstream].map((name) =>
    inline ? name : `inputs.${name}`,
  )
  const always = inline ? ['event.payload'] : ['event.payload', 'ctx.attempt']
  const listed = [...names, ...always]
  return (
    <p className="text-xs text-muted-foreground">
      {scope.upstream.length === 0 && 'No earlier steps. '}
      In scope:{' '}
      {listed.map((name, index) => (
        <span key={`${index}:${name}`}>
          <Code>{name}</Code>
          {index < listed.length - 1 ? ', ' : '. '}
        </span>
      ))}
      {inline ? (
        <>
          Later steps can read its top-level names; a module reads them as{' '}
          <Code>inputs.&lt;name&gt;</Code>.
        </>
      ) : (
        <>
          <Code>return</Code> sets this step’s value.
        </>
      )}
    </p>
  )
}

import type { NodeDefinition, WorkflowNode } from '@awaitstep/ir'
import { isBuiltinNodeType } from '@awaitstep/ir'
import { stepReturnsValue } from '@awaitstep/codegen'
import type { StepScope } from '../../../lib/step-scope'
import { ExportFields } from '../export-fields'
import { NameField, ValueList } from './output-parts'

interface OutputTabProps {
  node: WorkflowNode
  definition: NodeDefinition
  kind: 'workflow' | 'script'
  scope: StepScope
  /** A function can return the value: "Return this value" shows. */
  returnable: boolean
  onChange: (fieldId: string, value: unknown) => void
}

/** What a kind's value is, in one line, where its definition lists no fields. */
function valueLine(node: WorkflowNode): string | null {
  switch (node.type) {
    case 'step':
      if (node.data.inline === true) return 'Inline: later steps read the names it declares.'
      return stepReturnsValue(String(node.data.code ?? ''))
        ? 'Whatever the code returns.'
        : 'Nothing yet: the code has no return.'
    case 'http_request':
      return 'The reply’s body, parsed when it’s JSON.'
    case 'sub_workflow':
      return node.data.waitForCompletion === false
        ? 'The started run’s instanceId.'
        : 'What the called workflow returns.'
    case 'sub_script':
      return 'The function’s reply body, parsed when it’s JSON.'
    default:
      return null
  }
}

/** The Output tab (48g, 48i): the name later steps use, what it gives back, and returning it. */
export function OutputTab({ node, definition, kind, scope, returnable, onChange }: OutputTabProps) {
  const line = valueLine(node)
  return (
    <>
      <NameField name={scope.varName} />
      {line && <p className="text-xs text-muted-foreground">{line}</p>}
      {!isBuiltinNodeType(node.type) && (
        <ValueList title="It gives back" fields={definition.outputSchema ?? {}} />
      )}
      {returnable && !(node.type === 'step' && node.data.inline === true) && (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <span className="text-sm font-semibold text-foreground/90">In the response</span>
          <ExportFields node={node} kind={kind} scope={scope} onChange={onChange} />
        </div>
      )}
    </>
  )
}

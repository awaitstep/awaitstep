import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { BranchCondition, WorkflowNode } from '@awaitstep/ir'
import { Button } from '../../ui/button'
import { CodeEditor } from '../../ui/code-editor'
import { Input } from '../../ui/input'
import { SwitchField } from '../../ui/switch-field'
import { cn } from '../../../lib/utils'
import { pathDot, PathRow, ThenField } from './paths-tab'
import { usePanelEdges } from './panel-context'

interface BranchTabProps {
  node: WorkflowNode
  onChange: (fieldId: string, value: unknown) => void
  readOnly?: boolean
}

function branchesOf(node: WorkflowNode): BranchCondition[] {
  return (node.data.branches ?? []) as BranchCondition[]
}

/** The last path with no condition runs when nothing above matched. */
function hasOtherwise(branches: readonly BranchCondition[]): boolean {
  const last = branches[branches.length - 1]
  return branches.length > 1 && last !== undefined && last.condition === ''
}

function freeLabel(branches: readonly BranchCondition[], base: string): string {
  const taken = new Set(branches.map((b) => b.label))
  let label = base
  for (let i = 1; taken.has(label); i++) label = `${base}-${i}`
  return label
}

/** A branch's Conditions tab (48k): each path's condition, in order, and Otherwise. */
export function BranchConditions({ node, onChange, readOnly = false }: BranchTabProps) {
  const { setOutgoing } = usePanelEdges()
  const branches = branchesOf(node)
  // A path whose condition was emptied here keeps its card: clearing a
  // condition to retype it must not turn the path into Otherwise under you.
  const [emptied, setEmptied] = useState<string | null>(null)
  const otherwise = hasOtherwise(branches) && branches[branches.length - 1]!.label !== emptied
  const conditioned = otherwise ? branches.slice(0, -1) : branches

  function renamePath(index: number, label: string) {
    const oldLabel = branches[index]!.label
    if (emptied === oldLabel) setEmptied(label)
    setOutgoing((out) => out.map((e) => (e.label === oldLabel ? { ...e, label } : e)))
    onChange(
      'branches',
      branches.map((b, i) => (i === index ? { ...b, label } : b)),
    )
  }

  function setCondition(index: number, condition: string) {
    if (condition === '') setEmptied(branches[index]!.label)
    onChange(
      'branches',
      branches.map((b, i) => (i === index ? { ...b, condition } : b)),
    )
  }

  function removePath(index: number) {
    const label = branches[index]!.label
    setOutgoing((out) => out.filter((e) => e.label !== label))
    onChange(
      'branches',
      branches.filter((_, i) => i !== index),
    )
  }

  function handleAddPath() {
    const added = { label: freeLabel(branches, 'path'), condition: 'true' }
    const next = otherwise
      ? [...branches.slice(0, -1), added, branches[branches.length - 1]!]
      : [...branches, added]
    onChange('branches', next)
  }

  // Off turns Otherwise into an ordinary path, keeping its name and where it
  // goes: Remove path is how a path and its connection go away.
  function handleOtherwiseChange(on: boolean) {
    if (on) {
      setEmptied(null)
      onChange('branches', [
        ...branches,
        { label: freeLabel(branches, 'otherwise'), condition: '' },
      ])
      return
    }
    setCondition(branches.length - 1, 'true')
  }

  return (
    <>
      <p className="text-xs text-muted-foreground">The first path whose condition is true runs.</p>
      {conditioned.map((branch, index) => (
        <div
          key={index}
          className="flex flex-col gap-2.5 rounded-lg border border-border bg-background pb-3 pl-3 pr-2.5 pt-2.5"
        >
          <span className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn('size-2 shrink-0 rounded-[2px]', pathDot(index))}
            />
            <Input
              aria-label="Path name"
              value={branch.label}
              onChange={(e) => renamePath(index, e.target.value)}
              debounceMs={300}
              className="h-7 min-w-0 flex-1 border-transparent px-1 font-mono text-xs font-semibold hover:border-input"
            />
            {branches.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove path"
                onClick={() => removePath(index)}
                className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            )}
          </span>
          <div className="overflow-hidden rounded-md border border-input">
            <CodeEditor
              value={branch.condition}
              onChange={(value) => setCondition(index, value)}
              debounceMs={300}
              language="typescript"
              height="40px"
              bordered={false}
              expandable={false}
              readOnly={readOnly}
            />
          </div>
        </div>
      ))}
      <SwitchField
        label="Otherwise"
        hint="A last path for when nothing above matches."
        checked={otherwise}
        onCheckedChange={handleOtherwiseChange}
      />
      <div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleAddPath}
          className="-ml-2 h-7 gap-1.5 px-2 text-xs"
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Add path
        </Button>
      </div>
    </>
  )
}

/** A branch's Paths tab (48k): where each path goes, then what runs after them. */
export function BranchPaths({ node }: BranchTabProps) {
  const branches = branchesOf(node)
  return (
    <>
      {branches.map((branch, index) => (
        <PathRow key={index} edgeLabel={branch.label} dot={pathDot(index)} />
      ))}
      <ThenField label="After the paths" hint="Runs once any path is done." />
    </>
  )
}

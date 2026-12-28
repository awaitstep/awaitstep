import type { ValidationError, WorkflowIR } from '@awaitstep/ir'
import { maskNonCode } from './code-text.js'
import { containerArms } from './dag.js'
import { sharedRunNodes } from './graph/generators/join-function.js'
import { maskRegexLiterals } from './inline-declarations.js'

/**
 * Whether inline code uses `break` or `continue` with no loop or `switch` of its own: one that,
 * pasted into the generated body, must act on a loop around the step. Strings, comments and
 * regular expressions are blanked first; a `break` in code that has a loop or switch of its own
 * is taken as its own.
 */
export function jumpsToOuterLoop(code: string): boolean {
  if (!/\b(?:break|continue)\b/.test(code)) return false
  const text = maskRegexLiterals(maskNonCode(code))
  if (/\b(?:for|while|do|switch)\b/.test(text)) return false
  for (const match of text.matchAll(/\b(?:break|continue)\b/g)) {
    const at = match.index
    let before = at - 1
    while (before >= 0 && /\s/.test(text[before]!)) before -= 1
    let after = at + match[0].length
    while (after < text.length && /\s/.test(text[after]!)) after += 1
    // A name, not the keyword: `it.break`, `{ continue: 1 }`.
    if (text[before] !== '.' && text[after] !== ':' && !/[\w$]/.test(text[at - 1] ?? '')) {
      return true
    }
  }
  return false
}

/**
 * Inline steps whose `break` or `continue` would reach no loop in the generated code: the step is
 * in no loop's body, or between it and the loop stands a function of its own (a parallel's path,
 * or the nodes after paths join, which the paths call). Such code would not compile.
 */
export function inlineJumpProblems(
  ir: Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>,
): ValidationError[] {
  const jumping = ir.nodes.filter(
    (node) =>
      node.type === 'step' &&
      node.data.inline === true &&
      jumpsToOuterLoop(String(node.data.code ?? '')),
  )
  if (jumping.length === 0) return []
  const graph = ir as WorkflowIR
  const arms = containerArms(graph)
  const shared = sharedRunNodes(graph)
  const typeOf = new Map(ir.nodes.map((node) => [node.id, node.type]))
  const reachesLoop = (id: string): boolean => {
    const seen = new Set<string>()
    for (let current = id; !seen.has(current);) {
      seen.add(current)
      if (shared.has(current)) return false
      const block = arms.get(current)
      if (!block) return false
      const owner = typeOf.get(block.owner)
      if (owner === 'loop') return true
      if (owner === 'parallel') return false
      current = block.owner
    }
    return false
  }
  return jumping
    .filter((node) => !reachesLoop(node.id))
    .map((node) => ({
      path: `nodes.${node.id}.data.code`,
      nodeId: node.id,
      message: `Inline step "${node.name}" uses \`break\` or \`continue\` where no loop is around it in the generated code: outside a loop, in a parallel's path, or after paths join. Use an Exit node to leave a loop, or move the step before the paths split.`,
    }))
}

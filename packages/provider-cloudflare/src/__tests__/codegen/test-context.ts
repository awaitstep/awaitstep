import { createGenerationContext, type GenerationContext } from '@awaitstep/codegen'
import { generateNodeCode } from '../../codegen/generate.js'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'

/**
 * Fallback context shared by generator tests: var names derive from sanitized
 * node ids, matching the pre-context behavior the assertions were written
 * against.
 */
export const testCtx = createGenerationContext([])

/**
 * generateNodeCode bound to the shared test context, in recurse-callback
 * shape: a container's own context for its children (a loop's round) is kept.
 */
export function recurseWithTestCtx(
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext = testCtx,
): string {
  return generateNodeCode(node, ir, ctx)
}

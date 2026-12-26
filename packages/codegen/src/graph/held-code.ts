import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import type { GenerateMode } from '../code-generator.js'
import type { GenerationContext } from '../context.js'
import type { NodeGenerate, NodeGeneratorArgs } from '../node-generator.js'
import { declaresBinding } from '../code-text.js'
import { holdNothing, holdText, releaseText } from '../format.js'

/** A container's generator, with the function that writes its children. */
export type ContainerGenerator = (
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
  generateNode: (node: WorkflowNode, ir: WorkflowIR, ctx?: GenerationContext) => string,
  mode?: GenerateMode,
) => string

/**
 * One node's code, held. The line that declares its value is never taken for text: the scan has no
 * parser behind it, and a value whose declaration is not seen would silently go missing.
 * An inline step can declare its own too, as a parallel's path does with its last value.
 */
export function holdNodeText(code: string, node: WorkflowNode, ctx: GenerationContext): string {
  const held = holdText(code)
  const varName = ctx.varName(node.id)
  return declaresBinding(code, varName) && !declaresBinding(held, varName)
    ? holdNothing(code)
    : held
}

/** A generator that works on held code, for a caller whose own code is plain. */
export function plainContainer(held: ContainerGenerator): ContainerGenerator {
  return (node, ir, ctx, generateNode, mode) =>
    releaseText(
      held(
        node,
        ir,
        ctx,
        (child, childIr, override) =>
          holdNodeText(generateNode(child, childIr, override), child, override ?? ctx),
        mode,
      ),
    )
}

/** The registry's form of a container's generator: plain when called, held for what asks for it. */
export function containerGenerate(held: ContainerGenerator): NodeGenerate {
  const withArgs =
    (generator: ContainerGenerator) =>
    ({ node, ir, ctx, recurse, mode }: NodeGeneratorArgs): string =>
      generator(node, ir, ctx, recurse, mode)
  return Object.assign(withArgs(plainContainer(held)), { held: withArgs(held) })
}

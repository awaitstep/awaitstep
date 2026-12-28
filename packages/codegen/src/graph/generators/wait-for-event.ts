import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { stepLabel, type GenerationContext } from '../internal.js'
import { prepareContainerContext } from './container-utils.js'
import { armsCode, pathStarts } from './join-function.js'
import { plainContainer } from '../held-code.js'

/** Takes and returns held code (`holdText`). */
export function generateHeldWaitForEvent(
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
  generateNode: (node: WorkflowNode, ir: WorkflowIR, ctx?: GenerationContext) => string,
): string {
  const eventType = String(node.data.eventType ?? '')
  // Every wait has a timeout. Older nodes without one get the product default
  // rather than Cloudflare's much shorter runtime default.
  const timeout = node.data.timeout ?? '365 days'

  const containers = prepareContainerContext(ir)
  // The selectors are the authored source; the edges are the canvas mirror.
  const [eventTarget = '', timeoutTarget = ''] = pathStarts(node, containers) ?? []

  const variable = ctx.varName(node.id)
  // What both paths run next (the node they meet at, or one node both name) is written once, as
  // a function each path calls with what it has in scope, instead of after the if/else where a
  // value created inside one path would be out of scope.
  const written = armsCode(
    node,
    ir,
    ctx,
    containers,
    generateNode,
    [eventTarget, timeoutTarget],
    [...ctx.upstreamVars(node.id), variable],
  )
  const [eventCode, timeoutCode] = written.arms

  // The runtime owns the try/catch: it returns a sentinel on a timeout and
  // rethrows anything else. Only the wait itself is inside it, so an on-event
  // branch that throws (or a step inside it timing out) can never be mistaken
  // for this wait timing out, and the result is a plain const with no binding
  // left dangling outside the wait.
  //
  // A symbol marks the timeout arm: event payloads are JSON, so they can never
  // be a symbol.
  const lines = [
    `const ${variable} = await waitForEventOrTimeout(flow, "${stepLabel(node)}", {`,
    `  type: ${JSON.stringify(eventType)},`,
    `  timeout: ${typeof timeout === 'string' ? JSON.stringify(timeout) : timeout},`,
    '});',
    // In a loop, the event makes the round's value before the arms run, so a
    // value an arm gives later wins. A timeout gives no value.
    ctx.loopRound
      ? `if (typeof ${variable} !== "symbol" && ${variable} !== undefined) ${ctx.loopRound} = ${variable};`
      : '',
    written.definition,
    `if (typeof ${variable} === "symbol") {`,
    timeoutCode,
    eventCode && '} else {',
    eventCode,
    '}',
  ]
  return lines.filter((line) => line !== '').join('\n')
}

export const generateWaitForEvent = plainContainer(generateHeldWaitForEvent)

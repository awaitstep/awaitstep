import { maxLoopIterations, type WorkflowIR, type WorkflowNode } from '@awaitstep/ir'
import {
  LOOP_COUNTER_VAR,
  LOOP_EXIT_VAR,
  LOOP_RESULTS_VAR,
  LOOP_ROUND_VAR,
  LOOP_TURNS_VAR,
  blockChain,
  childContext,
  containerArms,
  holdText,
  indentHeld,
  loopBindings,
  moduleInputReads,
  stepLabel,
  type GenerateMode,
  type GenerationContext,
} from '../internal.js'
import { collectChain } from './branch.js'
import { nodeYieldsValue } from '../export-plan.js'
// STEP_CALL_RE is non-global: `.test` on a global regex advances `lastIndex`,
// so a second loop in the same workflow could see no step calls at all.
import { prepareContainerContext, STEP_CALL_RE } from './container-utils.js'
import { plainContainer } from '../held-code.js'

// Pre-compiled regex for step name suffixing (hot path in large workflows):
// every step primitive's name, a wait's through `waitForEventOrTimeout` too.
const STEP_NAME_RE =
  /(flow\.(?:step|sleep|sleepUntil|waitForEvent|awaitWorkflow)\(|waitForEventOrTimeout\(flow, )"([^"]+)"/g

function suffixStepNames(code: string, counterVar: string): string {
  return code.replace(STEP_NAME_RE, (_, call, name) => `${call}\`${name} [\${${counterVar}}]\``)
}

/** Takes and returns held code (`holdText`). */
export function generateHeldLoop(
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
  generateNode: (node: WorkflowNode, ir: WorkflowIR, ctx?: GenerationContext) => string,
  mode: GenerateMode = 'workflow',
): string {
  const containers = prepareContainerContext(ir)

  const bodyEdge = ir.edges.find((e) => e.source === node.id && e.label === 'body')
  const bodyChain = bodyEdge
    ? collectChain(
        bodyEdge.target,
        containers.adj,
        containers.inDegree,
        containers.nodeMap,
        containers.edgeLabels,
        containers.afterOf,
      )
    : []

  const loopType = node.data.loopType as string
  // One counter name for every loop: a step's name carries this loop's round
  // only. That holds because validation refuses a loop anywhere inside
  // another's body (`validateLoopAndBreakNodes`); allowing nested loops would
  // need a counter per depth and every enclosing round in each step's name.
  const counterVar = LOOP_COUNTER_VAR
  const itemVar = String(node.data.itemVar ?? 'item')
  const arms = containerArms(ir)
  const underLoop = ir.nodes.filter((candidate) =>
    blockChain(arms, candidate.id).some((block) => block.owner === node.id),
  )

  // A loop nothing reads builds no list: it would be kept for nobody.
  const usesOutput =
    nodeYieldsValue(ir, node, arms) &&
    (mode === 'script' || (ctx.isOutputConsumed?.(node.id) ?? true))

  // A body step is a module: it reads the item and the index as `inputs`.
  // With a list to build, every node in the body that gives a value makes it
  // the round's (see `withRoundValue`), so the list has one entry per round.
  const exitUse = { used: false }
  const bodyCtx: GenerationContext = {
    ...childContext(
      { ...ctx, loopRound: usesOutput ? LOOP_ROUND_VAR : undefined },
      loopBindings(node),
    ),
    loopExit: { leave: 'break;', flag: LOOP_EXIT_VAR, setsFlag: false, use: exitUse },
  }
  const generatedBody = bodyChain.map((child) => generateNode(child, ir, bodyCtx)).join('\n')
  // An Exit in a parallel's arm sets the round's stop flag: declare it once per round.
  const rawBody = exitUse.used ? `let ${LOOP_EXIT_VAR} = false;\n${generatedBody}` : generatedBody

  // A body with a step, sleep or wait runs as plain code with those as steps
  // of their own, named per round: never inside another step. Their names
  // then carry the iteration index, which is also emitted when a body module reads it.
  const needsStepCounter = mode === 'workflow' && STEP_CALL_RE.test(rawBody)
  const readsIndex = underLoop.some((candidate) => {
    if (candidate.type !== 'step') return false
    const reads = moduleInputReads(String(candidate.data.code ?? ''))
    return reads.all || reads.names.has('index')
  })
  // A field's `{{inputs.index}}` reads it too: in the body where a built-in node stands, and in
  // what a template node's call hands it. Either way the body's own text names the counter.
  const namesCounter = new RegExp(`\\b${counterVar}\\b`).test(rawBody)
  const needsCounter = needsStepCounter || readsIndex || namesCounter
  const suffixed = needsStepCounter ? suffixStepNames(rawBody, counterVar) : rawBody
  // The round's value is pushed in `finally`, so the round that hit a Break counts too.
  const roundBody = usesOutput
    ? `let ${LOOP_ROUND_VAR} = null;\ntry {\n${indentHeld(suffixed, 2)}\n} finally {\n  ${LOOP_RESULTS_VAR}.push(${LOOP_ROUND_VAR});\n}`
    : suffixed
  const indentedBody = indentHeld(roundBody, 4)
  const hasBody = indentedBody.trim().length > 0

  const loopLines: string[] = []

  switch (loopType) {
    case 'forEach': {
      const collection = holdText(String(node.data.collection ?? '[]'))
      // forEach already provides the item via destructuring. Only when the
      // body has step.METHOD calls, or a module reads `inputs.index`, do we
      // also need an iteration index — and then we get it from .entries()
      // inline, not from a separate counter declaration.
      if (needsCounter) {
        loopLines.push(`  for (const [${counterVar}, ${itemVar}] of (${collection}).entries()) {`)
      } else {
        loopLines.push(`  for (const ${itemVar} of ${collection}) {`)
      }
      if (hasBody) loopLines.push(indentedBody)
      loopLines.push('  }')
      break
    }
    case 'while': {
      const condition = holdText(String(node.data.condition ?? '').trim())
      const whileExpr = condition || 'true'
      const most = maxLoopIterations(node.data)
      // While loops have no inherent index. Only emit the counter when
      // it's actually used: to suffix step names, or read by a module.
      if (needsCounter) loopLines.push(`  let ${counterVar} = 0;`)
      // Nothing else ends a loop whose condition never turns false. A `for`
      // keeps the count to itself, so two loops side by side do not clash.
      // Named as the error a workflow's engine does not retry: a retry would
      // go round all those times again.
      loopLines.push(`  for (let ${LOOP_TURNS_VAR} = 1; ${whileExpr}; ${LOOP_TURNS_VAR}++) {`)
      loopLines.push(
        `    if (${LOOP_TURNS_VAR} > ${most}) throw Object.assign(new Error(${JSON.stringify(
          `Loop "${node.name}" stopped after ${most} iterations. Its condition never became false; raise Most Iterations if it needs more.`,
        )}), { name: "NonRetryableError" });`,
      )
      if (hasBody) loopLines.push(indentedBody)
      if (needsCounter) loopLines.push(`    ${counterVar}++;`)
      loopLines.push('  }')
      break
    }
    case 'times': {
      const count = (node.data.count as number) ?? 5
      // The counter IS the loop iterator — always emitted.
      loopLines.push(`  for (let ${counterVar} = 0; ${counterVar} < ${count}; ${counterVar}++) {`)
      if (hasBody) loopLines.push(indentedBody)
      loopLines.push('  }')
      break
    }
    default:
      loopLines.push(`  // Unknown loop type: ${loopType}`)
  }

  const opening = usesOutput ? `  const ${LOOP_RESULTS_VAR} = [];\n` : ''
  const closing = usesOutput ? `\n  return ${LOOP_RESULTS_VAR};` : ''
  const body = `{\n${opening}${loopLines.join('\n')}${closing}\n}`
  const prefix = usesOutput ? `const ${ctx.varName(node.id)} = ` : ''

  if (mode === 'script') {
    // A function has no steps: the loop is plain code. With a value, an IIFE
    // scopes the list and hands it to a `const X = ...` the export pass can see.
    // Without one, a block keeps a `while` loop's counter to itself, so two
    // loops side by side, or inline code after one, don't redeclare it.
    if (usesOutput) return `${prefix}await (async () => ${body})();`
    return body
  }
  // Plain code, reported to the run as one block: a step, sleep or wait in the
  // body is a step of its own. Never one step around the loop: a run resumed
  // after a sleep would get that step's record back without running the body,
  // and what its inline code set outside it (`total += …`, `list.push(…)`)
  // would be lost. Inline code runs again on a resume, as it does anywhere.
  return `${prefix}await flow.block("${stepLabel(node)}", async () => ${body});`
}

export const generateLoop = plainContainer(generateHeldLoop)

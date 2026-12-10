import { maxLoopIterations, type WorkflowIR, type WorkflowNode } from '@awaitstep/ir'
import {
  LOOP_COUNTER_VAR,
  blockChain,
  childContext,
  containerArms,
  loopBindings,
  moduleInputReads,
  stepLabel,
  type GenerateMode,
  type GenerationContext,
} from '../internal.js'
import { collectChain } from './branch.js'
import { enterLoop, exitLoop } from './break.js'
import { nodeYieldsValue } from '../export-plan.js'
// STEP_CALL_RE is non-global: `.test` on a global regex advances `lastIndex`,
// so a second loop in the same workflow could see no step calls at all.
import { prepareContainerContext, indentCode, STEP_CALL_RE } from './container-utils.js'

/** A `while` loop's own count of its turns, in generated code. */
const LOOP_TURNS_VAR = '_loop_turns'
/** The loop's value: one entry per round. */
const RESULTS_VAR = '_results'
/** The value of the round under way: the last one a node in the body gave, or null. */
const ROUND_VAR = '_round'

// Pre-compiled regex for step name suffixing (hot path in large workflows):
// every step primitive's name, a wait's through `waitForEventOrTimeout` too.
const STEP_NAME_RE =
  /(flow\.(?:step|sleep|sleepUntil|waitForEvent)\(|waitForEventOrTimeout\(flow, )"([^"]+)"/g

function suffixStepNames(code: string, counterVar: string): string {
  return code.replace(STEP_NAME_RE, (_, call, name) => `${call}\`${name} [\${${counterVar}}]\``)
}

export function generateLoop(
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

  // In a workflow, a loop nothing reads builds no list: a loop of inline code
  // is one step, and its list would be stored for nobody.
  const usesOutput =
    nodeYieldsValue(ir, node, arms) &&
    (mode === 'script' || (ctx.isOutputConsumed?.(node.id) ?? true))

  // A body step is a module: it reads the item and the index as `inputs`.
  // With a list to build, every node in the body that gives a value makes it
  // the round's (see `withRoundValue`), so the list has one entry per round.
  const bodyCtx: GenerationContext = {
    ...childContext(ctx, loopBindings(node)),
    loopRound: usesOutput ? ROUND_VAR : undefined,
  }
  enterLoop()
  const rawBody = bodyChain.map((child) => generateNode(child, ir, bodyCtx)).join('\n')
  exitLoop()

  // A body with a step, sleep or wait runs as plain code with those as steps
  // of their own, named per round: never inside another step. Their names
  // then carry the iteration index, which is also emitted when a body module reads it.
  const needsStepCounter = mode === 'workflow' && STEP_CALL_RE.test(rawBody)
  const readsIndex = underLoop.some((candidate) => {
    if (candidate.type !== 'step') return false
    const reads = moduleInputReads(String(candidate.data.code ?? ''))
    return reads.all || reads.names.has('index')
  })
  const needsCounter = needsStepCounter || readsIndex
  const suffixed = needsStepCounter ? suffixStepNames(rawBody, counterVar) : rawBody
  // The round's value is pushed in `finally`, so the round that hit a Break counts too.
  const roundBody = usesOutput
    ? `let ${ROUND_VAR} = null;\ntry {\n${indentCode(suffixed, 2)}\n} finally {\n  ${RESULTS_VAR}.push(${ROUND_VAR});\n}`
    : suffixed
  const indentedBody = indentCode(roundBody, 4)
  const hasBody = indentedBody.trim().length > 0

  const loopLines: string[] = []

  switch (loopType) {
    case 'forEach': {
      const collection = String(node.data.collection ?? '[]')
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
      const condition = String(node.data.condition ?? '').trim()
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

  const opening = usesOutput ? `  const ${RESULTS_VAR} = [];\n` : ''
  const closing = usesOutput ? `\n  return ${RESULTS_VAR};` : ''
  const body = `{\n${opening}${loopLines.join('\n')}${closing}\n}`
  const prefix = usesOutput ? `const ${ctx.varName(node.id)} = ` : ''

  if (mode === 'script') {
    // A function has no steps: the loop is plain code. With a value, an IIFE
    // scopes the list and hands it to a `const X = ...` the export pass can see.
    if (usesOutput) return `${prefix}await (async () => ${body})();`
    return loopLines.map((l) => l.replace(/^ {2}/, '')).join('\n')
  }
  // Steps, sleeps or waits in the body: plain code around them, reported to
  // the run as one block. Inline code only: one step keeps the whole loop,
  // its list of values included.
  if (needsStepCounter)
    return `${prefix}await flow.block("${stepLabel(node)}", async () => ${body});`
  return `${prefix}await flow.step("${stepLabel(node)}", async (ctx) => ${body});`
}

import {
  awaitstepCallTargets,
  callInputProblems,
  callInputValues,
  inputsACallFills,
  missingCallInputs,
  type ArtifactIR,
  type CallInputProblem,
  type HttpMethod,
  type TriggerInput,
} from '@awaitstep/ir'
import type { DatabaseAdapter } from '@awaitstep/db'
import type { UnreachableCall } from './call-reach.js'

/** What a target's Trigger node says it takes, as a row reads it from SQL. */
interface TargetTrigger {
  kind: 'workflow' | 'script'
  inputs: unknown[] | null
  method: string | null
}

/**
 * The inputs a call to the target fills, from its Trigger node as saved: the
 * row's JSON is the stored version's, which a save validated.
 */
export function callTargetInputsOf(row: TargetTrigger): TriggerInput[] {
  return inputsACallFills(
    row.kind,
    row.inputs as TriggerInput[] | null,
    row.method as HttpMethod | null,
  )
}

/** "email", or "email" and "seats", or "a", "b" and "c". */
function quotedList(names: readonly string[]): string {
  const quoted = names.map((name) => `"${name}"`)
  return quoted.length < 2
    ? (quoted[0] ?? '')
    : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`
}

/** Said of a call that leaves out inputs the target needs. */
export function missingInputsMessage(target: string, names: readonly string[]): string {
  return `${target} needs ${quotedList(names)}, which this call leaves out.`
}

function inputProblemMessage(target: string, problem: CallInputProblem): string {
  switch (problem.kind) {
    case 'missing':
      return missingInputsMessage(target, [problem.name])
    case 'unknown':
      return `${target} takes no input "${problem.name}".`
    case 'invalid':
      return `${target}’s input "${problem.name}": ${problem.message}.`
  }
}

/**
 * What a save says of the calls set as a form, against what each picked
 * target's current version takes: inputs left out, names it doesn't take,
 * and literals its rules refuse. A call written as code, or to a target that
 * declares nothing, is not judged. One statement, and none when no call is
 * set as a form.
 */
export async function callInputWarnings(
  db: Pick<DatabaseAdapter, 'listCallTargetInputs'>,
  workflowId: string,
  organizationId: string,
  ir: Pick<ArtifactIR, 'nodes'>,
): Promise<UnreachableCall[]> {
  const nodes = new Map(ir.nodes.map((node) => [node.id, node]))
  const calls = awaitstepCallTargets(ir).flatMap((call) => {
    const node = nodes.get(call.nodeId)!
    const values = callInputValues(node)
    return values ? [{ ...call, node, values }] : []
  })
  if (calls.length === 0) return []
  const rows = await db.listCallTargetInputs(
    workflowId,
    organizationId,
    calls.map((call) => call.target),
  )
  // Read once per target: every call to it is judged against the same input objects, so each
  // input's rules (its patterns compiled) are built once per save, however many calls name it.
  const byId = new Map(rows.map((row) => [row.id, { row, declared: callTargetInputsOf(row) }]))
  return calls.flatMap(({ node, target, values }) => {
    const found = byId.get(target)
    if (!found) return []
    const { row, declared } = found
    // A target of the other kind is said as that, by the reach check.
    if ((row.kind === 'workflow') !== (node.type === 'sub_workflow')) return []
    if (declared.length === 0) return []
    return callInputProblems(values, declared).map((problem) => ({
      nodeId: node.id,
      nodeName: node.name,
      message: inputProblemMessage(row.name, problem),
    }))
  })
}

/**
 * The inputs a call set as a form leaves out that the target's live version
 * requires, from the row a deploy resolved it with. Empty for a call written
 * as code, or a target whose live version declares none. No value is checked
 * against its rules here: a deploy refuses only what is left out.
 */
export function missingLiveInputs(
  node: { type: string; data: Readonly<Record<string, unknown>> },
  row: { kind: 'workflow' | 'script'; liveInputs: unknown[] | null; liveMethod: string | null },
): string[] {
  const values = callInputValues(node)
  if (!values) return []
  const declared = callTargetInputsOf({
    kind: row.kind,
    inputs: row.liveInputs,
    method: row.liveMethod,
  })
  return missingCallInputs(values, declared)
}

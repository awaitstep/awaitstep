import { WAIT_ARM_FIELDS, type WorkflowIR } from '@awaitstep/ir'
import { blockChain, containerArms, isExportedName, type ArmBlock } from './internal.js'
import { moduleInputReads } from '../module-inputs.js'

export interface OutputConsumption {
  /**
   * True when the node's output must be stored: its name carries the
   * EXPORT_ marker, or any other node references its variable name as a whole identifier in node data — code,
   * expressions, conditions, inputs. Identifier-token matching over node
   * data is the same contract module `inputs` filtering uses: dynamic
   * access the generator cannot see is out of scope by design, and false
   * positives only keep a value that lean emission would have dropped.
   */
  isConsumed(nodeId: string): boolean
}

const IDENTIFIER_RE = /[A-Za-z_$][A-Za-z0-9_$]*/g

// A wait names its arms' first nodes by id: a node id, not a read of that node's value.
const ARM_ID_FIELDS: ReadonlySet<string> = new Set(Object.values(WAIT_ARM_FIELDS))
function withoutArmIds(data: Record<string, unknown>) {
  return function (this: unknown, key: string, value: unknown): unknown {
    return this === data && ARM_ID_FIELDS.has(key) ? undefined : value
  }
}

export function buildOutputConsumption(
  ir: WorkflowIR,
  varNameFor: (nodeId: string) => string,
  _upstream?: Map<string, string[]>,
): OutputConsumption {
  // One identifier-token set per node, built once: isConsumed becomes a set
  // lookup per other node instead of a regex scan of its full data text.
  const nodeTokens = new Map(
    ir.nodes.map((n) => [
      n.id,
      new Set(
        JSON.stringify(
          n.data,
          n.type === 'wait_for_event' ? withoutArmIds(n.data) : undefined,
        ).match(IDENTIFIER_RE) ?? [],
      ),
    ]),
  )
  const nameById = new Map(ir.nodes.map((n) => [n.id, n.name]))
  // A module that reads `inputs` whole receives every name its call site can
  // bind, so each of those is read though its code never names one. Where paths
  // meet, the call site binds what any path gave (a join passes each path's
  // own), so everything upstream of such a reader counts as read: a few values
  // more than needed are kept, and none it is handed is ever left undeclared.
  const wholeRead = upstreamOfWholeReaders(ir)
  const known = new Map<string, boolean>()
  return {
    isConsumed(nodeId: string): boolean {
      let consumed = known.get(nodeId)
      if (consumed === undefined) known.set(nodeId, (consumed = readsOf(nodeId)))
      return consumed
    },
  }

  function readsOf(nodeId: string): boolean {
    const name = nameById.get(nodeId)
    if (name !== undefined && isExportedName(name)) return true
    const varName = varNameFor(nodeId)
    for (const [otherId, tokens] of nodeTokens) {
      if (otherId === nodeId) continue
      if (tokens.has(varName)) return true
    }
    return wholeRead.has(nodeId)
  }
}

// Paths whose values a node after them can still be handed: a branch's and a wait's, passed on
// where the paths meet. A try/catch's, a parallel's and a loop body's stay inside.
const PASSES_VALUES_OUT: ReadonlySet<string> = new Set(['branch', 'wait_for_event'])

/**
 * The nodes whose value a step reading `inputs` whole may be handed: upstream
 * of it, not a container it runs inside, and not inside a try/catch, parallel
 * or loop path it is outside of. Any path counts, not only the first one, as a
 * join hands each path's own values.
 */
function upstreamOfWholeReaders(ir: WorkflowIR): Set<string> {
  const parents = new Map<string, string[]>()
  for (const edge of ir.edges) {
    const list = parents.get(edge.target)
    if (list) list.push(edge.source)
    else parents.set(edge.target, [edge.source])
  }
  const typeOf = new Map(ir.nodes.map((node) => [node.id, node.type]))
  const arms = containerArms(ir)
  const blockKey = (block: ArmBlock) => `${block.owner}\u0000${block.arm}`
  const read = new Set<string>()
  for (const reader of ir.nodes) {
    const code = reader.data.code
    if (typeof code !== 'string' || !moduleInputReads(code).all) continue
    const readerChain = blockChain(arms, reader.id)
    const around = new Set(readerChain.map((block) => block.owner))
    const inside = new Set(readerChain.map(blockKey))
    const reaches = (id: string): boolean =>
      !around.has(id) &&
      blockChain(arms, id).every(
        (block) =>
          inside.has(blockKey(block)) || PASSES_VALUES_OUT.has(typeOf.get(block.owner) ?? ''),
      )
    const seen = new Set<string>()
    const todo = [reader.id]
    for (let id = todo.pop(); id !== undefined; id = todo.pop()) {
      for (const parent of parents.get(id) ?? []) {
        if (seen.has(parent)) continue
        seen.add(parent)
        todo.push(parent)
        if (reaches(parent)) read.add(parent)
      }
    }
  }
  return read
}

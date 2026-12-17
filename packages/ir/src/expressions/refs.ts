import { scanExpressions, type ExpressionAST, type ExpressionSegment } from './parse.js'

/**
 * Identifiers that are runtime-provided (not node IDs) and should bypass
 * the upstream/exists checks in {@link validateExpressionRefs}:
 *
 * - `event` — the parameter to `WorkflowEntrypoint.run(event, step)` (workflow)
 *   and `runGraph(env, event)` (script). Used as `{{event.payload.X}}`.
 * - `env`   — the environment binding object. Used as `{{env.MY_VAR}}`; the
 *   codegen has dedicated env-var scanning for this prefix.
 * - `trigger` — alias used in some docs/examples for the trigger payload.
 * - `inputs` — what the node is handed: `{{inputs.name}}` is the value `name`
 *   holds where the node runs, as a step's code reads `inputs.name`
 *   ({@link inputsRead}). It has checks of its own.
 */
export const RESERVED_EXPRESSION_REFS = new Set(['event', 'env', 'trigger', 'inputs'])

/** The ref that reads a value by the name it has where the node runs. */
export const INPUTS_REF = 'inputs'

const INPUT_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/**
 * What `{{inputs.name.path}}` reads: the value called `name` (an earlier step's variable name, a name
 * an earlier inline step declares, or one its container binds: `item`, `index`, `error`) and the path
 * into it. Null for any other expression. An `inputs` with no name after it, or with something no
 * value can be called, reads nothing: `name` is null then.
 */
export function inputsRead(
  ast: ExpressionAST,
): { name: string | null; segments: ExpressionSegment[] } | null {
  if (ast.ref !== INPUTS_REF) return null
  const [first, ...segments] = ast.segments
  const name = first?.kind === 'prop' ? first.name : first?.kind === 'key' ? first.value : null
  return name !== null && INPUT_NAME.test(name) ? { name, segments } : { name: null, segments: [] }
}

/** Any set of node ids: only membership is asked. */
export type NodeIdSet = Pick<ReadonlySet<string>, 'has'>

/**
 * Why something a scope does not hold is not there: only some of the paths to the node have it
 * (`path` names the node one path without it arrives from), the node named holds no value, or its
 * value is out of reach (it runs on another path, or inside a block that has ended).
 */
export type ScopeGap =
  { kind: 'some-paths'; path: string } | { kind: 'no-value' } | { kind: 'out-of-reach' }

/** A scope that can say why it does not hold something; one that cannot is read as "runs later". */
export interface ScopedNames extends NodeIdSet {
  gap?(key: string): ScopeGap | undefined
}

export interface ExpressionValidationError {
  expression: string
  nodeId: string
  message: string
  /**
   * What is wrong with the ref: the node itself, no such node, one that runs later, one whose value
   * is not in scope where this node runs (`ScopeGap`), an `inputs` with no name after it, an
   * `inputs` name nothing gives the node, or one only some paths to the node set.
   */
  kind:
    | 'self'
    | 'missing'
    | 'downstream'
    | 'some-paths'
    | 'no-value'
    | 'out-of-reach'
    | 'no-input-name'
    | 'no-input'
    | 'input-some-paths'
  /** For a `some-paths` kind: the node a path without the value arrives from. */
  path?: string
  /** The ref as written (`fetch_user`). */
  ref: string
  /** Where the expression starts in the input. */
  start: number
}

/**
 * The node an expression ref names: a node id, else a node's variable name
 * (`sample_step`, the name a step's code reads as `inputs.sample_step`),
 * looked up in `idByName`. An id wins over a name. Unknown refs come back
 * as written.
 */
export function expressionRefNodeId(
  ref: string,
  allNodeIds: NodeIdSet,
  idByName?: ReadonlyMap<string, string>,
): string {
  if (allNodeIds.has(ref)) return ref
  return idByName?.get(ref) ?? ref
}

/**
 * Validate that every expression reads something in scope where the node runs: `upstreamNodeIds`
 * holds the nodes whose value is there on every path, `inputNames` the names. Either says why it
 * lacks one when it can (`ScopedNames.gap`). A ref may be a node id or, given `idByName`, a node's
 * variable name.
 */
export function validateExpressionRefs(
  input: string,
  currentNodeId: string,
  upstreamNodeIds: ScopedNames,
  allNodeIds: NodeIdSet,
  idByName?: ReadonlyMap<string, string>,
  /** The names `{{inputs.name}}` may read at the node; when not given, any name passes. */
  inputNames?: ScopedNames,
  /** Stop after this many errors: a caller that reports a few need not judge every read. */
  limit = Infinity,
): ExpressionValidationError[] {
  const errors: ExpressionValidationError[] = []
  const expressions = scanExpressions(input).map(({ raw, start, ast }) => ({
    raw,
    start,
    nodeId: ast.ref,
    inputs: inputsRead(ast),
  }))

  for (const parsed of expressions) {
    if (errors.length >= limit) break
    if (parsed.inputs) {
      const { name } = parsed.inputs
      if (name === null || (inputNames && !inputNames.has(name))) {
        const gap = name === null ? undefined : inputNames?.gap?.(name)
        errors.push({
          expression: parsed.raw,
          nodeId: currentNodeId,
          message:
            name === null
              ? 'Expression reads "inputs" without naming a value'
              : `Expression reads an input "${name}" the node is not given`,
          kind:
            name === null
              ? 'no-input-name'
              : gap?.kind === 'some-paths'
                ? 'input-some-paths'
                : 'no-input',
          ...(gap?.kind === 'some-paths' && { path: gap.path }),
          ref: name ?? INPUTS_REF,
          start: parsed.start,
        })
      }
      continue
    }
    if (RESERVED_EXPRESSION_REFS.has(parsed.nodeId)) continue
    const expr = { ...parsed, nodeId: expressionRefNodeId(parsed.nodeId, allNodeIds, idByName) }
    if (expr.nodeId === currentNodeId) {
      errors.push({
        expression: expr.raw,
        nodeId: expr.nodeId,
        message: `Expression references the current node "${parsed.nodeId}"`,
        kind: 'self',
        ref: parsed.nodeId,
        start: parsed.start,
      })
    } else if (!allNodeIds.has(expr.nodeId)) {
      errors.push({
        expression: expr.raw,
        nodeId: expr.nodeId,
        message: `Expression references nonexistent node "${parsed.nodeId}"`,
        kind: 'missing',
        ref: parsed.nodeId,
        start: parsed.start,
      })
    } else if (!upstreamNodeIds.has(expr.nodeId)) {
      const gap = upstreamNodeIds.gap?.(expr.nodeId)
      errors.push({
        expression: expr.raw,
        nodeId: expr.nodeId,
        message: gap
          ? `Expression references node "${parsed.nodeId}" whose value is not in scope`
          : `Expression references downstream node "${parsed.nodeId}"`,
        kind: gap?.kind ?? 'downstream',
        ...(gap?.kind === 'some-paths' && { path: gap.path }),
        ref: parsed.nodeId,
        start: parsed.start,
      })
    }
  }

  return errors
}

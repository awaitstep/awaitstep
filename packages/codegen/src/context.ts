import { buildVarNameMap, sanitizeIdentifier } from './sanitize.js'
import type { GeneratedFile } from './types.js'
import { GenerateInputError } from './errors.js'
import {
  GENERATES_TOO_MUCH,
  MAX_GENERATED_BYTES,
  MAX_REPEATED_NODES,
  MAX_WRITTEN_BYTES,
  REPEATED_TOO_MUCH,
} from './generation-limits.js'

/**
 * Per-generation state threaded through code generators. Replaces the old
 * module-global var-name map so concurrent and nested generations can never
 * observe each other's state.
 */
export interface GenerationContext {
  /** JavaScript variable name for a node's step result. */
  varName(nodeId: string): string
  /**
   * When true, code-bearing generators emit standalone module files via
   * {@link addFile} and return an import-calling snippet; when false they
   * inline user code (the legacy single-file shape).
   */
  readonly emitModules: boolean
  /** Module files collected during this generation (empty unless emitModules). */
  readonly files: GeneratedFile[]
  addFile(file: GeneratedFile): void
  /**
   * Variable names of nodes topologically upstream of the given node — the
   * exact set an extracted module receives as `inputs`.
   */
  upstreamVars(nodeId: string): string[]
  /**
   * Whether the node's step output is consumed anywhere the generator can
   * see (downstream references, exports). Absent — or returning true — means
   * the output must be stored; generators may only lean a step's return
   * when this explicitly answers false. Emitters set it for nodes where the
   * analysis is sound (top-level steps); container children must always
   * store, since container glue references their vars invisibly.
   */
  isOutputConsumed?(nodeId: string): boolean
  /**
   * Counts one node written out, and throws once the generation has written
   * {@link MAX_REPEATED_NODES} more than the graph holds: a backstop, as every
   * node is written once.
   */
  countEmitted?(): void
  /**
   * Counts the code a node was written as, what runs inside it included, and throws past
   * {@link MAX_GENERATED_BYTES} for the node or {@link MAX_WRITTEN_BYTES} for the generation.
   */
  countWritten?(code: string): void
  /** True inside a container's arm: the node is emitted in a block, not at the top level. */
  readonly inContainer?: boolean
  /**
   * What the enclosing container binds for its children, as `inputs` key →
   * expression at the call site: a loop's item and index, a catch arm's error.
   */
  readonly blockInputs?: Readonly<Record<string, string>>
  /**
   * Inside a loop's body: the variable that holds the round's value. Every
   * node in the body that gives a value, at any depth (a branch's arm, a
   * try/catch), assigns it right after its own line, so the round keeps the
   * last value given.
   */
  readonly loopRound?: string
  /**
   * Inside a loop's body: how an Exit leaves the loop from here. In the body
   * itself `leave` is `break;`. A parallel's arm is a function of its own, so
   * there `leave` sets `flag` (declared once per round) and ends the arm, and
   * the parallel leaves the loop once all its arms have settled. In a join's
   * function (see `joinFunction`) `leave` is `return;`, and the arm's call
   * leaves the loop.
   */
  readonly loopExit?: LoopExit
}

export interface LoopExit {
  /** The statement that leaves the loop from this point. */
  readonly leave: string
  /** The round's stop flag, set from inside a parallel's arm. */
  readonly flag: string
  /** True in a parallel's arm, where `leave` sets the flag. */
  readonly setsFlag: boolean
  /**
   * Set once the generated code in this scope reads or sets the flag: by an
   * Exit that sets it, or by a parallel that checks it after its arms. The
   * loop declares the flag only then; never found by searching the code,
   * which holds the user's own inline code too.
   */
  readonly use: { used: boolean }
}

export interface GenerationContextOptions {
  emitModules?: boolean
  /** nodeId → upstream var names, provided by the emitter from its topo order. */
  upstream?: Map<string, string[]>
  isOutputConsumed?(nodeId: string): boolean
}

/**
 * Pure derivation of the node-id → variable-name map (variable names come
 * from node display names, deduplicated). Exposed separately so non-codegen
 * consumers (e.g. editor type-definition generation) can reuse the exact
 * naming scheme without constructing a context.
 */
export function computeVarNames(nodes: { id: string; name: string }[]): Map<string, string> {
  return buildVarNameMap(nodes)
}

/**
 * The context a container hands its children: the same var names and file
 * sink, the container's bindings added to `inputs`, and no leaning — the
 * container's glue (a loop's value capture, a parallel's results) reads the
 * children's vars outside anything the consumption scan can see.
 */
export function childContext(
  ctx: GenerationContext,
  blockInputs: Readonly<Record<string, string>> = {},
): GenerationContext {
  return {
    ...ctx,
    inContainer: true,
    blockInputs: { ...ctx.blockInputs, ...blockInputs },
    isOutputConsumed: () => true,
  }
}

export function createGenerationContext(
  nodes: { id: string; name: string }[],
  options?: GenerationContextOptions,
): GenerationContext {
  const names = computeVarNames(nodes)
  const files: GeneratedFile[] = []
  const upstream = options?.upstream
  let emitted = 0
  const budget = nodes.length + MAX_REPEATED_NODES
  let written = 0
  const countWritten = (code: string): void => {
    written += code.length
    if (code.length > MAX_GENERATED_BYTES || written > MAX_WRITTEN_BYTES) {
      throw new GenerateInputError(GENERATES_TOO_MUCH)
    }
  }
  return {
    countEmitted(): void {
      if (++emitted > budget) throw new GenerateInputError(REPEATED_TOO_MUCH)
    },
    countWritten,
    varName(nodeId: string): string {
      // Truthiness (not just nullish) check for exact parity with the old
      // global-map fallback: an empty mapped name falls back to the id.
      const name = names.get(nodeId)
      return name ? name : sanitizeIdentifier(nodeId)
    },
    emitModules: options?.emitModules ?? false,
    files,
    addFile(file: GeneratedFile): void {
      // A module is written once per node, its template's whole body included: it counts as
      // what the node writes.
      countWritten(file.source)
      files.push(file)
    },
    upstreamVars(nodeId: string): string[] {
      return upstream?.get(nodeId) ?? []
    },
    ...(options?.isOutputConsumed && { isOutputConsumed: options.isOutputConsumed }),
  }
}

/**
 * Which primitive a manifest entry's label belongs to: a durable one,
 * `inline` for code of the run's body that reports under the label without
 * being a step (`flow.inline`, a pair of `flow.mark`), or `block` for a loop
 * or parallel run as code around steps of its own (`flow.block`).
 */
export type StepKind = 'do' | 'sleep' | 'waitForEvent' | 'inline' | 'block'

/**
 * Maps one workflow node to its generated identity: the durable-step label
 * it emits under and (in bundle mode) the module file carrying its code. One
 * concept reused two ways — per-step run telemetry and SDK step identity.
 */
export interface StepManifestEntry {
  nodeId: string
  /**
   * The node's durable-step label — present only when the node's emitted
   * code actually carries it on a step primitive (sub-workflow nodes emit
   * derived labels instead). Run telemetry joins provider step records back
   * to nodes through it.
   */
  stepName?: string
  /** The primitive the label is attached to; present exactly when stepName is. */
  kind?: StepKind
  /**
   * The key this node's value is returned under from a function's graph
   * (`graph.<exportKey>`); present only for a node that is returned.
   */
  exportKey?: string
  varName: string
  filePath?: string
}

export interface StepManifest {
  irHash: string
  steps: StepManifestEntry[]
}

export { contentHash } from '@awaitstep/ir'

const LOOP_SUFFIX = / \[\d+\]$/
/** A wait for a called workflow is several steps under its label: `<label> [check 3]`, `[wait 3]`, `[failed]`. */
const WAIT_PART_SUFFIX = / \[(?:failed|(?:check|wait) \d+)\]$/
const DERIVED_SEPARATOR = '--'
/** `<name> (<id>)`, optionally with a derived `--<suffix>`: the id is in the brackets. */
const NAMED_LABEL = / \(([A-Za-z0-9_-]+)\)(?:--[A-Za-z0-9_-]+)?$/
/** The occurrence count a provider appends to a step's name (`<label>-1`, `-2`, …). */
const OCCURRENCE_SUFFIX = /-\d+$/

/** A label with the wait part (`[check 3]`) and then the loop iteration dropped. */
function withoutRound(label: string): string {
  return label.replace(WAIT_PART_SUFFIX, '').replace(LOOP_SUFFIX, '')
}

/** A label with the provider's occurrence count dropped, then the wait part and the loop iteration. */
function bareLabel(label: string): string {
  return withoutRound(label.replace(OCCURRENCE_SUFFIX, ''))
}

/**
 * The node id a generated step label was derived from: the id in a named
 * label's `(<id>)` tail, otherwise (an id-only label) the label with the
 * provider's occurrence count (`<id>-1`), a called workflow's wait part
 * (`<id>--await [check 2]`), the loop iteration suffix (`<id> [3]`) and the
 * derived multi-step suffix (`<id>--create`) stripped. Container
 * children run under their bare node id as label, so this is also how
 * consumers attribute labels the manifest does not list.
 */
export function stepLabelBase(label: string): string {
  return derivedBase(bareLabel(label))
}

/**
 * Maps a provider-reported step label back to its node id via the manifest.
 * Handles the label transforms: the provider's occurrence count
 * (`<label>-1`), loop iteration suffixes (`<label> [<i>]`) and derived
 * multi-step labels (`<nodeId>--<suffix>`); the label as reported is tried
 * first, as a node id may itself end in `-<digits>`. An entry with no step
 * name of its own (a wait, a container child) is found by its node id.
 * Returns undefined for labels the manifest can't claim — callers keep the
 * step with no node attribution rather than guessing.
 */
export function resolveStepNode(manifest: StepManifest, label: string): string | undefined {
  for (const candidate of [withoutRound(label), bareLabel(label)]) {
    const byLabel = manifest.steps.find((s) => s.stepName === candidate)
    if (byLabel) return byLabel.nodeId
  }
  // The node id: with the occurrence count dropped, or — for a node id that ends in
  // `-<digits>` and a provider that adds no count — with only the other suffixes dropped.
  for (const base of [stepLabelBase(label), derivedBase(withoutRound(label))]) {
    const byId = manifest.steps.find((s) => s.nodeId === base)
    if (byId) return byId.nodeId
  }
  return undefined
}

function derivedBase(label: string): string {
  const named = NAMED_LABEL.exec(label)
  if (named) return named[1]!
  const sep = label.indexOf(DERIVED_SEPARATOR)
  return sep > 0 ? label.slice(0, sep) : label
}

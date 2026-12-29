import { runsAnotherArtifact } from '@awaitstep/codegen'
import { buildFileManifest, type ArtifactIR, type FileManifest } from '@awaitstep/ir'

/**
 * Where a session's stored manifest keeps the hash of the graph it was built
 * from, beside its project files. No project file has this path: a path never
 * starts with `#`.
 */
const GRAPH_KEY = '#graph'
/** Where it keeps the steps whose calls the session doesn't run, as JSON; absent when it has none. */
const CALLS_KEY = '#calls'
/** Set when the graph it was built from has a Wait for Event step; absent when it has none. */
const WAITS_KEY = '#waits'

/** How many of those steps a session names; the rest are counted. */
const NAMED_CALLS = 3

/** The steps that call another workflow or function in a session that runs neither: the first by name, and how many. */
export interface CallsNotRun {
  steps: string[]
  count: number
}

/** What a graph calls that a session running only its own code leaves out, or null for nothing. */
export function callsNotRunIn(ir: Pick<ArtifactIR, 'nodes'>): CallsNotRun | null {
  const calls = ir.nodes.filter(runsAnotherArtifact)
  if (calls.length === 0) return null
  return { steps: calls.slice(0, NAMED_CALLS).map((node) => node.name), count: calls.length }
}

/** Whether a graph has a Wait for Event step to send an event to. */
export function waitsForEventIn(ir: Pick<ArtifactIR, 'nodes'>): boolean {
  return ir.nodes.some((node) => node.type === 'wait_for_event')
}

/** What a session was built from, as stored: its project files, its graph, the calls it leaves out and whether it waits for events. */
export function sessionManifest(
  files: readonly { path: string; hash: string }[],
  graphHash: string,
  callsNotRun: CallsNotRun | null = null,
  waitsForEvent = false,
): FileManifest {
  const own = new Set([GRAPH_KEY, CALLS_KEY, WAITS_KEY])
  const manifest = buildFileManifest(files.filter((file) => !own.has(file.path)))
  manifest[GRAPH_KEY] = graphHash
  if (callsNotRun) manifest[CALLS_KEY] = JSON.stringify(callsNotRun)
  if (waitsForEvent) manifest[WAITS_KEY] = 'yes'
  return manifest
}

function readCalls(stored: unknown): CallsNotRun | null {
  if (typeof stored !== 'string') return null
  try {
    return JSON.parse(stored) as CallsNotRun
  } catch {
    return null
  }
}

export interface SessionManifest {
  files: FileManifest | null
  graphHash: string | null
  callsNotRun: CallsNotRun | null
  /** False too for a session that predates the note: its version's graph says then. */
  waitsForEvent: boolean
}

const NONE: SessionManifest = {
  files: null,
  graphHash: null,
  callsNotRun: null,
  waitsForEvent: false,
}

/**
 * A stored manifest, taken apart. All null for a session that predates
 * manifests (or holds bad JSON); `graphHash` alone for one that predates it.
 */
export function readSessionManifest(stored: string | null): SessionManifest {
  if (!stored) return NONE
  let parsed: unknown
  try {
    parsed = JSON.parse(stored)
  } catch {
    return NONE
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return NONE
  const {
    [GRAPH_KEY]: graph,
    [CALLS_KEY]: calls,
    [WAITS_KEY]: waits,
    ...files
  } = parsed as Record<string, string>
  return {
    files,
    graphHash: typeof graph === 'string' ? graph : null,
    callsNotRun: readCalls(calls),
    waitsForEvent: waits !== undefined,
  }
}

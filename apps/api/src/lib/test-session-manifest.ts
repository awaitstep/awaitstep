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

/** What a session was built from, as stored: its project files, its graph and the calls it leaves out. */
export function sessionManifest(
  files: readonly { path: string; hash: string }[],
  graphHash: string,
  callsNotRun: CallsNotRun | null = null,
): FileManifest {
  const own = new Set([GRAPH_KEY, CALLS_KEY])
  const manifest = buildFileManifest(files.filter((file) => !own.has(file.path)))
  manifest[GRAPH_KEY] = graphHash
  if (callsNotRun) manifest[CALLS_KEY] = JSON.stringify(callsNotRun)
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
}

const NONE: SessionManifest = { files: null, graphHash: null, callsNotRun: null }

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
  const { [GRAPH_KEY]: graph, [CALLS_KEY]: calls, ...files } = parsed as Record<string, string>
  return {
    files,
    graphHash: typeof graph === 'string' ? graph : null,
    callsNotRun: readCalls(calls),
  }
}

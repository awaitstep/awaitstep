import type { StepManifest } from '@awaitstep/codegen'
import type { DatabaseAdapter } from '@awaitstep/db'
import { parseStepManifest } from './step-manifest.js'

/** A deployed version on one account: what a step manifest belongs to. */
export interface DeployedVersion {
  workflowId: string
  connectionId: string
  versionId: string
  versionNumber: number
}

const KEPT = 500
/** A version with no manifest is looked up again after this long: its deploy may only now be recorded. */
const MISSING_MS = 60_000

/**
 * The step manifest each deployed version went out with, remembered: a version's manifest never changes, and
 * every delivery of its runs' steps needs it to say which node a step is. Per process, so each one reads a
 * version's once.
 */
export function createStepManifestCache() {
  const kept = new Map<string, { manifest: StepManifest | undefined; until: number }>()
  return async function manifestOf(
    db: DatabaseAdapter,
    of: DeployedVersion,
    now = Date.now(),
  ): Promise<StepManifest | undefined> {
    const key = `${of.workflowId}\u0000${of.connectionId}\u0000${of.versionId}`
    const had = kept.get(key)
    if (had && had.until > now) return had.manifest
    const manifest = parseStepManifest(await db.getDeployedSnapshot(of))
    kept.delete(key)
    // The oldest goes first: a Map keeps the order its keys were set in.
    if (kept.size >= KEPT) kept.delete(kept.keys().next().value!)
    kept.set(key, { manifest, until: manifest ? Infinity : now + MISSING_MS })
    return manifest
  }
}

export type StepManifestCache = ReturnType<typeof createStepManifestCache>

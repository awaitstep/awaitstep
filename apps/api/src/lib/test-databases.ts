import type { TestDatabaseNeed, TestDatabaseSupport, TestSessionRunner } from '@awaitstep/codegen'
import { loadArtifact, type ArtifactIR } from '@awaitstep/ir'
import type { DatabaseAdapter, WorkflowScope } from '@awaitstep/db'
import { withItemKind } from './kind-lock.js'
import { foldLibrary } from './library-fold.js'
import { foldProjectFiles, foldProjectHandlers, foldWorkflowRuntime } from './runtime-fold.js'
import { workflowRowOf } from './workflow-row.js'

/** Why a session can't start for these bindings, and the two ways on. */
export function missingTestDatabases(names: readonly string[]): string {
  const listed =
    names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`
  return names.length === 1
    ? `${listed} needs a test database. Set one under Bindings, or test the deployed version.`
    : `${listed} each need a test database. Set them under Bindings, or test the deployed version.`
}

/** A stored one that no longer reads as an address: the server's encryption key changed since. */
function unreadableTestDatabase(name: string): string {
  return `The test database of ${name} can’t be read any more. Set it again under Bindings.`
}

type TestDatabases =
  { ok: true; connections?: Record<string, string> } | { ok: false; error: string }

/** The connection strings a session of this graph needs, or why it can't start without them. */
export async function testDatabasesFor(
  db: Pick<DatabaseAdapter, 'getTestDatabases'>,
  runner: TestSessionRunner,
  workflowId: string,
  ir: unknown,
): Promise<TestDatabases> {
  const support = runner.testDatabases
  const needed = support?.needed(ir).map((need) => need.name) ?? []
  if (!support || needed.length === 0) return { ok: true }
  const stored = await db.getTestDatabases(workflowId)
  const missing = needed.filter((name) => !Object.hasOwn(stored, name))
  if (missing.length > 0) return { ok: false, error: missingTestDatabases(missing) }
  const unreadable = needed.find((name) => support.problem(stored[name]!) !== null)
  if (unreadable) return { ok: false, error: unreadableTestDatabase(unreadable) }
  // Only the graph's own: a leftover of a removed binding is not handed out.
  return { ok: true, connections: Object.fromEntries(needed.map((name) => [name, stored[name]!])) }
}

interface SavedNeeds {
  /** Every binding of the saved workflow that needs one. */
  needed: TestDatabaseNeed[]
  /** Those the graph and its settings don't show: only project files or Library code use them. */
  elsewhere: TestDatabaseNeed[]
}

/**
 * The bindings that need a test database in the workflow as saved: its graph,
 * its files and the Library code it reaches, read without building anything.
 */
export async function savedTestDatabaseNeeds(
  db: DatabaseAdapter,
  support: TestDatabaseSupport,
  workflow: WorkflowScope,
): Promise<SavedNeeds> {
  const none: SavedNeeds = { needed: [], elsewhere: [] }
  if (!workflow.currentVersionId) return none
  const [version, files, row] = await Promise.all([
    db.getWorkflowVersion(workflow.id, workflow.currentVersionId),
    db.listWorkflowFiles(workflow.id),
    workflowRowOf(db, workflow),
  ])
  if (!version || !row) return none
  const loaded = loadArtifact(version.ir)
  if (!loaded.ok) return none
  const graph = foldWorkflowRuntime(withItemKind(loaded.value, row.kind), row)
  const own = foldProjectHandlers(foldProjectFiles(graph, files, { useSnapshot: false }))
  const { ir } = await foldLibrary(db, row, own)
  const needed = support.needed(ir)
  const shown = new Set(support.needed(withoutFiles(graph)).map((need) => need.name))
  return { needed, elsewhere: needed.filter((need) => !shown.has(need.name)) }
}

/** The graph alone: a version can carry its files inside it. */
function withoutFiles(ir: ArtifactIR): ArtifactIR {
  return ir.runtime?.files ? { ...ir, runtime: { ...ir.runtime, files: undefined } } : ir
}

/**
 * The same reason, for the editor to show before Test is pressed. The start
 * itself still decides.
 */
export async function testStartBlock(
  db: DatabaseAdapter,
  runner: TestSessionRunner,
  workflow: WorkflowScope,
): Promise<string | null> {
  if (!runner.testDatabases) return null
  const [{ needed }, set] = await Promise.all([
    savedTestDatabaseNeeds(db, runner.testDatabases, workflow),
    db.listTestDatabaseNames(workflow.id),
  ])
  const missing = needed.map((need) => need.name).filter((name) => !set.includes(name))
  return missing.length > 0 ? missingTestDatabases(missing) : null
}

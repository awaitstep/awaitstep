import type {
  ApiKeyAuth,
  DatabaseAdapter,
  Workflow,
  WorkflowVersion,
  Connection,
  ConnectionFacts,
  ConnectionListRow,
  WorkflowRun,
  WorkflowRunStep,
  WorkflowFile,
  TestSession,
  TestSessionCutoffs,
  TestSessionExpiry,
  ApiKey,
  ApiKeyListItem,
  ApiKeyRecord,
  RevokedApiKey,
  ApiKeyTarget,
  Deployment,
  DeploymentListItem,
  DeploymentConfig,
  EnvVar,
  VariablePlace,
  Project,
  InstalledNode,
  InstalledNodeRow,
  Workspace,
  WorkspaceChip,
  WorkspaceOverview,
  ProjectOverview,
  WorkspaceRunRow,
  RunListRow,
  AuditEventInsert,
  PersonAuditInsert,
  NotificationInsert,
  RunTrigger,
  WorkflowLibraryUses,
  DeploymentLibraryVersion,
  CancelDeploymentOutcome,
} from '@awaitstep/db'
import { STALE_DEPLOY_MS, TERMINAL_RUN_STATUSES } from '@awaitstep/db'
import type {
  GeneratedBundle,
  ProcessLogEntry,
  StartedTestSessionHandle,
  TestScheduleFire,
  TestSessionRunner,
  TestSessionTarget,
  TestDatabaseSupport,
} from '@awaitstep/codegen'
import { createApp, type AppDeps } from '../app.js'
import type { Auth } from '../auth/config.js'
import { rolesOf } from '../lib/scope-records.js'
import { isCallRun } from '@awaitstep/ir'

const store = {
  workflows: new Map<string, Workflow>(),
  versions: new Map<string, WorkflowVersion>(),
  olderNamesKept: new Set<string>(),
  connections: new Map<string, Connection>(),
  runs: new Map<string, WorkflowRun>(),
  /** When each run's tracker last delivered (the tracker's own clock, milliseconds). */
  heardAt: new Map<string, number>(),
  stepsAt: new Map<string, { generation: number; rev: number }>(),
  /** When a control button last set each run's status. */
  controlledAt: new Map<string, number>(),
  /** The live report key by `workflow:connection`. */
  reportKeys: new Map<string, string>(),
  /** Accounts taken from the project: what is live there stays live. */
  droppedConnections: new Set<string>(),
  runSteps: new Map<string, WorkflowRunStep>(),
  files: new Map<string, WorkflowFile>(),
  testSessions: new Map<string, TestSession>(),
  /** Users who can no longer edit where their sessions' workflows sit (the adapter reads roles in SQL). */
  testSessionNonEditors: new Set<string>(),
  deploymentConfigs: new Map<string, DeploymentConfig>(),
  /** Connection strings by workflow, then by binding. */
  testDatabases: new Map<string, Record<string, string>>(),
  apiKeys: new Map<string, ApiKey>(),
  apiKeyProjects: [] as { keyId: string; projectId: string; revokedAt: string | null }[],
  apiKeyWorkspaces: [] as { keyId: string; workspaceId: string; revokedAt: string | null }[],
  deployments: new Map<string, Deployment>(),
  projects: new Map<string, Project>(),
  workspaces: new Map<string, Workspace>(),
  installedNodes: new Map<string, InstalledNode>(),
  envVars: new Map<string, EnvVar>(),
  // Which workspaces (a project's variable) or projects (an organization's) a listed variable reaches.
  envVarReach: new Map<string, Set<string>>(),
  workflowLibraryUses: new Map<string, WorkflowLibraryUses>(),
  /** What each caller's latest save names, as it named them. */
  deploymentLibraryVersions: new Map<string, DeploymentLibraryVersion[]>(),
  auditEvents: [] as AuditEventInsert[],
  personAuditEvents: [] as PersonAuditInsert[],
  notifications: [] as NotificationInsert[],
}

// Scope-set helpers for the API-key mock, mirroring the adapter's join tables.
const liveKeyProjects = (keyId: string) =>
  store.apiKeyProjects.filter((r) => r.keyId === keyId && !r.revokedAt).map((r) => r.projectId)
const liveKeyWorkspaces = (keyId: string) =>
  store.apiKeyWorkspaces.filter((r) => r.keyId === keyId && !r.revokedAt).map((r) => r.workspaceId)
const totalKeyProjects = (keyId: string) => store.apiKeyProjects.filter((r) => r.keyId === keyId)
const totalKeyWorkspaces = (keyId: string) =>
  store.apiKeyWorkspaces.filter((r) => r.keyId === keyId)
// A workspace key's workspaces are all of one project — its home project.
const keyWorkspaceProject = (keyId: string): string | null => {
  const first = totalKeyWorkspaces(keyId)[0]
  return first ? (store.workspaces.get(first.workspaceId)?.projectId ?? null) : null
}
// As the adapter's reads: a key's record never carries its hash, its
// organization, the key that minted it or who did.
const keyRecordOf = (k: ApiKey): ApiKeyRecord => ({
  id: k.id,
  level: k.level,
  name: k.name,
  keyPrefix: k.keyPrefix,
  keySuffix: k.keySuffix,
  permissions: k.permissions,
  expiresAt: k.expiresAt,
  lastUsedAt: k.lastUsedAt,
  revokedAt: k.revokedAt,
  createdAt: k.createdAt,
})
const keyLivesAt = (k: ApiKey, target: ApiKeyTarget): boolean =>
  target.level === 'organization'
    ? k.organizationId === target.organizationId &&
      (k.level === 'organization' || (k.level === 'project' && totalKeyProjects(k.id).length > 1))
    : target.level === 'project'
      ? (k.level === 'project' &&
          totalKeyProjects(k.id).length === 1 &&
          totalKeyProjects(k.id)[0]?.projectId === target.projectId) ||
        (k.level === 'workspace' &&
          totalKeyWorkspaces(k.id).length > 1 &&
          keyWorkspaceProject(k.id) === target.projectId)
      : k.level === 'workspace' &&
        totalKeyWorkspaces(k.id).length === 1 &&
        totalKeyWorkspaces(k.id)[0]?.workspaceId === target.workspaceId
const revokedKeyOf = (k: ApiKey): RevokedApiKey => ({
  ...keyRecordOf(k),
  keyHash: k.keyHash,
  createdBy: k.createdBy,
  source: k.source,
})
const toKeyListItem = (k: ApiKey): ApiKeyListItem => ({
  ...keyRecordOf(k),
  createdByName: null,
  projects: store.apiKeyProjects
    .filter((r) => r.keyId === k.id)
    .map((r) => {
      const p = store.projects.get(r.projectId)
      return {
        projectId: r.projectId,
        projectName: p?.name ?? null,
        projectSlug: p?.slug ?? null,
        revokedAt: r.revokedAt,
      }
    }),
  workspaces: store.apiKeyWorkspaces
    .filter((r) => r.keyId === k.id)
    .map((r) => {
      const w = store.workspaces.get(r.workspaceId)
      return {
        workspace: {
          id: r.workspaceId,
          slug: w?.slug ?? '',
          name: w?.name ?? '',
          colour: w?.colour ?? 'green',
        },
        revokedAt: r.revokedAt,
      }
    }),
})

/** Changes a stored test session row in place, for a test that needs a state no route produces. */
export function patchTestSession(id: string, patch: Partial<TestSession>): void {
  const session = store.testSessions.get(id)
  if (!session) throw new Error(`no test session ${id}`)
  store.testSessions.set(id, { ...session, ...patch })
}

/** A stored test session row as it is now. */
export function getTestSession(id: string): TestSession | undefined {
  return store.testSessions.get(id)
}

/** The user can no longer edit where their sessions' workflows sit. */
export function loseTestSessionEdit(userId: string) {
  store.testSessionNonEditors.add(userId)
}

export function resetStore() {
  store.workflows.clear()
  store.versions.clear()
  store.olderNamesKept.clear()
  store.connections.clear()
  store.runs.clear()
  store.heardAt.clear()
  store.stepsAt.clear()
  store.controlledAt.clear()
  store.reportKeys.clear()
  store.droppedConnections.clear()
  store.runSteps.clear()
  store.files.clear()
  store.testSessions.clear()
  store.testSessionNonEditors.clear()
  store.deploymentConfigs.clear()
  store.testDatabases.clear()
  store.apiKeys.clear()
  store.apiKeyProjects.length = 0
  store.apiKeyWorkspaces.length = 0
  store.deployments.clear()
  store.projects.clear()
  store.workspaces.clear()
  store.installedNodes.clear()
  testOrgRole = 'owner'
  seedTestProject()
  store.envVars.clear()
  store.envVarReach.clear()
  store.workflowLibraryUses.clear()
  store.deploymentLibraryVersions.clear()
  store.auditEvents.length = 0
  store.personAuditEvents.length = 0
  store.notifications.length = 0
}

/** A workflow's place as the failure reads give it. */
function syncPlace(workflowId: string) {
  const wf = store.workflows.get(workflowId)
  const project = wf ? store.projects.get(wf.projectId) : undefined
  const workspace = wf?.workspaceId ? store.workspaces.get(wf.workspaceId) : undefined
  return {
    organizationId: project?.organizationId ?? null,
    orgSlug: project ? 'test-org' : null,
    projectId: project?.id ?? null,
    projectSlug: project?.slug ?? null,
    projectName: project?.name ?? null,
    workspaceId: workspace?.id ?? null,
    workspaceSlug: workspace?.slug ?? null,
    workspaceName: workspace?.name ?? null,
  }
}

/** The call reach rule: the same project, and the same workspace or shared to it. */
function reaches(
  caller: { projectId: string; workspaceId: string },
  wf: { projectId: string; workspaceId: string; sharedAt: string | null },
): boolean {
  return (
    caller.projectId === wf.projectId &&
    (caller.workspaceId === wf.workspaceId || wf.sharedAt !== null)
  )
}

/** A workflow's newest successful deploy on an account: what is live there. */
function newestLive(workflowId: string, connectionId: string) {
  return [...store.deployments.values()]
    .filter(
      (d) =>
        d.workflowId === workflowId && d.connectionId === connectionId && d.status === 'success',
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
}

function now() {
  return new Date().toISOString()
}

// A session whose workflow was deleted keeps its row (the container is still
// running) but belongs to no project any more.
function sessionProject(session: TestSession): string | null {
  return session.workflowId ? (store.workflows.get(session.workflowId)?.projectId ?? null) : null
}

// A session that may still own a container — what the cap counts and what
// the unique index covers.
function isUnfinishedSession(session: TestSession): boolean {
  return session.status === 'starting' || session.status === 'running'
}

// Mirrors the adapter's expiry CASE. Kept in one place here so the mock and
// the real adapter cannot disagree about the same row.
function sessionExpiry(session: TestSession, cutoffs: TestSessionCutoffs): TestSessionExpiry {
  if (!isUnfinishedSession(session)) return null
  if (session.status === 'starting') {
    return session.createdAt <= cutoffs.starting ? 'start-timeout' : null
  }
  if (session.createdAt <= cutoffs.started) return 'lifetime'
  if (session.lastUsedAt <= cutoffs.idle) return 'idle'
  return null
}

function isLiveSession(session: TestSession, cutoffs: TestSessionCutoffs): boolean {
  return isUnfinishedSession(session) && sessionExpiry(session, cutoffs) === null
}

/** Whether a stored variable sits at the place a write is addressed at (the adapter's pin). */
function envVarAtPlace(v: EnvVar, place: VariablePlace): boolean {
  if (v.organizationId !== place.organizationId) return false
  if (place.level === 'organization') return v.projectId === null
  if (place.level === 'project') return v.projectId === place.projectId && v.workspaceId === null
  return v.workspaceId === place.workspaceId
}

/** Whether a project's variable reaches the workspace, or an organization's the project. */
function envVarReaches(v: EnvVar, projectId: string | null, workspaceId?: string | null): boolean {
  if (v.allPlaces) return true
  const listed = store.envVarReach.get(v.id)
  if (v.workspaceId !== null) return true
  if (v.projectId === null) return !!projectId && !!listed?.has(projectId)
  return !workspaceId || !!listed?.has(workspaceId)
}

/** The adapter's `reach` for a row: the listed places that set no value of their own, and the ones that do. */
function envVarReach(v: EnvVar) {
  const rows = [...store.envVars.values()]
  const listed = [...(store.envVarReach.get(v.id) ?? [])]
  const own = (placeId: string) =>
    rows.some((o) =>
      v.projectId === null
        ? o.projectId === placeId && o.workspaceId === null && o.name === v.name
        : o.workspaceId === placeId && o.name === v.name,
    )
  const named = (placeId: string) => {
    const p = v.projectId === null ? store.projects.get(placeId) : store.workspaces.get(placeId)
    return p ? { id: p.id, slug: p.slug, name: p.name } : null
  }
  const everyPlace =
    v.projectId === null
      ? [...store.projects.values()].filter((p) => p.organizationId === v.organizationId)
      : [...store.workspaces.values()].filter((w) => w.projectId === v.projectId)
  return {
    all: v.allPlaces,
    places: listed.filter((id) => !own(id)).flatMap((id) => named(id) ?? []),
    blocked: everyPlace.filter((p) => own(p.id)).map((p) => p.id),
  }
}

/** Takes an account from the test project, as removing it on Connections does. */
export function dropFromProject(connectionId: string): void {
  store.droppedConnections.add(connectionId)
}

/**
 * The rule every "deployed with" read shares: the organization's connection
 * (`named`, else the newest live account) the workflow has a successful
 * deployment with, and that deployment.
 */
function deployedWith(named: string | null, organizationId: string, workflowId: string) {
  const id = named ?? newestLiveAccount(workflowId)
  const connection = id ? store.connections.get(id) : undefined
  if (!id || !connection || connection.organizationId !== organizationId) return null
  const deployed = [...store.deployments.values()].filter(
    (d) => d.workflowId === workflowId && d.connectionId === id && d.status === 'success',
  )
  // Newest last; equal timestamps keep insertion order.
  const newest = deployed.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)
  return newest ? { id, connection, newest } : null
}

/** As the adapter answers a variable: a secret's value is never read. */
function shownEnvVar<T extends EnvVar>(v: T): Omit<T, 'value'> & { value: string | null } {
  return { ...v, value: v.isSecret ? null : v.value }
}

function envVarLevel(v: EnvVar): 'organization' | 'project' | 'workspace' {
  if (v.workspaceId) return 'workspace'
  return v.projectId ? 'project' : 'organization'
}

/** Closest level first, as the adapter ranks them. */
function envVarRank(v: EnvVar): number {
  return v.workspaceId ? 0 : v.projectId ? 1 : 2
}

/** What a unique index raises, as better-sqlite3 reports it: a name already set at the place, a version number taken. */
function uniqueViolation(index = 'env_vars.name'): Error {
  return Object.assign(new Error(`UNIQUE constraint failed: ${index}`), {
    code: 'SQLITE_CONSTRAINT_UNIQUE',
  })
}

export const TEST_USER_ID = 'test-user-1'
export const TEST_ORG_ID = 'test-org-1'
export const TEST_ORG_SLUG = 'test-org'
export const TEST_PROJECT_ID = 'test-project-1'
export const TEST_PROJECT_SLUG = 'test-project'
export const TEST_WORKSPACE_ID = 'test-workspace-1'

/** The test user's role in the test org; `resetStore` puts it back to owner. */
let testOrgRole = 'owner'
export function setTestOrgRole(role: 'owner' | 'admin' | 'member') {
  testOrgRole = role
}

// The mock knows one org with one person. A plain member reads as a project
// member of every project (what the access migration backfills), so the old
// route tests keep their meaning; the people, invitation and request reads
// are not mocked — their tests run on the sqlite harness (`sqlite-app.ts`).
function testGrantRows() {
  return {
    orgRole: testOrgRole,
    projectGrant: testOrgRole === 'member' ? ('member' as const) : null,
    workspaceGrant: null,
  }
}

function notMocked(name: string): never {
  throw new Error(`${name} is not mocked; use the sqlite harness in sqlite-app.ts`)
}

const TEST_MEMBER = {
  id: TEST_USER_ID,
  name: 'Test',
  email: 'test@example.com',
  image: null,
}

// The org and user tables are better-auth's; the mock knows one of each.
function isTestOrg(ref: { id: string } | { slug: string }): boolean {
  return 'id' in ref ? ref.id === TEST_ORG_ID : ref.slug === TEST_ORG_SLUG
}

function memberOfTestOrg(userId: string): boolean {
  return userId === TEST_USER_ID
}

function workspacesOf(projectId: string): Workspace[] {
  return [...store.workspaces.values()]
    .filter((w) => w.projectId === projectId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
}

function workspaceOverview(w: Workspace): WorkspaceOverview {
  const project = store.projects.get(w.projectId)!
  const items = [...store.workflows.values()].filter((x) => x.workspaceId === w.id)
  return {
    ...w,
    counts: {
      workflows: items.filter((x) => x.kind === 'workflow').length,
      deployed: 0,
      functions: items.filter((x) => x.kind === 'script').length,
      sharedOut: items.filter((x) => x.sharedAt !== null).length,
      runs24h: 0,
      failing: 0,
      lastRunAt: null,
    },
    createdByName: w.createdBy ? TEST_MEMBER.name : null,
    lockedByName: null,
    projectName: project.name,
    projectLockedAt: project.lockedAt,
    siblings: workspacesOf(w.projectId).length,
    members: [{ ...TEST_MEMBER, ...testGrantRows(), lastActiveAt: null }],
    viewer: testGrantRows(),
  }
}

function projectOverview(p: Project): ProjectOverview {
  return {
    ...p,
    workspaces: workspacesOf(p.id).map((w) => ({
      id: w.id,
      slug: w.slug,
      name: w.name,
      colour: w.colour,
    })),
    health: { workflows: 0, deployed: 0, failing: 0, lastRunAt: null },
    lockedByName: null,
    lockedWorkspaces: [],
    members: [{ ...TEST_MEMBER, role: testOrgRole }],
    viewer: testGrantRows(),
  }
}

/** Newest first as the adapter orders deployments: created_at, then id. */
function newerFirst(a: Deployment, b: Deployment): number {
  return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
}

/** A deployment as either list returns it: the listed columns, with its version and account named. */
function listedDeployment(d: Deployment): DeploymentListItem {
  const v = d.versionId ? store.versions.get(d.versionId) : undefined
  return {
    id: d.id,
    workflowId: d.workflowId,
    versionId: d.versionId,
    connectionId: d.connectionId,
    serviceName: d.serviceName,
    status: d.status,
    error: d.error,
    createdAt: d.createdAt,
    startedAt: d.startedAt,
    takenDownAt: d.takenDownAt,
    connectionName: d.connectionId ? (store.connections.get(d.connectionId)?.name ?? null) : null,
    createdByName: null,
    cancelledByName: null,
    version: v?.version ?? d.versionNumber,
    versionLocked: v?.locked ?? null,
  }
}

/** As the real rule: a deploy still running, started recently enough that a server is running it. */
function onItsWay(d: Pick<Deployment, 'status' | 'startedAt'>): boolean {
  return (
    ['deploying', 'uploading', 'cancelling'].includes(d.status) &&
    d.startedAt !== null &&
    d.startedAt >= new Date(Date.now() - STALE_DEPLOY_MS).toISOString()
  )
}

/** As the real save: a deploy that went out, or is on its way, keeps its version as it is. */
function keepsItsVersion(d: Pick<Deployment, 'status' | 'startedAt'>): boolean {
  return d.status === 'success' || d.status === 'taken_down' || onItsWay(d)
}

/**
 * As the adapter's live-per-account rule (`liveOnItsAccount`): each account's
 * newest successful deploy of the workflow, newest first, then by account id.
 */
function liveByAccount(workflowId: string): Deployment[] {
  const newest = new Map<string, Deployment>()
  for (const d of store.deployments.values()) {
    if (d.workflowId !== workflowId || d.status !== 'success' || !d.connectionId) continue
    const seen = newest.get(d.connectionId)
    if (!seen || newerFirst(d, seen) < 0) newest.set(d.connectionId, d)
  }
  return [...newest.values()].sort(
    (a, b) =>
      b.createdAt.localeCompare(a.createdAt) || a.connectionId!.localeCompare(b.connectionId!),
  )
}

/**
 * As the adapter's `stillDeployed` rule: the workflows, of those `within` picks, with a deploy that went
 * live and was not taken down, or one still on its way, on an account of the workflow's own organization.
 */
function stillDeployedWorkflows(within: (d: Deployment, workflow: Workflow) => boolean): number {
  const out = new Set<string>()
  for (const d of store.deployments.values()) {
    const workflow = store.workflows.get(d.workflowId)
    const project = workflow && store.projects.get(workflow.projectId)
    const account = d.connectionId ? store.connections.get(d.connectionId) : undefined
    if (!workflow || !project || account?.organizationId !== project.organizationId) continue
    const onItsWay =
      ['deploying', 'uploading', 'cancelling'].includes(d.status) &&
      Date.parse(d.startedAt ?? '') >= Date.now() - STALE_DEPLOY_MS
    if ((d.status === 'success' || onItsWay) && within(d, workflow)) out.add(workflow.id)
  }
  return out.size
}

/** A run with the name its workflow is known by where it runs, picked as the SQL picks it. */
function runWithDeployedName(runId: string, workflowId: string) {
  const run = store.runs.get(runId)
  if (!run || run.workflowId !== workflowId) return null
  // This version's deploys that went out, the run's own account first, newest first.
  const deployment = [...store.deployments.values()]
    .filter(
      (d) =>
        d.workflowId === run.workflowId &&
        d.versionId === run.versionId &&
        (d.status === 'success' || d.status === 'taken_down'),
    )
    .sort((a, b) => {
      const own =
        Number(b.connectionId === run.connectionId) - Number(a.connectionId === run.connectionId)
      return own !== 0 ? own : a.createdAt < b.createdAt ? 1 : -1
    })[0]
  return { run, deployedName: run.deployedName ?? deployment?.deployedName ?? null }
}

/** Puts steps on a run as a tracker's delivery would have left them, for a test to read back. */
export function seedRunSteps(
  runId: string,
  steps: {
    id?: string
    nodeId?: string | null
    startedAt?: string | null
    endedAt?: string | null
    attempts?: string | null
    stepName: string
    kind?: string
    stepIndex?: number
    status?: string
    attemptCount?: number
    output?: string | null
    error?: string | null
  }[],
): void {
  const at = now()
  steps.forEach((step, i) => {
    const stepIndex = step.stepIndex ?? i + 1
    const kind = step.kind ?? 'do'
    store.runSteps.set(`${runId}|${step.stepName}|${kind}|${stepIndex}`, {
      id: step.id ?? `${runId}-${step.stepName}-${stepIndex}`,
      runId,
      nodeId: step.nodeId ?? null,
      stepName: step.stepName,
      kind,
      stepIndex,
      status: step.status ?? 'complete',
      attemptCount: step.attemptCount ?? 1,
      error: step.error ?? null,
      startedAt: step.startedAt === undefined ? at : step.startedAt,
      endedAt: step.endedAt === undefined ? at : step.endedAt,
      output: step.output ?? null,
      outputTruncated: 0,
      attempts: step.attempts ?? null,
      waitUntil: null,
      rev: 0,
      createdAt: at,
      updatedAt: at,
    })
  })
}

/** When a control button last set a run's status, if one has. */
export function controlledAt(id: string): number | undefined {
  return store.controlledAt.get(id)
}

/** A run as the store holds it, for tests to look at after a call. */
/** The report key a workflow's live deploy on an account left it with. */
export function seedReportKey(workflowId: string, connectionId: string, key: string): void {
  store.reportKeys.set(`${workflowId}:${connectionId}`, key)
}

/** A workflow's deployments as the store holds them, newest first, for tests to look at after a call. */
export function storedDeployments(workflowId: string): Deployment[] {
  return [...store.deployments.values()].filter((d) => d.workflowId === workflowId).sort(newerFirst)
}

/** Changes a stored connection behind the app's back, as a concurrent write would. */
export function patchStoredConnection(id: string, patch: Partial<Connection>): void {
  const stored = store.connections.get(id)
  if (stored) store.connections.set(id, { ...stored, ...patch })
}

/** Takes a version out of the store behind the app's back, as its delete does. */
export function removeStoredVersion(id: string): void {
  store.versions.delete(id)
  // The real foreign keys set null: the rows keep their number.
  for (const d of store.deployments.values()) if (d.versionId === id) d.versionId = null
  for (const r of store.runs.values()) if (r.versionId === id) r.versionId = null
}

export function storedRun(id: string): WorkflowRun | null {
  return store.runs.get(id) ?? null
}

/** A stored version as it stands, for a test's assertions: the adapter reads one only through its workflow. */
export function storedVersion(id: string): WorkflowVersion | null {
  return store.versions.get(id) ?? null
}

/**
 * Rewrites a stored version in place, for a test's setup: no adapter method
 * does this, a save and a lock each write their own columns.
 */
export function patchStoredVersion(
  id: string,
  patch: Partial<Pick<WorkflowVersion, 'ir' | 'locked' | 'createdAt' | 'createdBy'>>,
): void {
  const version = store.versions.get(id)
  if (!version) throw new Error(`No stored version ${id}`)
  store.versions.set(id, { ...version, ...patch })
}

/** Sets a stored run's status behind the app's back, as a delivery landing meanwhile would. */
export function setStoredRunStatus(id: string, status: string): void {
  const run = store.runs.get(id)
  if (run) store.runs.set(id, { ...run, status })
}

/** The account the workflow's newest successful deploy went out on, as the real query picks it. */
function newestLiveAccount(workflowId: string): string | null {
  return (
    [...store.deployments.values()]
      .filter((d) => d.workflowId === workflowId && d.status === 'success' && d.connectionId)
      .filter((d) => !store.droppedConnections.has(d.connectionId!))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .at(-1)?.connectionId ?? null
  )
}

/** The `trigger` of a stored version's IR as JSON text, as the real query reads it. */
function liveTriggerOf(versionId: string | null): string | null {
  const ir = versionId ? store.versions.get(versionId)?.ir : undefined
  if (!ir) return null
  const trigger = (JSON.parse(ir) as { trigger?: unknown }).trigger
  return trigger === undefined ? null : JSON.stringify(trigger)
}

/** A stored version's Trigger node, as the call reads take it: its inputs and HTTP method. */
function versionTrigger(versionId: string | null | undefined): {
  inputs: unknown[] | null
  method: string | null
} {
  const text = liveTriggerOf(versionId ?? null)
  if (!text) return { inputs: null, method: null }
  const trigger = JSON.parse(text) as { inputs?: unknown; http?: { method?: string } }
  return {
    inputs: Array.isArray(trigger.inputs) ? trigger.inputs : null,
    method: trigger.http?.method ?? null,
  }
}

/** What an installed bundle calls its node, as the real delete reads it from the stored JSON. */
function bundleNodeName(bundle: string): string | null {
  try {
    const name = (JSON.parse(bundle) as { definition?: { name?: unknown } }).definition?.name
    return typeof name === 'string' ? name : null
  } catch {
    return null
  }
}

/** An install as its list and its writes answer it: never the bundle. */
function installedRow(node: InstalledNode): InstalledNodeRow {
  const { bundle: _bundle, organizationId: _organization, ...row } = node
  return row
}

/** A project or workspace as its own endpoints answer it: no lock columns. */
function withoutLock<T extends { lockedBy: string | null; lockedAt: string | null }>(
  row: T,
): Omit<T, 'lockedBy' | 'lockedAt'> {
  const { lockedBy: _by, lockedAt: _at, ...record } = row
  return record
}

/** A run as the lists answer it: no input, output or error. */
function runListRow(run: WorkflowRun): RunListRow {
  return {
    id: run.id,
    workflowId: run.workflowId,
    versionId: run.versionId,
    versionNumber: run.versionNumber,
    status: run.status,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  }
}

/** A workflow's recorded runs, whole: what a test reads to see what was written. */
export function recordedRuns(workflowId: string): WorkflowRun[] {
  return [...store.runs.values()].filter((run) => run.workflowId === workflowId)
}

const mockDb: DatabaseAdapter = {
  // The Assistant: no model, no conversations (assistant*.test.ts uses a real database).
  assistantSettings: {
    get: async () => ({ off: false, models: [] }),
    forUse: async () => ({ off: false, model: null, providersOff: false }),
    forEdit: async () => null,
    addModel: async () => true,
    editModel: async () => 'saved',
    removeModel: async () => null,
    setOff: async () => {},
    setModelOff: async () => null,
    ownerName: async () => null,
  },
  assistantUsage: {
    byModel: async () => [],
    byWorkflow: async () => [],
    purge: async () => 0,
  },
  assistantProposals: {
    read: async () => ({ direct: true, proposal: null }),
    write: async () => false,
    ofChat: async () => [],
  },
  assistantMentions: {
    search: async () => [],
    find: async () => [],
    nodes: async () => [],
  },
  assistantChats: {
    get: async () => null,
    rounds: async () => [],
    roundsOf: async () => [],
    letGo: async () => {},
    trim: async () => 0,
    begin: async () => 'missing',
    addRound: async () => false,
    heard: async () => 'stopped',
    end: async () => {},
    stop: async () => false,
    latestAbout: async () => ({ off: false, chatId: null, waiting: false }),
    recent: async () => [],
    values: async () => null,
    namesakes: async () => [],
    about: async () => null,
  },
  assistantActions: {
    propose: async () => false,
    withdraw: async () => {},
    press: async () => null,
    cancel: async () => false,
    settle: async () => {},
    get: async () => null,
  },
  assistantUndo: {
    ofTurn: async () => [],
    read: async () => null,
    swap: async () => false,
  },
  // Alerts: nobody has a channel (alerts.test.ts sends for real).
  notificationChannels: {
    list: async () => [],
    details: async () => null,
    forWriting: async () => null,
    outsiders: async () => [],
    create: async () => true,
    update: async () => true,
    recordTest: async () => {},
    delete: async () => null,
    rules: async () => [],
    ruleOptions: async () => ({ version: null, off: false, channels: [] }),
    uses: async () => [],
    saveRule: async () => true,
  },
  alerts: {
    store: async () => false,
    claim: async () => [],
    finish: async () => {},
    messages: async () => [],
    expiringKeys: async () => [],
    expiringConnections: async () => [],
    purge: async () => 0,
  },
  // Membership
  async getOrganizationIfMember(userId, ref) {
    if (!memberOfTestOrg(userId) || !isTestOrg(ref)) return null
    return { id: TEST_ORG_ID, slug: TEST_ORG_SLUG, name: 'Test Org', role: testOrgRole }
  },
  async getProjectIfMember(userId, ref, workspace) {
    const project =
      'id' in ref
        ? store.projects.get(ref.id)
        : ref.org === TEST_ORG_SLUG
          ? [...store.projects.values()].find((p) => p.slug === ref.slug)
          : undefined
    if (!project) return null
    if (!memberOfTestOrg(userId) || project.organizationId !== TEST_ORG_ID) return null
    let chip: WorkspaceChip | null = null
    if (workspace) {
      const found = workspacesOf(project.id).find((w) =>
        'id' in workspace ? w.id === workspace.id : w.slug === workspace.slug,
      )
      if (!found) return null
      chip = { id: found.id, slug: found.slug, name: found.name, colour: found.colour }
    }
    const { id, organizationId, name, slug } = project
    return { project: { id, organizationId, name, slug }, workspace: chip, ...testGrantRows() }
  },
  async getWorkspaceIfMember(userId, ref) {
    if (!memberOfTestOrg(userId)) return null
    const w =
      'id' in ref
        ? store.workspaces.get(ref.id)
        : 'among' in ref
          ? [...store.workspaces.values()].find(
              (x) => x.slug === ref.slug && ref.among.includes(x.id),
            )
          : [...store.workspaces.values()].find(
              (x) =>
                ref.org === TEST_ORG_SLUG &&
                store.projects.get(x.projectId)?.slug === ref.project &&
                x.slug === ref.workspace,
            )
    if (!w) return null
    const project = store.projects.get(w.projectId)
    if (!project || project.organizationId !== TEST_ORG_ID) return null
    return {
      workspaceId: w.id,
      projectId: w.projectId,
      organizationId: project.organizationId,
      workspaceName: w.name,
      projectName: project.name,
      ...testGrantRows(),
    }
  },
  async getWorkflowForUser(userId, workflowId) {
    const stored = store.workflows.get(workflowId)
    if (!stored || !memberOfTestOrg(userId)) return null
    const project = store.projects.get(stored.projectId)
    if (!project || project.organizationId !== TEST_ORG_ID) return null
    // As the real read: the scope leaves the variables and build columns out.
    const { envVars: _e, triggerCode: _t, dependencies: _d, deployConfig: _c, ...workflow } = stored
    return { workflow, organizationId: project.organizationId, ...testGrantRows() }
  },
  async getWorkflowInProject(userId, workflowId, ref, workspace, heldTo) {
    const found = await this.getWorkflowForUser(userId, workflowId)
    const scope = await this.getProjectIfMember(userId, ref, workspace)
    if (!found || !scope || found.workflow.projectId !== scope.project.id) return null
    // A project key's hold: one of its projects, with the slug it named beside an id.
    if (heldTo && !heldTo.projectIds.includes(scope.project.id)) return null
    if (heldTo?.slug !== undefined && scope.project.slug !== heldTo.slug) return null
    const { id, organizationId, name } = scope.project
    return { ...found, project: { id, organizationId, name }, named: scope.workspace }
  },
  async getWorkflowForWorkspaceKey(userId, workflowId, workspaceIds, named) {
    const found = await this.getWorkflowForUser(userId, workflowId)
    if (!found || !workspaceIds.includes(found.workflow.workspaceId)) return null
    const scope = await this.getProjectIfMember(userId, { id: found.workflow.projectId }, named)
    if (!scope?.workspace || !workspaceIds.includes(scope.workspace.id)) return null
    const { id, organizationId, name } = scope.project
    return { ...found, project: { id, organizationId, name }, named: scope.workspace }
  },
  async getWorkspaceInProject(projectId, ref) {
    const w = workspacesOf(projectId).find((x) =>
      'id' in ref ? x.id === ref.id : x.slug === ref.slug,
    )
    if (!w) return null
    return {
      workspaceId: w.id,
      projectId,
      organizationId: store.projects.get(projectId)!.organizationId,
    }
  },
  async listOrganizationsForMember(userId) {
    if (!memberOfTestOrg(userId)) return []
    return [
      {
        id: TEST_ORG_ID,
        slug: TEST_ORG_SLUG,
        name: 'Test Org',
        logo: null,
        createdAt: now(),
        viewerRole: testOrgRole,
        projectCount: store.projects.size,
        memberCount: 1,
        grants: { first: [], more: 0 },
        health: { failing: 0, lastRunAt: null },
      },
    ]
  },
  async getScopeBySlugs(userId, slugs) {
    if (!memberOfTestOrg(userId) || slugs.org !== TEST_ORG_SLUG) return null
    const org = {
      id: TEST_ORG_ID,
      slug: TEST_ORG_SLUG,
      name: 'Test Org',
      logo: null,
      viewerRole: testOrgRole,
      projectCount: store.projects.size,
    }
    const project =
      slugs.project === undefined
        ? null
        : ([...store.projects.values()].find((p) => p.slug === slugs.project) ?? null)
    const workspace =
      project && slugs.workspace !== undefined
        ? (workspacesOf(project.id).find((w) => w.slug === slugs.workspace) ?? null)
        : null
    return {
      org,
      project: project && projectOverview(project),
      workspace: workspace && workspaceOverview(workspace),
    }
  },

  // Projects
  async createProject(data) {
    const p: Project = {
      id: data.id,
      organizationId: data.organizationId,
      name: data.name,
      slug: data.slug,
      description: data.description ?? null,
      lockedBy: null,
      lockedAt: null,
      createdAt: now(),
      updatedAt: now(),
    }
    const w: Workspace = {
      id: data.defaultWorkspaceId,
      projectId: p.id,
      name: 'Default',
      slug: 'default',
      description: null,
      colour: 'green',
      createdBy: data.createdBy ?? null,
      lockedBy: null,
      lockedAt: null,
      createdAt: now(),
      updatedAt: now(),
    }
    store.projects.set(p.id, p)
    store.workspaces.set(w.id, w)
    return { project: p, workspace: w }
  },
  async getProjectById(id) {
    return store.projects.get(id) ?? null
  },
  async countProjectsInOrganization(organizationId) {
    return [...store.projects.values()].filter((p) => p.organizationId === organizationId).length
  },
  async listProjectsByOrganization(organizationId, _userId) {
    return {
      data: [...store.projects.values()]
        .filter((p) => p.organizationId === organizationId)
        .map(projectOverview),
      nextCursor: null,
    }
  },

  async moveProjectToOrganization() {
    return notMocked('moveProjectToOrganization')
  },
  // Lock writes are the SQL's: their tests run on the real database (sqlite-app.ts).
  async getProjectLocks(id, organizationId) {
    const p = store.projects.get(id)
    if (!p || p.organizationId !== organizationId) return null
    const locked = workspacesOf(id).filter((w) => w.lockedAt !== null)
    return {
      ownLock: p.lockedAt !== null,
      lockedWorkspaces: locked.map((w) => w.name),
      stillDeployed: stillDeployedWorkflows((_d, wf) => wf.projectId === id),
    }
  },
  async setProjectLock() {
    return notMocked('setProjectLock')
  },
  async getWorkspaceLocks(id) {
    const w = store.workspaces.get(id)
    const project = w && store.projects.get(w.projectId)
    if (!w || !project) return null
    return {
      ownLock: w.lockedAt !== null,
      lockedByProject: project.lockedAt !== null ? project.name : null,
      isLastWorkspace: workspacesOf(w.projectId).length === 1,
      stillDeployed: stillDeployedWorkflows((_d, wf) => wf.workspaceId === id),
    }
  },
  async setWorkspaceLock() {
    return notMocked('setWorkspaceLock')
  },

  // Workspaces
  async listWorkspacesByProject(projectId, _userId) {
    return workspacesOf(projectId).map(workspaceOverview)
  },
  async createWorkspace(data, members) {
    if (workspacesOf(data.projectId).some((w) => w.slug === data.slug)) return null
    // As the real insert: nothing is written unless everyone named is in the organization.
    if ((members ?? []).some((m) => !memberOfTestOrg(m.userId))) return null
    const w: Workspace = {
      id: data.id,
      projectId: data.projectId,
      name: data.name,
      slug: data.slug,
      description: data.description ?? null,
      colour: data.colour ?? 'green',
      createdBy: data.createdBy ?? null,
      lockedBy: null,
      lockedAt: null,
      createdAt: now(),
      updatedAt: now(),
    }
    store.workspaces.set(w.id, w)
    return w
  },
  async getWorkspaceById(id) {
    const w = store.workspaces.get(id)
    return w ? withoutLock(w) : null
  },
  async updateWorkspace(id, data) {
    const w = store.workspaces.get(id)
    if (!w) return null
    if (
      data.slug !== undefined &&
      workspacesOf(w.projectId).some((x) => x.slug === data.slug && x.id !== id)
    ) {
      return null
    }
    const { slugFromName, ...fields } = data
    const fromName =
      slugFromName !== undefined &&
      data.slug === undefined &&
      w.slug === 'default' &&
      !workspacesOf(w.projectId).some((x) => x.slug === slugFromName && x.id !== id)
        ? { slug: slugFromName }
        : {}
    const updated = { ...w, ...fields, ...fromName, updatedAt: now() }
    store.workspaces.set(id, updated)
    return withoutLock(updated)
  },
  async deleteWorkspaceUnlessBlocked(id) {
    const w = store.workspaces.get(id)
    if (!w || workspacesOf(w.projectId).length < 2) return false
    if (w.lockedAt !== null || store.projects.get(w.projectId)?.lockedAt) return false
    if (stillDeployedWorkflows((_d, wf) => wf.workspaceId === id) > 0) return false
    store.workspaces.delete(id)
    for (const [wfId, wf] of store.workflows)
      if (wf.workspaceId === id) store.workflows.delete(wfId)
    return true
  },
  async moveWorkflowsToWorkspace(fromWorkspaceId, toWorkspaceId, workflowIds, movedBy) {
    const from = store.workspaces.get(fromWorkspaceId)
    const to = store.workspaces.get(toWorkspaceId)
    if (!from || !to || from.projectId !== to.projectId) return []
    // As the real statement: only someone who may edit in the target moves anything.
    // Judged here rather than through `getWorkspaceIfMember`, which the route reads only on a miss.
    const inTestOrg = store.projects.get(to.projectId)?.organizationId === TEST_ORG_ID
    const role = memberOfTestOrg(movedBy) && inTestOrg && rolesOf(testGrantRows()).workspaceRole
    if (role !== 'editor' && role !== 'admin') return []
    const moved: { id: string; name: string; movedTo: string }[] = []
    for (const id of workflowIds) {
      const wf = store.workflows.get(id)
      if (!wf || wf.workspaceId !== fromWorkspaceId) continue
      store.workflows.set(id, { ...wf, workspaceId: toWorkspaceId, updatedAt: now() })
      moved.push({ id, name: wf.name, movedTo: to.name })
    }
    return moved
  },
  async listWorkspaceRuns(workspaceId, filter) {
    const failed = new Set(['errored', 'terminated'])
    const result = (status: string) =>
      status === 'complete' ? 'succeeded' : failed.has(status) ? 'failed' : 'running'
    const matching: WorkspaceRunRow[] = [...store.runs.values()]
      .filter((r) => store.workflows.get(r.workflowId)?.workspaceId === workspaceId)
      .filter((r) => !filter.since || r.createdAt >= filter.since)
      .filter((r) => !filter.workflowId || r.workflowId === filter.workflowId)
      .map((r) => {
        const wf = store.workflows.get(r.workflowId)!
        return { ...runListRow(r), workflowName: wf.name, kind: wf.kind }
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const counts = {
      all: matching.length,
      succeeded: matching.filter((r) => result(r.status) === 'succeeded').length,
      failed: matching.filter((r) => result(r.status) === 'failed').length,
      running: matching.filter((r) => result(r.status) === 'running').length,
    }
    const data = filter.result
      ? matching.filter((r) => result(r.status) === filter.result)
      : matching
    // Hour buckets come from SQL, which the db package's harness covers.
    const byHour = filter.workflowId
      ? Array.from({ length: 24 }, () => ({ runs: 0, complete: 0, failed: 0 }))
      : undefined
    return { data, nextCursor: null, counts, ...(byHour && { byHour }) }
  },
  async getRailMarkers() {
    return { unread: 0, whatsNew: false, assistant: false }
  },
  async orgHomeSummary() {
    return { projects: 0, deployed: 0, failing: { count: 0, first: null }, activity: [] }
  },
  async projectSummary() {
    return {
      admins: { count: 0, people: [] },
      projectKeys: 0,
      variables: { total: 0, own: 0, inherited: 0, first: [] },
      shared: { count: 0, first: [] },
    }
  },
  async workspacePageOverview() {
    return null
  },
  async workflowPageSummary() {
    return null
  },
  async getItemHead() {
    return null
  },
  async getItemDeploy() {
    return null
  },
  async listItemRunTargets(workflowId, options) {
    // As the real read: each account's newest successful deploy, newest first.
    return liveByAccount(workflowId).flatMap((d) => {
      const connection = store.connections.get(d.connectionId!)
      if (!connection) return []
      if (!options?.dropped && store.droppedConnections.has(connection.id)) return []
      return [
        {
          accountId: connection.id,
          account: connection.name,
          version: d.versionNumber ?? null,
          serviceUrl: d.serviceUrl ?? null,
          provider: connection.provider,
        },
      ]
    })
  },
  async getItemDeployAccount() {
    return null
  },
  async getItemEnvVars() {
    return null
  },
  async getItemPlacedNodes() {
    return { types: [], installed: [], custom: [] }
  },
  async getItemRunGraph(workflowId, runId) {
    const run = store.runs.get(runId)
    const version = run?.versionId ? store.versions.get(run.versionId) : undefined
    // As the real read: a call has no graph to show, so none is read for it.
    const shown = run?.workflowId === workflowId && !isCallRun(run)
    return { ir: shown && version ? version.ir : null, types: [], installed: [], custom: [] }
  },
  async getItemNodes() {
    return { installed: [], custom: [] }
  },
  async getItemNodeTemplates() {
    return { installed: [], custom: [] }
  },
  async getItemCodeChanges() {
    return { files: [], version: null }
  },
  async getItemGraph() {
    return null
  },
  async getItemOverview() {
    return null
  },
  async listItemVersions() {
    return { data: [], nextCursor: null }
  },
  async listItemRuns() {
    return { data: [], nextCursor: null }
  },
  async listItemRunStatuses() {
    return []
  },
  async listItemDeployments() {
    return { data: [], nextCursor: null }
  },
  async getItemDeployment() {
    return null
  },
  async listItemLiveAccounts() {
    return []
  },
  async getItemRemoval() {
    return null
  },
  async getWorkflowCallers() {
    return { count: 0, first: [] }
  },
  async workspaceSettingsCounts() {
    return { members: 0, keys: 0, variables: 0 }
  },
  async resourceCounts() {
    return { installedNodes: 0, variables: 0 }
  },

  // Access, invitations and requests: the sqlite harness covers these.
  async listOrgMembers() {
    return notMocked('listOrgMembers')
  },
  async getPersonAccess() {
    return notMocked('getPersonAccess')
  },
  async checkInOrganization() {
    return notMocked('checkInOrganization')
  },
  async setOrgRole() {
    return notMocked('setOrgRole')
  },
  async saveAccess() {
    return notMocked('saveAccess')
  },
  async removeOrgMember() {
    return notMocked('removeOrgMember')
  },
  async listWorkspacePeople() {
    return notMocked('listWorkspacePeople')
  },
  async listProjectMembers() {
    return notMocked('listProjectMembers')
  },
  async getGrantRows() {
    return notMocked('getGrantRows')
  },
  async addWorkspaceMember() {
    return notMocked('addWorkspaceMember')
  },
  async addProjectMember() {
    return notMocked('addProjectMember')
  },
  async addWorkspaceGrants() {
    return notMocked('addWorkspaceGrants')
  },
  async projectGrantRows() {
    return notMocked('projectGrantRows')
  },
  async setWorkspaceGrant() {
    return notMocked('setWorkspaceGrant')
  },
  async removeWorkspaceGrant() {
    return notMocked('removeWorkspaceGrant')
  },
  async getOrgRole() {
    return notMocked('getOrgRole')
  },
  async invitationChecks() {
    return notMocked('invitationChecks')
  },
  async createInvitations() {
    return notMocked('createInvitations')
  },
  async listInvitations() {
    return notMocked('listInvitations')
  },
  async getInvitation() {
    return notMocked('getInvitation')
  },
  async acceptInvitation() {
    return notMocked('acceptInvitation')
  },
  async setInvitationStatus() {
    return notMocked('setInvitationStatus')
  },
  async cancelInvitation() {
    return notMocked('cancelInvitation')
  },
  async resendInvitation() {
    return notMocked('resendInvitation')
  },
  async askForNewInvitation() {
    return notMocked('askForNewInvitation')
  },
  async listInvitationsForEmail() {
    return notMocked('listInvitationsForEmail')
  },
  async getOwnAccessRequest() {
    return notMocked('getOwnAccessRequest')
  },
  async createAccessRequest() {
    return notMocked('createAccessRequest')
  },
  async getAccessRequestForDecision() {
    return notMocked('getAccessRequestForDecision')
  },
  async decideAccessRequest() {
    return notMocked('decideAccessRequest')
  },
  async updateProject(id, organizationId, data) {
    const p = store.projects.get(id)
    if (!p || p.organizationId !== organizationId) return null
    const updated = { ...p, ...data, updatedAt: now() }
    store.projects.set(id, updated)
    return withoutLock(updated)
  },
  async deleteProject(id, organizationId) {
    const p = store.projects.get(id)
    if (!p || p.organizationId !== organizationId) return false
    if (p.lockedAt !== null || workspacesOf(id).some((w) => w.lockedAt !== null)) return false
    if (stillDeployedWorkflows((_d, wf) => wf.projectId === id) > 0) return false
    return store.projects.delete(id)
  },

  // Workflows
  async createWorkflow(data) {
    const candidates = workspacesOf(data.projectId)
    const workspace = data.workspaceId
      ? candidates.find((w) => w.id === data.workspaceId)
      : candidates[0]
    if (!workspace) return null
    const wf: Workflow = {
      ...data,
      workspaceId: workspace.id,
      description: data.description ?? null,
      kind: data.kind ?? 'workflow',
      currentVersionId: null,
      envVars: null,
      triggerCode: null,
      dependencies: null,
      deployConfig: null,
      sharedBy: null,
      sharedAt: null,
      createdAt: now(),
      updatedAt: now(),
    }
    store.workflows.set(wf.id, wf)
    return wf
  },
  async getWorkflowById(id) {
    return store.workflows.get(id) ?? null
  },
  async getWorkflowBuildColumns(id) {
    const stored = store.workflows.get(id)
    if (!stored) return null
    const { envVars, triggerCode, dependencies, deployConfig } = stored
    return { envVars, triggerCode, dependencies, deployConfig }
  },
  async listWorkflowsWithStatus(projectId, _pagination, filter) {
    return {
      data: [...store.workflows.values()]
        .filter((w) => w.projectId === projectId)
        .filter((w) => !filter?.workspaceId || w.workspaceId === filter.workspaceId)
        .filter((w) => !filter?.kind || w.kind === filter.kind)
        // As the real list: a row's variables and code are not read for it.
        .map(
          ({
            envVars: _e,
            triggerCode: _t,
            dependencies: _d,
            deployConfig: _c,
            createdBy: _b,
            ...w
          }) => ({
            ...w,
            deployStatus: null,
            deployVersionId: null,
            deployedVersion: null,
            sharedByName: null,
            lastRunStatus: null,
            lastRunAt: null,
            recentRunStatuses: [],
          }),
        ),
      nextCursor: null,
    }
  },
  async updateWorkflow(id, { envVarList, ...data }, guard) {
    const wf = store.workflows.get(id)
    // As the real UPDATE: no row, or variables that are no longer the ones read, writes nothing.
    if (!wf || (guard && (wf.envVars ?? null) !== guard.storedEnvVars)) return null
    const updated = {
      ...wf,
      ...data,
      // Stored as the real adapter stores them (without encryption here).
      ...(envVarList && { envVars: JSON.stringify(envVarList) }),
      updatedAt: now(),
    }
    store.workflows.set(id, updated)
    return updated
  },
  async deleteWorkflow(id) {
    if (!store.workflows.has(id)) return 'missing'
    const live = liveByAccount(id)
    if (live.some((d) => d.versionId && store.versions.get(d.versionId)?.locked === 1)) {
      return 'locked'
    }
    if (stillDeployedWorkflows((d) => d.workflowId === id) > 0) return 'deployed'
    store.workflows.delete(id)
    return 'deleted'
  },
  async getWorkflowDeleteBlock(id) {
    if (!store.workflows.has(id)) return null
    if (await mockDb.hasLockedLiveVersion(id)) return 'locked'
    return stillDeployedWorkflows((d) => d.workflowId === id) > 0 ? 'deployed' : 'none'
  },
  // The audit log runs through the real database in audit.test.ts; the fake
  // keeps what was written so a route test can look.
  async insertAuditEvents(rows) {
    store.auditEvents.push(...rows)
    return []
  },
  async insertPersonAuditEvents(entry) {
    store.personAuditEvents.push(entry)
    return []
  },
  // Your account (B10) runs through the real database in packages/db; a
  // route test spies on the read it needs.
  async getAccountProfile() {
    return notMocked('getAccountProfile')
  },
  async getSignInLinks() {
    return notMocked('getSignInLinks')
  },
  async getSecondStep() {
    return notMocked('getSecondStep')
  },
  async completeOnboarding() {
    return notMocked('completeOnboarding')
  },
  async createFirstPlace() {
    return notMocked('createFirstPlace')
  },
  async listOrganizationSlugs() {
    return notMocked('listOrganizationSlugs')
  },
  // Nobody in these tests has a second step unless a test says so.
  async getConfirmState() {
    return { confirmedAt: null, authenticator: false, passkey: false, lockedUntil: null }
  },
  async markSessionConfirmed() {},
  async reserveConfirmGuess() {
    return null
  },
  async countOwnedOrganizations() {
    return 0
  },
  async soleOwnedOrgNames() {
    return []
  },
  async stepDownAsOwner() {
    return []
  },
  async hasSecondStep() {
    return false
  },
  async listAccountSessions() {
    return notMocked('listAccountSessions')
  },
  async revokeAccountSession() {
    return notMocked('revokeAccountSession')
  },
  async revokeOtherAccountSessions() {
    return notMocked('revokeOtherAccountSessions')
  },
  async exportAccount() {
    return notMocked('exportAccount')
  },
  async listAuditEvents() {
    return notMocked('listAuditEvents')
  },
  // The lockout itself runs through the real database (audit.test.ts); here
  // every check is the caller's first.
  async reserveAuditAttempt() {
    return { failures: 0, lastFailureAt: null }
  },
  async deleteAuditEvent() {},
  async purgeAuditEvents() {
    return 0
  },
  // The Inbox runs through the real database (notifications.test.ts); the
  // fake keeps what was sent so a route test can look.
  async notify(entry) {
    store.notifications.push(entry)
    return []
  },
  async clearNotifications() {},
  async notifyExpiringKeys() {
    return 0
  },
  async listNotifications() {
    return notMocked('listNotifications')
  },
  async markNotificationRead() {
    return notMocked('markNotificationRead')
  },
  async markAllNotificationsRead() {
    return notMocked('markAllNotificationsRead')
  },
  async purgeNotifications() {
    return 0
  },
  async purgeExpiredVerifications() {
    return 0
  },
  async purgeExpiredOAuthTokens() {
    return 0
  },
  async purgeUnusedOAuthClients() {
    return 0
  },
  async getReleaseVisit() {
    return notMocked('getReleaseVisit')
  },
  async setReleaseVisit() {
    return notMocked('setReleaseVisit')
  },
  async getProjectMoveOutcome() {
    return notMocked('getProjectMoveOutcome')
  },
  // Sharing runs through the real database in sharing.test.ts; these keep the fake whole.
  async setWorkflowShared(id, workspaceId, userId, shared) {
    const wf = store.workflows.get(id)
    if (!wf || wf.workspaceId !== workspaceId) return null
    const sharedAt = shared ? (wf.sharedAt ?? now()) : null
    const sharedBy = shared ? (wf.sharedBy ?? userId) : null
    store.workflows.set(id, { ...wf, sharedBy, sharedAt })
    return { sharedBy, sharedAt, sharedByName: null, changed: (wf.sharedAt === null) === shared }
  },
  async listSharedWorkflows() {
    return { data: [], nextCursor: null }
  },
  async listUnreachableCallTargets(workflowId, _organizationId, names) {
    const caller = store.workflows.get(workflowId)
    const asked = [...new Set(names)]
    const known = (name: string) => (caller ? store.workflows.get(name) : undefined)
    return {
      ids: asked.flatMap((name) => {
        const wf = known(name)
        return wf ? [{ id: wf.id, name: wf.name, kind: wf.kind }] : []
      }),
      self: asked.filter((name) => name === workflowId && caller !== undefined),
      unknown: asked.filter((name) => !known(name)),
      unreachable: asked.filter((name) => {
        const target = known(name)
        if (!target || !caller) return false
        const near = target.workspaceId === caller.workspaceId || target.sharedAt !== null
        return !(target.projectId === caller.projectId && near)
      }),
    }
  },
  async listCallOptions(workflowId, _organizationId, kind) {
    const caller = store.workflows.get(workflowId)
    if (!caller) return []
    return [...store.workflows.values()]
      .filter((wf) => wf.id !== workflowId && wf.kind === kind && reaches(caller, wf))
      .map((wf) => ({
        id: wf.id,
        name: wf.name,
        sharedFrom:
          wf.workspaceId === caller.workspaceId
            ? null
            : (store.workspaces.get(wf.workspaceId)?.name ?? null),
        workspaceSlug: store.workspaces.get(wf.workspaceId)?.slug ?? '',
        liveOn: [...store.connections.values()].flatMap((connection) => {
          const live = newestLive(wf.id, connection.id)
          return live ? [{ account: connection.name, version: live.versionNumber }] : []
        }),
      }))
  },
  async getCallOption(workflowId, organizationId, kind, id) {
    const options = await this.listCallOptions(workflowId, organizationId, kind)
    return options.find((option) => option.id === id) ?? null
  },
  async resolveCallTargets(workflowId, _organizationId, connectionId, ids) {
    const caller = store.workflows.get(workflowId)
    if (!caller) return []
    return [...new Set(ids)].flatMap((id) => {
      const wf = store.workflows.get(id)
      if (!wf || !reaches(caller, wf)) return []
      const live = newestLive(id, connectionId)
      const trigger = versionTrigger(live?.versionId)
      return [
        {
          id,
          name: wf.name,
          kind: wf.kind as 'workflow' | 'script',
          serviceName: live?.serviceName ?? null,
          deployedName: live?.deployedName ?? null,
          entryClass: live?.entryClass ?? null,
          liveInputs: trigger.inputs,
          liveMethod: trigger.method,
        },
      ]
    })
  },
  async listCallTargetInputs(workflowId, _organizationId, ids, kind) {
    const caller = store.workflows.get(workflowId)
    if (!caller) return []
    return [...new Set(ids)].flatMap((id) => {
      const wf = store.workflows.get(id)
      if (!wf || !reaches(caller, wf) || (kind !== undefined && wf.kind !== kind)) return []
      const trigger = versionTrigger(wf.currentVersionId)
      return [{ id, name: wf.name, kind: wf.kind as 'workflow' | 'script', ...trigger }]
    })
  },
  async listCallTargetsNotLive(workflowId, _organizationId, ids) {
    const caller = store.workflows.get(workflowId)
    if (!caller) return []
    const accounts = [...store.connections.values()]
    return [...new Set(ids)].flatMap((id) => {
      const wf = store.workflows.get(id)
      if (!wf || !reaches(caller, wf)) return []
      const missingOn = accounts
        .filter((c) => newestLive(workflowId, c.id) && !newestLive(id, c.id))
        .map((c) => c.name)
      const liveAnywhere = accounts.some((c) => newestLive(id, c.id))
      return !liveAnywhere || missingOn.length > 0
        ? [{ id, name: wf.name, missingOn, liveAnywhere }]
        : []
    })
  },
  async hasAccountOutsideProviders(workflowId, providers, connectionId) {
    // The fake keeps no project lists: one narrowed to some projects stands for this project's alone.
    const projectId = store.workflows.get(workflowId)?.projectId
    const organizationId = projectId ? store.projects.get(projectId)?.organizationId : undefined
    return [...store.connections.values()].some(
      (connection) =>
        connection.organizationId === organizationId &&
        !providers.includes(connection.provider) &&
        (connection.projectId === projectId || !connection.allProjects) &&
        (!connectionId || connection.id === connectionId),
    )
  },

  // Versions
  async createVersion(data) {
    const existing = [...store.versions.values()].filter((v) => v.workflowId === data.workflowId)
    const maxExisting = Math.max(0, ...existing.map((v) => v.version))
    const assigned = data.version ?? maxExisting + 1
    // The (workflow_id, version) unique index: an explicit number that is
    // taken is the lost race the save route reads it as.
    if (existing.some((v) => v.version === assigned)) {
      throw uniqueViolation('workflow_versions.workflow_id, workflow_versions.version')
    }
    const v: WorkflowVersion = {
      // The dead source columns, as a real row comes back from the adapter —
      // mirrored here, not configurable, because `CreateVersionData` no
      // longer carries them. Both copies go in the Phase 2 cleanup.
      sourceMode: 'generated',
      source: null,
      manifest: null,
      baseGeneratedHash: null,
      ...data,
      createdBy: data.createdBy ?? null,
      version: assigned,
      locked: 0,
      createdAt: now(),
    }
    store.versions.set(v.id, v)
    return v
  },
  async getWorkflowVersion(workflowId, id) {
    const version = store.versions.get(id)
    return version?.workflowId === workflowId ? version : null
  },
  async getLatestGraph(workflowId) {
    const latest = [...store.versions.values()]
      .filter((v) => v.workflowId === workflowId)
      .sort((a, b) => b.version - a.version)[0]
    return latest
      ? { id: latest.id, version: latest.version, ir: latest.ir, createdAt: latest.createdAt }
      : null
  },
  async getLatestVersion(workflowId) {
    return (
      [...store.versions.values()]
        .filter((v) => v.workflowId === workflowId)
        .sort((a, b) => b.version - a.version)[0] ?? null
    )
  },
  async getVersionForRevert(workflowId, id) {
    const version = store.versions.get(id)
    if (version?.workflowId !== workflowId) return null
    const latest = [...store.versions.values()]
      .filter((v) => v.workflowId === workflowId)
      .sort((a, b) => b.version - a.version)[0]
    let latestNodes: number
    try {
      const nodes = latest ? (JSON.parse(latest.ir) as { nodes?: unknown }).nodes : undefined
      latestNodes = Array.isArray(nodes) ? nodes.length : 0
    } catch {
      latestNodes = 0
    }
    return { version, latestNodes }
  },
  async saveVersion(save) {
    // As the real unit: everything is stored, or nothing is.
    const { write, workflowId } = save
    const newest = (id: string) => {
      const mine = store.versions.get(id)
      return (
        !!mine &&
        ![...store.versions.values()].some(
          (o) => o.workflowId === mine.workflowId && o.version > mine.version,
        )
      )
    }
    let version: WorkflowVersion | null = null
    if (write.as === 'new') {
      version = await mockDb.createVersion({ ...write, workflowId })
      const wf = store.workflows.get(workflowId)
      const current = wf?.currentVersionId ? store.versions.get(wf.currentVersionId) : undefined
      if (wf && !(current && current.version >= version.version)) {
        store.workflows.set(workflowId, { ...wf, currentVersionId: version.id, updatedAt: now() })
      }
    } else {
      const stored = store.versions.get(write.latest.id)
      if (!stored || stored.ir !== write.latest.ir || !newest(stored.id)) {
        return { version: null, filesWritten: 0 }
      }
      if (write.as === 'over') {
        const wentOut = [...store.deployments.values()].some(
          (d) => d.versionId === stored.id && keepsItsVersion(d),
        )
        if (wentOut) return { version: null, filesWritten: 0 }
        version = { ...stored, ir: write.ir, createdBy: write.createdBy, createdAt: now() }
        store.versions.set(stored.id, version)
      }
    }
    let filesWritten = 0
    if (save.files) {
      for (const [key, file] of store.files) {
        if (file.workflowId === workflowId) store.files.delete(key)
      }
      filesWritten += (await mockDb.upsertWorkflowFiles(save.files)).length
    }
    const absent = (save.seeds ?? []).filter(
      (data) => !store.files.has(`${data.workflowId}|${data.path}`),
    )
    filesWritten += (await mockDb.upsertWorkflowFiles(absent)).length
    for (const swap of save.swaps ?? []) {
      const done = swap.file
        ? await mockDb.writeWorkflowFile({
            file: swap.file,
            mode: { replace: swap.expectedHash },
            limits: { maxFiles: Infinity, maxTotalBytes: Infinity },
          })
        : await mockDb.deleteWorkflowFile({
            workflowId,
            path: swap.path,
            expectedHash: swap.expectedHash,
          })
      if (done) filesWritten++
    }
    if (save.uses) store.workflowLibraryUses.set(workflowId, { workflowId, ...save.uses })
    return { version, filesWritten }
  },
  async listVersionsByWorkflow(workflowId) {
    return {
      data: [...store.versions.values()]
        .filter((v) => v.workflowId === workflowId)
        // As the adapter lists: newest save first, not highest number — so a
        // route that confuses the two cannot pass here.
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        // Names come from a join on users, which the sqlite harness covers.
        .map((v) => ({ ...v, createdByName: null })),
      nextCursor: null,
    }
  },
  async setVersionLocked(versionId, workflowId, locked) {
    const v = store.versions.get(versionId)
    // As the real UPDATE: another workflow's version is not touched.
    if (!v || v.workflowId !== workflowId) return null
    const written = { ...v, locked: locked ? 1 : 0 }
    store.versions.set(versionId, written)
    const { id, version, createdAt } = written
    return { id, workflowId, version, locked: written.locked, createdAt }
  },
  async getVersionDeleteCheck(versionId, workflowId) {
    const version = store.versions.get(versionId)
    if (!version || version.workflowId !== workflowId) return null
    return {
      version: version.version,
      locked: version.locked === 1,
      newerVersions: [...store.versions.values()].filter(
        (v) => v.workflowId === workflowId && v.version > version.version,
      ).length,
      isCurrent: store.workflows.get(workflowId)?.currentVersionId === versionId,
      isLive:
        liveByAccount(workflowId).some((d) => d.versionId === versionId) ||
        [...store.deployments.values()].some(
          (d) => d.workflowId === workflowId && d.versionId === versionId && onItsWay(d),
        ),
    }
  },
  async getLatestVersionForSave(workflowId) {
    const latest = [...store.versions.values()]
      .filter((v) => v.workflowId === workflowId)
      .sort((a, b) => b.version - a.version)[0]
    if (!latest) return null
    return {
      version: latest,
      everDeployed: [...store.deployments.values()].some(
        (d) => d.workflowId === workflowId && d.versionId === latest.id && keepsItsVersion(d),
      ),
    }
  },
  async getNameSwitchRead(workflowId) {
    const latest = await this.getLatestVersionForSave(workflowId)
    if (!latest) return null
    return {
      version: latest.version.version,
      ir: latest.version.ir,
      kept: store.olderNamesKept.has(workflowId),
    }
  },
  async keepOlderNames(workflowId) {
    store.olderNamesKept.add(workflowId)
  },
  async deleteVersionIfAllowed(versionId, workflowId, keep) {
    // As the real DELETE: the rules and the delete are one step.
    const check = await mockDb.getVersionDeleteCheck(versionId, workflowId)
    if (!check || check.locked || check.isCurrent || check.isLive || check.newerVersions < keep) {
      return null
    }
    removeStoredVersion(versionId)
    return check.version
  },

  // Connections — coverage, the dashboard list and token checks run through
  // the real database (connections-api.test.ts); these keep the fake whole.
  async createConnection(data) {
    const { projectIds: _projectIds, token, visibleTo: _visibleTo, facts, ...row } = data
    const c: Connection = {
      ...row,
      ...storedFacts(facts),
      projectId: null,
      allProjects: data.allProjects ?? true,
      tokenStatus: token?.status ?? 'unchecked',
      tokenExpiresAt: token?.expiresAt ?? null,
      tokenCheckedAt: token?.checkedAt ?? null,
      createdAt: now(),
      updatedAt: now(),
    }
    store.connections.set(c.id, c)
    return listedConnection(c)
  },
  async getProviderConnectionById(id, organizationId) {
    const stored = store.connections.get(id)
    if (!stored || (organizationId && stored.organizationId !== organizationId)) return null
    return stored
  },
  async getConnectionPlace(id, organizationId) {
    const stored = store.connections.get(id)
    if (!stored || stored.organizationId !== organizationId) return null
    return {
      id: stored.id,
      provider: stored.provider,
      name: stored.name,
      projectId: stored.projectId ?? null,
      updatedAt: stored.updatedAt,
    }
  },
  async getTakedownTarget(connectionId, organizationId, workflowId) {
    const connection = store.connections.get(connectionId)
    if (!connection || connection.organizationId !== organizationId) return null
    const live = liveByAccount(workflowId).find((d) => d.connectionId === connectionId)
    if (!live) return null
    const version = live.versionId ? store.versions.get(live.versionId) : undefined
    return {
      ...connection,
      liveVersion: live.versionNumber,
      liveLocked: version?.locked === 1,
      lockedVersion: version?.locked === 1 ? live.versionNumber : null,
    }
  },
  async getConnectionDeployedWith(named, organizationId, workflowId) {
    const found = deployedWith(named, organizationId, workflowId)
    if (!found) return null
    const { connection, newest } = found
    return newest
      ? {
          ...connection,
          deployedVersionId: newest.versionId,
          deployedVersionNumber: newest.versionNumber,
          deployedName: newest.deployedName ?? null,
          serviceUrl: newest.serviceUrl ?? null,
          deploySettings: newest.configSnapshot ?? null,
          deployedTrigger: liveTriggerOf(newest.versionId),
          ...(store.droppedConnections.has(connection.id) && {
            credentials: '',
            dropped: true as const,
          }),
        }
      : null
  },
  async getLiveAccount(named, organizationId, workflowId) {
    const found = deployedWith(named, organizationId, workflowId)
    if (!found || store.droppedConnections.has(found.id)) return null
    return { id: found.connection.id, provider: found.connection.provider }
  },
  async getConnectionForDeploy(id, organizationId, _projectId, workflowId) {
    const connection = store.connections.get(id)
    if (!connection || connection.organizationId !== organizationId) return null
    // As the real query: the account's live row, then its version (gone: unlocked).
    const live = liveByAccount(workflowId).find((d) => d.connectionId === id)
    return {
      connection,
      covered: true,
      liveLocked: !!live?.versionId && store.versions.get(live.versionId)?.locked === 1,
      storedConfig: store.deploymentConfigs.get(`${workflowId}|${id}`)?.config ?? null,
    }
  },
  async getLiveService(named, organizationId, workflowId) {
    const id = named ?? newestLiveAccount(workflowId)
    const connection = id ? store.connections.get(id) : undefined
    if (!id || !connection || connection.organizationId !== organizationId) return null
    const newest = [...store.deployments.values()]
      .filter((d) => d.workflowId === workflowId && d.connectionId === id && d.status === 'success')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .at(-1)
    return newest
      ? {
          connectionId: id,
          provider: connection.provider,
          serviceUrl: newest.serviceUrl ?? null,
          deploySettings: newest.configSnapshot ?? null,
          versionId: newest.versionId,
          versionNumber: newest.versionNumber,
          liveTrigger: liveTriggerOf(newest.versionId),
          ...(store.droppedConnections.has(id) && { serviceUrl: null, dropped: true as const }),
        }
      : null
  },
  async getDeployConfigFor(id, organizationId, _projectId, workflowId) {
    const connection = store.connections.get(id)
    if (!connection || connection.organizationId !== organizationId) return null
    const stored = store.deploymentConfigs.get(`${workflowId}|${id}`)
    return {
      provider: connection.provider,
      name: connection.name,
      covered: true,
      config: stored?.config ?? null,
      legacy: store.workflows.get(workflowId)?.deployConfig ?? null,
    }
  },
  async listConnections(organizationId) {
    return {
      data: [...store.connections.values()]
        .filter((c) => c.organizationId === organizationId)
        .map(listedConnection),
      nextCursor: null,
    }
  },
  async listConnectionAccounts(organizationId, _pagination, options) {
    const excluded = options?.excludeProviders ?? []
    return {
      data: [...store.connections.values()]
        .filter((c) => c.organizationId === organizationId && !c.projectId)
        .filter((c) => !excluded.includes(c.provider))
        .map((c) => ({
          id: c.id,
          provider: c.provider,
          name: c.name,
          ...factsOf(c),
          tokenStatus: c.tokenStatus,
          createdAt: c.createdAt,
        })),
      nextCursor: null,
    }
  },
  async updateConnection(id, data) {
    const c = store.connections.get(id)
    if (!c || c.organizationId !== data.organizationId) return null
    // As the real statement: the row's place and the moment it was read ride in the WHERE.
    if (data.ownedBy !== undefined && c.projectId !== data.ownedBy) return null
    if (data.exceptProviders?.includes(c.provider)) return null
    if (data.expectedUpdatedAt !== undefined && c.updatedAt !== data.expectedUpdatedAt) return null
    if (data.unlessDeployed && stillDeployedWorkflows((d) => d.connectionId === id) > 0) return null
    const {
      projectIds: _projectIds,
      organizationId: _organizationId,
      visibleTo: _visibleTo,
      expectedUpdatedAt: _expectedUpdatedAt,
      ownedBy: _ownedBy,
      exceptProviders: _exceptProviders,
      clearNotices: _clearNotices,
      unlessDeployed: _unlessDeployed,
      token,
      facts,
      ...rest
    } = data
    const updated = {
      ...c,
      ...rest,
      ...(facts && storedFacts(facts)),
      ...(token && {
        tokenStatus: token.status,
        tokenExpiresAt: token.expiresAt,
        tokenCheckedAt: token.checkedAt,
      }),
      updatedAt: now(),
    }
    store.connections.set(id, updated)
    return listedConnection(updated)
  },
  async connectionsDueForTokenCheck() {
    return []
  },
  async connectionsMissingFacts() {
    return []
  },
  async storeConnectionFacts() {
    return 0
  },
  async recordConnectionTokenCheck() {
    return notMocked('recordConnectionTokenCheck')
  },
  async notifyExpiringConnections() {
    return 0
  },
  async getProjectGeneral() {
    return notMocked('getProjectGeneral')
  },
  async listProjectRemoval() {
    return notMocked('listProjectRemoval')
  },
  async getProjectWelcome() {
    return notMocked('getProjectWelcome')
  },
  async getNewWorkspace() {
    return notMocked('getNewWorkspace')
  },
  async getWorkspaceGeneral() {
    return notMocked('getWorkspaceGeneral')
  },
  async listSwitcherOrgs() {
    return notMocked('listSwitcherOrgs')
  },
  async listProjectOptions() {
    return notMocked('listProjectOptions')
  },
  async listHomeProjects() {
    return notMocked('listHomeProjects')
  },
  async listKeyRows() {
    return notMocked('listKeyRows')
  },
  async listSwitcherProjects() {
    return notMocked('listSwitcherProjects')
  },
  async listConsentPlaces() {
    return notMocked('listConsentPlaces')
  },
  async listBuildPlaces() {
    return notMocked('listBuildPlaces')
  },
  async listInvitePlaces() {
    return notMocked('listInvitePlaces')
  },
  async getLandingProject() {
    return notMocked('getLandingProject')
  },
  async listProjectSlugs() {
    return notMocked('listProjectSlugs')
  },
  async listPeopleOptions() {
    return notMocked('listPeopleOptions')
  },
  async listOrgAdmins() {
    return notMocked('listOrgAdmins')
  },
  async listWorkspaceOptions() {
    return notMocked('listWorkspaceOptions')
  },
  async listSwitcherWorkspaces() {
    return notMocked('listSwitcherWorkspaces')
  },
  async listMenuWorkspaces() {
    return notMocked('listMenuWorkspaces')
  },
  async listWorkspaceCards() {
    return notMocked('listWorkspaceCards')
  },
  async listWorkspaceSlugs() {
    return notMocked('listWorkspaceSlugs')
  },
  async listProjectCandidates() {
    return notMocked('listProjectCandidates')
  },
  async listWorkspaceCandidates() {
    return notMocked('listWorkspaceCandidates')
  },
  async listMoveOrgs() {
    return notMocked('listMoveOrgs')
  },
  async opensAnotherWorkspace() {
    return notMocked('opensAnotherWorkspace')
  },
  async pageProjectAccounts() {
    return notMocked('pageProjectAccounts')
  },
  async pageWorkspaceAccounts() {
    return notMocked('pageWorkspaceAccounts')
  },
  async listAccountOptions() {
    return notMocked('listAccountOptions')
  },
  async listDefaultAccountOptions() {
    return notMocked('listDefaultAccountOptions')
  },
  async getAccountRemoval() {
    return notMocked('getAccountRemoval')
  },
  async pageOrgMembers() {
    return notMocked('pageOrgMembers')
  },
  async pageProjectWide() {
    return notMocked('pageProjectWide')
  },
  async pageProjectWorkspaceOnly() {
    return notMocked('pageProjectWorkspaceOnly')
  },
  async pageWorkspaceMembers() {
    return notMocked('pageWorkspaceMembers')
  },
  async pageInvitations() {
    return notMocked('pageInvitations')
  },
  async getMoveTargets() {
    return notMocked('getMoveTargets')
  },
  async listMoveItems() {
    return notMocked('listMoveItems')
  },
  async getWorkspaceWelcome() {
    return notMocked('getWorkspaceWelcome')
  },
  async listWorkspaceItems() {
    return notMocked('listWorkspaceItems')
  },
  async deleteConnection(id, organizationId) {
    const stored = store.connections.get(id)
    if (!stored || stored.organizationId !== organizationId || stored.projectId) return 'missing'
    const stillDeployed = stillDeployedWorkflows((d) => d.connectionId === id)
    if (stillDeployed > 0) return { stillDeployed, names: [], locked: false }
    store.connections.delete(id)
    return {
      deleted: {
        id: stored.id,
        provider: stored.provider,
        name: stored.name,
        credentials: stored.credentials,
      },
    }
  },
  async listCredentialsWhereDeployed(workflowId) {
    const out = new Map<string, string>()
    for (const d of store.deployments.values()) {
      const account = d.connectionId ? store.connections.get(d.connectionId) : undefined
      const onItsWay =
        ['deploying', 'uploading', 'cancelling'].includes(d.status) &&
        Date.parse(d.startedAt ?? '') >= Date.now() - STALE_DEPLOY_MS
      if (d.workflowId !== workflowId || !account) continue
      if (d.status === 'success' || onItsWay) out.set(account.id, account.credentials)
    }
    return [...out.values()]
  },
  async countStillDeployedOnConnection(id) {
    if (!store.connections.has(id)) return null
    return stillDeployedWorkflows((d) => d.connectionId === id)
  },
  // A project's accounts run through the real database (project-connections.test.ts).
  async getProjectOwnedConnection() {
    return notMocked('getProjectOwnedConnection')
  },
  async listProjectConnections() {
    return notMocked('listProjectConnections')
  },
  async getProjectConnectionSummary() {
    return notMocked('getProjectConnectionSummary')
  },
  async listAvailableProjectConnections() {
    return notMocked('listAvailableProjectConnections')
  },
  async addProjectConnections() {
    return notMocked('addProjectConnections')
  },
  async createProjectConnection() {
    return notMocked('createProjectConnection')
  },
  async setProjectDefaultConnection() {
    return notMocked('setProjectDefaultConnection')
  },
  async setWorkspaceConnection() {
    return notMocked('setWorkspaceConnection')
  },
  async removeProjectConnection() {
    return notMocked('removeProjectConnection')
  },
  async listLiveDeployments(workflowId) {
    const workflow = store.workflows.get(workflowId)
    const organizationId = workflow ? store.projects.get(workflow.projectId)?.organizationId : null
    return liveByAccount(workflowId).flatMap((d) => {
      const connection = d.connectionId ? store.connections.get(d.connectionId) : undefined
      if (!connection || connection.organizationId !== organizationId) return []
      const v = d.versionId ? store.versions.get(d.versionId) : undefined
      return [
        {
          id: connection.id,
          name: connection.name,
          deploymentId: d.id,
          serviceUrl: d.serviceUrl,
          provider: connection.provider,
          versionId: d.versionId,
          version: v?.version ?? d.versionNumber,
          versionLocked: v?.locked === 1,
          deployedAt: d.createdAt,
          deployedByName: null,
        },
      ]
    })
  },
  async listDeployTargets() {
    return []
  },
  async getChosenDeployProvider() {
    return null
  },

  // Runs
  async createRunForInstance(data) {
    const taken = [...store.runs.values()].some(
      (r) =>
        r.workflowId === data.workflowId &&
        r.connectionId === data.connectionId &&
        r.instanceId === data.instanceId,
    )
    return taken ? null : mockDb.createRun(data)
  },
  async recordCallReport(c) {
    // As the real statement: the key is the function's on that account, and a run under that id stands.
    const at = `${c.workflowId}:${c.connectionId}`
    const live =
      store.reportKeys.get(at) === c.key &&
      (store.deployments.get(c.key)?.status ?? 'success') === 'success'
    if (!live) {
      const there = store.workflows.has(c.workflowId) && store.connections.has(c.connectionId)
      return { taken: false, why: there ? 'key' : 'gone' }
    }
    const held = [...store.runs.values()].find(
      (r) =>
        r.workflowId === c.workflowId &&
        r.connectionId === c.connectionId &&
        r.instanceId === c.run.instanceId,
    )
    if (held) return { taken: true, runId: held.id, added: false }
    const { startedAt: _startedAt, endedAt: _endedAt, ...run } = c.run
    const made = await mockDb.createRun({
      ...run,
      createdAt: c.at,
      updatedAt: c.at,
      workflowId: c.workflowId,
      versionId: c.versionId,
      versionNumber: c.versionNumber,
      connectionId: c.connectionId,
    })
    return { taken: true, runId: made.id, added: true }
  },
  async recordRunDelivery(d) {
    // As the real statements: the key is the workflow's on that account, the live deploy's or one on its way.
    const at = `${d.workflowId}:${d.connectionId}`
    if (d.key === null) {
      // From the app's own runtime: no key, only whose workflow and account they are.
      const workflow = store.workflows.get(d.workflowId)
      const project = workflow ? store.projects.get(workflow.projectId) : undefined
      const connection = store.connections.get(d.connectionId)
      const theirs =
        project?.organizationId === d.organizationId &&
        connection?.organizationId === d.organizationId
      if (!theirs) return { taken: false, why: 'key' }
    } else {
      const itsDeploy = store.deployments.get(d.key)
      const onItsWay =
        itsDeploy?.workflowId === d.workflowId &&
        itsDeploy.connectionId === d.connectionId &&
        ['deploying', 'uploading', 'cancelling'].includes(itsDeploy.status) &&
        Date.parse(itsDeploy.startedAt ?? '') >= Date.now() - STALE_DEPLOY_MS
      const live =
        store.reportKeys.get(at) === d.key && (itsDeploy?.status ?? 'success') === 'success'
      if (!store.reportKeys.has(at) || (!onItsWay && !live)) {
        const there = store.workflows.has(d.workflowId) && store.connections.has(d.connectionId)
        return { taken: false, why: there ? 'key' : 'gone' }
      }
    }
    const held = [...store.runs.values()].find(
      (r) =>
        r.workflowId === d.workflowId &&
        r.connectionId === d.connectionId &&
        r.instanceId === d.instanceId,
    )
    // Such a delivery adds no run: whoever started it records it.
    if (!held && d.key === null) return { taken: false, why: 'unrecorded' }
    const run =
      held ??
      (await mockDb.createRun({
        id: d.id,
        workflowId: d.workflowId,
        versionId: d.versionId,
        versionNumber: d.versionNumber,
        connectionId: d.connectionId,
        instanceId: d.instanceId,
        trigger: 'direct',
        status: d.status,
        createdAt: d.at,
      }))
    const becameErrored = d.status === 'errored' && (!held || held.status !== 'errored')
    Object.assign(run, { status: d.status, output: d.output, error: d.error, updatedAt: d.at })
    store.heardAt.set(run.id, d.heardAt)
    const stepsAt = store.stepsAt.get(run.id)
    const further = !stepsAt || d.generation > stepsAt.generation || (d.generation === stepsAt.generation && d.rev > stepsAt.rev) // prettier-ignore
    if (further) store.stepsAt.set(run.id, { generation: d.generation, rev: d.rev })
    for (const { waitUntil, rev, ...step } of d.steps) {
      store.runSteps.set(`${run.id}|${step.stepName}|${step.kind}|${step.stepIndex}`, {
        ...step,
        runId: run.id,
        outputTruncated: step.outputTruncated ? 1 : 0,
        waitUntil,
        rev,
        createdAt: d.at,
        updatedAt: d.at,
      })
    }
    return { taken: true, runId: run.id, becameErrored }
  },
  async purgeRuns(before, limit, skip = 0) {
    const ended: string[] = [...TERMINAL_RUN_STATUSES, 'lost']
    const old = [...store.runs.values()]
      .filter(
        (run) => run.createdAt < before && run.updatedAt < before && ended.includes(run.status),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(skip, skip + limit)
    for (const run of old) store.runs.delete(run.id)
    return old.length
  },
  async markRunsNotHeardFrom(before, neverBefore, at) {
    const ended: string[] = [...TERMINAL_RUN_STATUSES, 'lost']
    let marked = 0
    for (const run of store.runs.values()) {
      if (ended.includes(run.status)) continue
      const heard = store.heardAt.get(run.id)
      const quiet = heard !== undefined && heard < before
      const never =
        heard === undefined &&
        run.createdAt < neverBefore &&
        store.workflows.get(run.workflowId)?.kind !== 'script'
      if (!quiet && !never) continue
      store.runs.set(run.id, { ...run, status: 'lost', updatedAt: at })
      marked++
    }
    return marked
  },
  async getDeployedSnapshot(of) {
    const deployment = [...store.deployments.values()].find(
      (d) =>
        d.workflowId === of.workflowId &&
        d.connectionId === of.connectionId &&
        d.versionId === of.versionId &&
        d.status === 'success',
    )
    return deployment?.configSnapshot ?? null
  },
  async getRunFailure(runId, workflowId) {
    const failed = [...store.runSteps.values()].filter(
      (s) => s.runId === runId && s.status === 'errored',
    )
    return {
      workflowName: store.workflows.get(workflowId)?.name ?? '',
      place: syncPlace(workflowId),
      step: failed.at(-1)?.stepName ?? null,
    }
  },
  async createRun(data) {
    const r: WorkflowRun = {
      ...data,
      deployedName: data.deployedName ?? null,
      trigger: data.trigger ?? null,
      params: data.params ?? null,
      contentType: data.contentType ?? null,
      responseStatus: data.responseStatus ?? null,
      durationMs: data.durationMs ?? null,
      output: data.output ?? null,
      error: data.error ?? null,
      createdAt: data.createdAt ?? now(),
      updatedAt: data.updatedAt ?? data.createdAt ?? now(),
    }
    store.runs.set(r.id, r)
    return r
  },
  async getRunOutcomes(refs) {
    return refs.map(({ runId, workflowId, organizationId }) => {
      const run = store.runs.get(runId)
      const workflow = store.workflows.get(workflowId)
      const project = workflow?.projectId ? store.projects.get(workflow.projectId) : undefined
      if (!run || run.workflowId !== workflowId) return null
      if (!workflow || project?.organizationId !== organizationId) return null
      return {
        status: run.status,
        error: run.error,
        workflowKind: workflow.kind ?? 'workflow',
        workflowName: workflow.name,
        place: syncPlace(workflowId),
      }
    })
  },
  async getWorkflowFailurePlaces(refs) {
    return Promise.all(
      refs.map((ref) => this.getWorkflowFailurePlace(ref.workflowId, ref.organizationId)),
    )
  },
  async getWorkflowFailurePlace(workflowId, organizationId) {
    const workflow = store.workflows.get(workflowId)
    const project = workflow?.projectId ? store.projects.get(workflow.projectId) : undefined
    if (!workflow || project?.organizationId !== organizationId) return null
    return { workflowName: workflow.name, place: syncPlace(workflowId) }
  },
  async getRunDetail(runId, workflowId) {
    const run = store.runs.get(runId)
    if (!run || run.workflowId !== workflowId) return null
    const { deployedName: _internal, params, ...detail } = run
    return { ...detail, trigger: detail.trigger as RunTrigger | null, hasParams: params !== null }
  },
  async getRunStateWithSteps(runId, workflowId, seen) {
    const run = store.runs.get(runId)
    if (!run || run.workflowId !== workflowId) return null
    const record = { status: run.status, output: run.output, error: run.error, updatedAt: run.updatedAt } // prettier-ignore
    const stepsAt = store.stepsAt.get(runId) ?? { generation: 0, rev: 0 }
    // As the real read: the steps come back null while nothing was delivered since `seen`.
    const moved = !seen || seen.generation !== stepsAt.generation || seen.rev !== stepsAt.rev
    return { record, steps: moved ? await this.listRunSteps(runId, workflowId) : null, stepsAt }
  },
  async getRunPage(runId, workflowId, organizationId) {
    const run = await this.getRunDetail(runId, workflowId)
    if (!run) return null
    const { workflowId: _workflow, versionId: _version, ...page } = run
    const held = run.connectionId ? store.connections.get(run.connectionId) : undefined
    const account =
      held && held.organizationId === organizationId
        ? { name: held.name, accountSuffix: held.accountSuffix }
        : null
    return { ...page, account, httpOff: false, noUrl: false }
  },
  async getRunParams(runId, workflowId, connectionId) {
    const run = store.runs.get(runId)
    if (!run || run.workflowId !== workflowId) return null
    if (connectionId !== undefined && run.connectionId !== connectionId) return null
    return { params: run.params, contentType: run.contentType ?? null }
  },
  async getRunControl(runId, workflowId, organizationId) {
    const entry = runWithDeployedName(runId, workflowId)
    if (!entry) return null
    const { run } = entry
    const connection = run.connectionId ? store.connections.get(run.connectionId) : undefined
    const own = connection && connection.organizationId === organizationId ? connection : null
    // What that account runs of the workflow now: its newest successful deploy there.
    const live = own
      ? [...store.deployments.values()]
          .filter(
            (d) =>
              d.workflowId === workflowId && d.connectionId === own.id && d.status === 'success',
          )
          .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0]
      : undefined
    return {
      runId: run.id,
      status: run.status,
      instanceId: run.instanceId,
      connectionId: run.connectionId,
      deployedName: entry.deployedName ?? null,
      live: {
        versionId: live?.versionId ?? null,
        versionNumber: live?.versionNumber ?? null,
        serviceUrl: live?.serviceUrl ?? null,
        settings: live?.configSnapshot ?? null,
      },
      reportKey: own ? (store.reportKeys.get(`${workflowId}:${own.id}`) ?? null) : null,
      ...(own && store.droppedConnections.has(own.id)
        ? { connection: null, dropped: true as const }
        : { connection: own }),
    }
  },
  async getRunTracker(runId, workflowId, organizationId) {
    const control = await this.getRunControl(runId, workflowId, organizationId)
    if (!control) return null
    const { connection, runId: _id, deployedName: _name, ...target } = control
    return { ...target, provider: connection?.provider ?? null }
  },
  async listRunsByWorkflow(workflowId, _pagination, filter) {
    const failed = new Set(['errored', 'terminated'])
    return {
      data: [...store.runs.values()]
        .filter((r) => r.workflowId === workflowId && (!filter?.failed || failed.has(r.status)))
        .map(runListRow),
      nextCursor: null,
    }
  },
  async recordRunControl(id, status, at) {
    const r = store.runs.get(id)
    if (!r || ['complete', 'errored', 'terminated'].includes(r.status)) return false
    store.controlledAt.set(id, at)
    store.runs.set(id, { ...r, status, updatedAt: now() })
    return true
  },
  async listRecentRunsByProject(projectId) {
    const wfIds = new Set(
      [...store.workflows.values()].filter((w) => w.projectId === projectId).map((w) => w.id),
    )
    return {
      data: [...store.runs.values()].filter((r) => wfIds.has(r.workflowId)).map(runListRow),
      nextCursor: null,
    }
  },
  // Run steps
  async getRunStepExtras(stepId, runId, workflowId) {
    const run = store.runs.get(runId)
    if (!run || run.workflowId !== workflowId) return null
    const step = [...store.runSteps.values()].find((s) => s.id === stepId && s.runId === runId)
    if (!step) return null
    return {
      output: step.output,
      outputTruncated: step.outputTruncated === 1,
      attempts: step.attempts,
    }
  },
  async listRunSteps(runId, workflowId) {
    const run = store.runs.get(runId)
    if (!run || run.workflowId !== workflowId) return []
    return [...store.runSteps.values()]
      .filter((s) => s.runId === runId)
      .map(
        ({ output: _o, outputTruncated: _t, attempts: _a, waitUntil: _w, rev: _r, ...row }) => row,
      )
  },

  // Project files
  async listWorkflowFiles(workflowId) {
    return [...store.files.values()]
      .filter((f) => f.workflowId === workflowId)
      .sort((a, b) => (a.path < b.path ? -1 : 1))
  },
  async listWorkflowFileSummaries(workflowId) {
    return (await this.listWorkflowFiles(workflowId)).map(({ source: _source, ...rest }) => rest)
  },
  async listWorkflowFilePathsUnder(workflowId, folder) {
    return [...store.files.values()]
      .filter((file) => file.workflowId === workflowId && file.path.startsWith(folder))
      .map(({ path }) => ({ path }))
      .sort((a, b) => (a.path < b.path ? -1 : 1))
  },
  async getWorkflowFile(workflowId, path) {
    return store.files.get(`${workflowId}|${path}`) ?? null
  },
  async listWorkflowFileSources(workflowId, paths) {
    return paths.flatMap((path) => {
      const file = store.files.get(`${workflowId}|${path}`)
      return file ? [{ path, source: file.source }] : []
    })
  },
  async upsertWorkflowFile(data) {
    const [row] = await this.upsertWorkflowFiles([data])
    return row!
  },
  async upsertWorkflowFiles(rows) {
    return rows.map((data) => {
      const key = `${data.workflowId}|${data.path}`
      const existing = store.files.get(key)
      const row: WorkflowFile = {
        id: existing?.id ?? data.id,
        workflowId: data.workflowId,
        path: data.path,
        source: data.source,
        hash: data.hash,
        size: data.size,
        createdAt: existing?.createdAt ?? now(),
        updatedAt: now(),
      }
      store.files.set(key, row)
      return row
    })
  },
  async getWorkflowFileHash(workflowId, path) {
    return store.files.get(`${workflowId}|${path}`)?.hash ?? null
  },
  // The precondition and the caps the real adapter carries in the statement.
  async writeWorkflowFile({ file, mode, limits }) {
    const existing = store.files.get(`${file.workflowId}|${file.path}`)
    if (!store.workflows.has(file.workflowId)) return null
    if (mode === 'create' && existing) return null
    if (typeof mode === 'object') {
      if (!existing) return null
      if (mode.replace !== '*' && existing.hash !== mode.replace) return null
    }
    const others = [...store.files.values()].filter(
      (f) => f.workflowId === file.workflowId && f.path !== file.path,
    )
    if (!existing && others.length >= limits.maxFiles) return null
    if (others.reduce((sum, f) => sum + f.size, 0) + file.size > limits.maxTotalBytes) return null
    const [{ source: _source, ...summary }] = await this.upsertWorkflowFiles([file])
    return summary
  },
  async deleteWorkflowFile({ workflowId, path, expectedHash, retire }) {
    const key = `${workflowId}|${path}`
    const existing = store.files.get(key)
    if (!existing) return false
    if (expectedHash !== undefined && existing.hash !== expectedHash) return false
    const workflow = store.workflows.get(workflowId)
    if (retire && workflow) store.workflows.set(workflowId, { ...workflow, ...retire })
    return store.files.delete(key)
  },
  async convertWorkflowHandlers({ workflowId, replaces, files, configs, seeds = [] }) {
    if (replaces) {
      const key = `${workflowId}|${replaces.path}`
      if (store.files.get(key)?.hash !== replaces.hash) return null
      store.files.delete(key)
    }
    for (const { id, config } of configs) {
      for (const [key, row] of store.deploymentConfigs) {
        if (row.id === id && row.workflowId === workflowId) {
          store.deploymentConfigs.set(key, { ...row, config })
        }
      }
    }
    for (const seed of seeds) {
      const key = `${workflowId}|${seed.connectionId}`
      // A row stored there meanwhile is left as it is.
      if (store.deploymentConfigs.has(key)) continue
      store.deploymentConfigs.set(key, {
        ...seed,
        workflowId,
        updatedAt: new Date().toISOString(),
        updatedBy: null,
      })
    }
    return (await this.upsertWorkflowFiles(files)).map(({ source: _source, ...rest }) => rest)
  },

  // Test sessions — the caps the real adapter enforces inside its INSERT are
  // applied here in the same order, so route tests see the same refusals.
  async fingerprint(input) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  },
  async reserveTestSession(data, limits) {
    const unfinished = [...store.testSessions.values()].filter(isUnfinishedSession)
    const held = unfinished.filter((s) => s.userId === data.userId)
    if (held.length >= limits.maxConcurrentPerUser) return null
    if (unfinished.length >= limits.maxConcurrentTotal) return null
    const inProject = [...store.testSessions.values()].filter(
      (s) => sessionProject(s) === limits.projectId && s.createdAt >= limits.quotaWindowStart,
    )
    if (inProject.length >= limits.maxPerWindowPerProject) return null

    // What the partial unique index enforces: one unfinished row per
    // (user, slot). Without it a route test can never reach the race path.
    const slot = Math.max(-1, ...held.map((s) => s.slot)) + 1
    if (held.some((s) => s.slot === slot)) return null

    const session: TestSession = {
      id: data.id,
      workflowId: data.workflowId,
      slot,
      versionId: data.versionId ?? null,
      userId: data.userId,
      runtime: data.runtime,
      containerId: data.containerId,
      processId: null,
      port: null,
      status: 'starting',
      error: null,
      createdAt: now(),
      lastUsedAt: now(),
      stoppedAt: null,
      files: data.files ? JSON.stringify(data.files) : null,
      sourceHash: data.sourceHash ?? null,
      schedules: data.schedules?.length ? JSON.stringify(data.schedules) : null,
      schedulesUntil: null,
    }
    store.testSessions.set(session.id, session)
    return session
  },
  async activateTestSession(id, userId, processId, port, cutoffs) {
    const session = store.testSessions.get(id)
    if (!session || session.userId !== userId) return null
    if (session.status !== 'starting' || session.createdAt <= cutoffs.starting) return null
    const activated: TestSession = {
      ...session,
      processId,
      port,
      status: 'running',
      lastUsedAt: now(),
    }
    store.testSessions.set(id, activated)
    return activated
  },
  async getOwnedTestSession(id, userId, projectId, cutoffs, workspaceId, options) {
    const session = store.testSessions.get(id)
    if (!session || session.userId !== userId) return null
    if (!options?.toStop && store.testSessionNonEditors.has(userId)) return null
    const workflow = session.workflowId ? store.workflows.get(session.workflowId) : undefined
    if (!workflow || workflow.projectId !== projectId) return null
    if (workspaceId && workflow.workspaceId !== workspaceId) return null
    return { session, expiry: sessionExpiry(session, cutoffs) }
  },
  async getLiveTestSessionForWorkflow(workflowId, userId, cutoffs) {
    return (
      [...store.testSessions.values()]
        .filter(
          (s) => s.workflowId === workflowId && s.userId === userId && isLiveSession(s, cutoffs),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
    )
  },
  async getTestSessionUsage(projectId, userId, quotaWindowStart) {
    const sessions = [...store.testSessions.values()]
    return {
      activeForUser: sessions.filter((s) => s.userId === userId && isUnfinishedSession(s)).length,
      activeEverywhere: sessions.filter(isUnfinishedSession).length,
      createdInWindow: sessions.filter(
        (s) => sessionProject(s) === projectId && s.createdAt >= quotaWindowStart,
      ).length,
    }
  },
  async useTestSession(id, userId, projectId, cutoffs, workspaceId) {
    const session = store.testSessions.get(id)
    if (!session || session.userId !== userId) return null
    if (store.testSessionNonEditors.has(userId)) return null
    const workflow = session.workflowId ? store.workflows.get(session.workflowId) : undefined
    if (!workflow || workflow.projectId !== projectId) return null
    if (workspaceId && workflow.workspaceId !== workspaceId) return null
    if (session.status !== 'running' || !isLiveSession(session, cutoffs)) return null
    const used = { ...session, lastUsedAt: now() }
    store.testSessions.set(id, used)
    return used
  },
  async touchTestSession(id, userId, cutoffs) {
    const session = store.testSessions.get(id)
    if (!session || session.userId !== userId) return false
    if (store.testSessionNonEditors.has(userId)) return false
    if (session.status !== 'running' || !isLiveSession(session, cutoffs)) return false
    store.testSessions.set(id, { ...session, lastUsedAt: now() })
    return true
  },
  async setTestSessionSchedules(id, userId, until, cutoffs) {
    const session = store.testSessions.get(id)
    if (!session || session.userId !== userId) return null
    if (store.testSessionNonEditors.has(userId)) return null
    if (session.status !== 'running' || !isLiveSession(session, cutoffs)) return null
    const updated: TestSession = { ...session, schedulesUntil: until, lastUsedAt: now() }
    store.testSessions.set(id, updated)
    return updated
  },
  async releaseTestSession(id) {
    if (store.testSessions.get(id)?.status !== 'starting') return false
    return store.testSessions.delete(id)
  },
  async markTestSessionStopped(id, status, options) {
    const session = store.testSessions.get(id)
    if (!session || (session.status !== 'running' && session.status !== 'starting')) return false
    if (options?.userId && session.userId !== options.userId) return false
    store.testSessions.set(id, {
      ...session,
      status,
      error: options?.error ?? null,
      stoppedAt: now(),
    })
    return true
  },
  async listExpiredTestSessions(cutoffs, limit, userId) {
    return [...store.testSessions.values()]
      .filter((s) => isUnfinishedSession(s) && sessionExpiry(s, cutoffs) !== null)
      .filter((s) => userId === undefined || s.userId === userId)
      .sort((a, b) => a.lastUsedAt.localeCompare(b.lastUsedAt))
      .slice(0, limit)
      .map((session) => ({ session, expiry: sessionExpiry(session, cutoffs) }))
  },

  async listTestSessionsInTheWay(userId, keep) {
    return [...store.testSessions.values()]
      .filter((s) => s.userId === userId && isUnfinishedSession(s))
      .sort(
        (a, b) =>
          b.lastUsedAt.localeCompare(a.lastUsedAt) || b.createdAt.localeCompare(a.createdAt),
      )
      .slice(Math.max(0, keep))
  },
  async listUnfinishedTestSessionsForWorkflow(workflowId) {
    return [...store.testSessions.values()]
      .filter((s) => s.workflowId === workflowId && isUnfinishedSession(s))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  },
  async markTestSessionRuntimeAbandoned(runtime, error, reservedBefore) {
    const abandoned = [...store.testSessions.values()].filter(
      (s) =>
        s.runtime === runtime &&
        isUnfinishedSession(s) &&
        (!reservedBefore || s.createdAt < reservedBefore),
    )
    for (const session of abandoned) {
      store.testSessions.set(session.id, {
        ...session,
        status: 'failed',
        error,
        stoppedAt: now(),
      })
    }
    return abandoned
  },

  // Test databases (one per workflow + binding)
  async listTestDatabaseNames(workflowId) {
    return Object.keys(store.testDatabases.get(workflowId) ?? {}).sort()
  },
  async getTestDatabases(workflowId) {
    return { ...store.testDatabases.get(workflowId) }
  },
  async setTestDatabase({ workflowId, binding, connection }) {
    store.testDatabases.set(workflowId, {
      ...store.testDatabases.get(workflowId),
      [binding]: connection,
    })
  },
  async removeTestDatabase(workflowId, binding) {
    const own = { ...store.testDatabases.get(workflowId) }
    const had = binding in own
    delete own[binding]
    store.testDatabases.set(workflowId, own)
    return had
  },

  // Deployment configs (one per workflow + connection)
  async getDeploymentConfig(workflowId, connectionId) {
    return store.deploymentConfigs.get(`${workflowId}|${connectionId}`) ?? null
  },
  async upsertDeploymentConfig(data) {
    const key = `${data.workflowId}|${data.connectionId}`
    const existing = store.deploymentConfigs.get(key)
    if (data.replaces !== undefined && (existing?.config ?? null) !== data.replaces) return false
    const row = {
      id: existing?.id ?? data.id,
      workflowId: data.workflowId,
      connectionId: data.connectionId,
      provider: data.provider,
      config: data.config,
      updatedBy: data.updatedBy ?? null,
      updatedAt: now(),
    } satisfies DeploymentConfig
    store.deploymentConfigs.set(key, row)
    return true
  },
  async listDeploymentConfigsByWorkflow(workflowId) {
    return [...store.deploymentConfigs.values()].filter((c) => c.workflowId === workflowId)
  },
  async hasDeploySettingList(workflowId, keys) {
    return [...store.deploymentConfigs.values()].some((c) => {
      if (c.workflowId !== workflowId) return false
      const config = JSON.parse(c.config) as Record<string, unknown>
      return keys.some((key) => {
        const value = config[key]
        return Array.isArray(value) && value.length > 0
      })
    })
  },

  // Deployments
  async createDeployment({ libraryVersions, ...data }) {
    if (libraryVersions?.length) store.deploymentLibraryVersions.set(data.id, libraryVersions)
    const d: Deployment = {
      ...data,
      versionId: data.versionId ?? null,
      versionNumber: data.versionNumber ?? null,
      connectionId: data.connectionId ?? null,
      serviceUrl: data.serviceUrl ?? null,
      deployedName: data.deployedName ?? null,
      entryClass: null,
      error: data.error ?? null,
      configSnapshot: data.configSnapshot ?? null,
      createdBy: data.createdBy ?? null,
      createdAt: now(),
      takenDownAt: null,
      takenDownBy: null,
      startedAt: null,
      cancelledBy: null,
      cancelledAt: null,
    }
    store.deployments.set(d.id, d)
    return d
  },
  async startDeployment({ libraryVersions, reports, builtFrom, ...data }, staleBefore) {
    // As the real statement: this workflow's stale running rows settle as interrupted first.
    for (const d of store.deployments.values()) {
      if (
        d.workflowId === data.workflowId &&
        ['deploying', 'uploading', 'cancelling'].includes(d.status) &&
        (d.startedAt === null || d.startedAt < staleBefore)
      ) {
        store.deployments.set(d.id, {
          ...d,
          status: 'failed',
          error: 'Interrupted — the server stopped during this deploy.',
        })
      }
    }
    // As the real index: another deploy of this workflow still in flight blocks this one.
    const running = [...store.deployments.values()].find(
      (d) =>
        d.workflowId === data.workflowId &&
        ['deploying', 'uploading', 'cancelling'].includes(d.status) &&
        d.startedAt !== null &&
        d.startedAt >= staleBefore,
    )
    // As the real insert: written only while the version still holds what the deploy was built
    // from, and is not locked.
    const built = store.versions.get(data.versionId)
    if (builtFrom !== undefined && (built?.ir !== builtFrom || built.locked === 1)) {
      return { busy: null, moved: true }
    }
    if (running) return { busy: { deploymentId: running.id } }
    if (libraryVersions?.length) store.deploymentLibraryVersions.set(data.id, libraryVersions)
    // As the real statement: a first reporting deploy there stands as the key until one is live.
    const keyAt = `${data.workflowId}:${data.connectionId}`
    if (reports && !store.reportKeys.has(keyAt)) store.reportKeys.set(keyAt, data.id)
    const at = now()
    store.deployments.set(data.id, {
      ...data,
      serviceName: '',
      serviceUrl: null,
      deployedName: null,
      entryClass: null,
      status: 'deploying',
      error: null,
      configSnapshot: data.configSnapshot ?? null,
      createdBy: data.createdBy ?? null,
      createdAt: at,
      takenDownAt: null,
      takenDownBy: null,
      startedAt: at,
      cancelledBy: null,
      cancelledAt: null,
    })
    return { busy: null }
  },
  async markDeploymentUploading(id) {
    const d = store.deployments.get(id)
    if (d?.status !== 'deploying') return false
    store.deployments.set(id, { ...d, status: 'uploading' })
    return true
  },
  async settleDeployment(id, outcome) {
    const d = store.deployments.get(id)
    if (!d) return
    store.deployments.set(id, {
      ...d,
      status: outcome.status,
      serviceName: outcome.serviceName ?? '',
      serviceUrl: outcome.serviceUrl ?? null,
      deployedName: outcome.deployedName ?? null,
      entryClass: outcome.entryClass ?? null,
      error: outcome.error ?? null,
      createdAt: now(),
    })
    // As the real statement: a deploy that is live makes its key (its id) the workflow's only one there.
    if (outcome.status === 'success' && outcome.reports) {
      store.reportKeys.set(`${d.workflowId}:${d.connectionId}`, id)
    }
    if (outcome.status === 'success' && outcome.remember && d.connectionId) {
      await this.upsertDeploymentConfig({
        ...outcome.remember,
        workflowId: d.workflowId,
        connectionId: d.connectionId,
      })
    }
  },
  async requestDeploymentCancel(workflowId, id, userId) {
    const d = store.deployments.get(id)
    if (!d || d.workflowId !== workflowId) {
      return { outcome: 'not_found', versionNumber: null, asked: false }
    }
    // As the real statement: a row left running past the window was interrupted.
    const stale = d.startedAt === null || Date.parse(d.startedAt) < Date.now() - STALE_DEPLOY_MS
    const running = ['deploying', 'uploading', 'cancelling'].includes(d.status)
    const answer = (outcome: CancelDeploymentOutcome, asked = false) => ({
      outcome,
      versionNumber: d.versionNumber,
      asked,
    })
    if (running && stale) return answer('interrupted')
    if (d.status === 'deploying') {
      store.deployments.set(id, {
        ...d,
        status: 'cancelling',
        cancelledBy: userId,
        cancelledAt: now(),
      })
      return answer('cancelling', true)
    }
    if (d.status === 'cancelling') return answer('cancelling')
    if (d.status === 'uploading') return answer('uploading')
    return answer('finished')
  },
  async readDeploymentStatus(id) {
    return store.deployments.get(id)?.status ?? null
  },
  async readDeploymentInFlight(workflowId) {
    // As the real statement: the newest running row, stale ones read as none.
    const cutoff = new Date(Date.now() - STALE_DEPLOY_MS).toISOString()
    const running = [...store.deployments.values()]
      .filter(
        (d) =>
          d.workflowId === workflowId &&
          ['deploying', 'uploading', 'cancelling'].includes(d.status) &&
          d.startedAt !== null &&
          d.startedAt >= cutoff,
      )
      .sort((a, b) => a.startedAt!.localeCompare(b.startedAt!) || a.id.localeCompare(b.id))
      .at(-1)
    if (!running) return null
    return {
      deploymentId: running.id,
      status: running.status,
      version: running.versionNumber,
      accountName: running.connectionId
        ? (store.connections.get(running.connectionId)?.name ?? null)
        : null,
      startedByName: running.createdBy ? TEST_MEMBER.name : null,
      startedAt: running.startedAt,
    }
  },
  async hasLockedLiveVersion(workflowId) {
    return liveByAccount(workflowId).some(
      (d) => !!d.versionId && store.versions.get(d.versionId)?.locked === 1,
    )
  },
  async listDeploymentsByWorkflow(workflowId) {
    return {
      data: [...store.deployments.values()]
        .filter((d) => d.workflowId === workflowId)
        .sort(newerFirst)
        .map(listedDeployment),
      nextCursor: null,
    }
  },
  async listRecentDeploymentsByProject(projectId, _pagination, _visibleTo, workspaceId) {
    const wfIds = new Set(
      [...store.workflows.values()]
        .filter((w) => w.projectId === projectId && (!workspaceId || w.workspaceId === workspaceId))
        .map((w) => w.id),
    )
    return {
      data: [...store.deployments.values()]
        .filter((d) => wfIds.has(d.workflowId))
        .sort(newerFirst)
        .map(listedDeployment),
      nextCursor: null,
    }
  },
  async takeDownDeploymentsOnConnection(workflowId, connectionId, before, takenDownBy) {
    let changed = false
    for (const d of store.deployments.values()) {
      if (
        d.workflowId === workflowId &&
        d.connectionId === connectionId &&
        d.status === 'success' &&
        d.createdAt <= before
      ) {
        d.status = 'taken_down'
        d.takenDownAt = now()
        d.takenDownBy = takenDownBy
        changed = true
      }
    }
    return changed
  },

  // API Keys — mirrors the adapter (B3): create validates the project
  // belongs to the organization and stores exactly one level; auth resolves
  // the org from either source and checks the creator's membership; each
  // level lists its own keys; revoke holds a key to its level's place.
  async createApiKey(data) {
    const key: ApiKey = {
      id: data.id,
      organizationId: data.organizationId,
      level: data.level,
      parentKeyId: data.parentKeyId ?? null,
      createdBy: data.createdBy,
      name: data.name,
      keyHash: data.keyHash,
      keyPrefix: data.keyPrefix,
      keySuffix: data.keySuffix ?? null,
      scopes: data.scopes,
      permissions: data.permissions,
      expiresAt: data.expiresAt ?? null,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: now(),
      source: data.oauth ? 'oauth' : 'key',
      oauthClientId: data.oauth?.clientId ?? null,
      oauthSessionId: data.oauth?.sessionId ?? null,
    }
    // All-or-nothing: every scope must be in the key's organization (the one
    // test user is the org owner, so they open every project/workspace).
    if (data.level === 'project') {
      if (data.projectIds.length === 0) return null
      for (const pid of data.projectIds) {
        const p = store.projects.get(pid)
        if (!p || p.organizationId !== data.organizationId) return null
      }
      store.apiKeys.set(key.id, key)
      for (const projectId of new Set(data.projectIds)) {
        store.apiKeyProjects.push({ keyId: key.id, projectId, revokedAt: null })
      }
    } else if (data.level === 'workspace') {
      const proj = store.projects.get(data.projectId)
      if (!proj || proj.organizationId !== data.organizationId) return null
      if (data.workspaceIds.length === 0) return null
      for (const wid of data.workspaceIds) {
        const w = store.workspaces.get(wid)
        if (!w || w.projectId !== data.projectId) return null
      }
      store.apiKeys.set(key.id, key)
      for (const workspaceId of new Set(data.workspaceIds)) {
        store.apiKeyWorkspaces.push({ keyId: key.id, workspaceId, revokedAt: null })
      }
    } else {
      store.apiKeys.set(key.id, key)
    }
    return key
  },
  async getApiKeyAuthByOAuthGrant(id, clientId) {
    const grant = store.apiKeys.get(id)
    if (!grant || grant.revokedAt || grant.source !== 'oauth' || grant.oauthClientId !== clientId)
      return null
    return keyAuthOf(grant)
  },
  // Connected apps are read through the real statement (sqlite-app tests); the mock has none.
  async listConnectedApps() {
    return []
  },
  async revokeConnectedApps() {
    return []
  },
  async keyReach(organizationId, projectIds, workspaceIds) {
    const organization =
      organizationId === TEST_ORG_ID
        ? { id: TEST_ORG_ID, name: 'Test Org', slug: TEST_ORG_SLUG }
        : undefined
    const projects = projectIds
      .map((id) => store.projects.get(id))
      .filter((p) => p?.organizationId === organizationId)
    const workspaces = workspaceIds
      .map((id) => store.workspaces.get(id))
      .filter((w) => w && store.projects.get(w.projectId)?.organizationId === organizationId)
    return [
      ...(organization
        ? [
            {
              kind: 'organization' as const,
              id: organization.id,
              name: organization.name,
              slug: organization.slug,
              projectId: null,
              projectSlug: null,
            },
          ]
        : []),
      ...projects.map((p) => ({
        kind: 'project' as const,
        id: p!.id,
        name: p!.name,
        slug: p!.slug,
        projectId: p!.id,
        projectSlug: p!.slug,
      })),
      ...workspaces.map((w) => ({
        kind: 'workspace' as const,
        id: w!.id,
        name: w!.name,
        slug: w!.slug,
        projectId: w!.projectId,
        projectSlug: store.projects.get(w!.projectId)!.slug,
      })),
    ]
  },
  async keyPlaces(organizationId, projectIds, workspaceIds) {
    const projects = projectIds
      .map((id) => store.projects.get(id))
      .filter((p) => p?.organizationId === organizationId)
      .map((p) => ({
        kind: 'project' as const,
        id: p!.id,
        name: p!.name,
        slug: p!.slug,
        projectId: p!.id,
      }))
    const workspaces = workspaceIds
      .map((id) => store.workspaces.get(id))
      .filter((w) => w && store.projects.get(w.projectId)?.organizationId === organizationId)
      .map((w) => ({
        kind: 'workspace' as const,
        id: w!.id,
        name: w!.name,
        slug: w!.slug,
        projectId: w!.projectId,
      }))
    return [...projects, ...workspaces]
  },
  async claimLiveOAuthGrant(id, userId) {
    const key = store.apiKeys.get(id)
    return (
      !!key &&
      key.source === 'oauth' &&
      key.createdBy === userId &&
      !key.revokedAt &&
      (!key.expiresAt || Date.parse(key.expiresAt) > Date.now())
    )
  },
  async getLiveOAuthGrant() {
    return null
  },
  async revokeOtherOAuthGrants(userId, clientId, keepId) {
    const kept = store.apiKeys.get(keepId)
    const others = [...store.apiKeys.values()].filter(
      (k) =>
        k.createdBy === userId &&
        k.source === 'oauth' &&
        k.oauthClientId === clientId &&
        !k.revokedAt &&
        k.id !== keepId &&
        k.organizationId === kept?.organizationId &&
        k.createdAt < kept.createdAt,
    )
    return others.map((k) => {
      const revoked = { ...k, revokedAt: now() }
      store.apiKeys.set(k.id, revoked)
      return { ...revokedKeyOf(revoked), organizationId: k.organizationId }
    })
  },
  async findPendingOAuthGrant() {
    return null
  },
  async getApiKeyAuthByHash(keyHash) {
    const key =
      [...store.apiKeys.values()].find(
        (k) => k.keyHash === keyHash && !k.revokedAt && (k.source ?? 'key') === 'key',
      ) ?? null
    return key && keyAuthOf(key)
  },
  async listApiKeysByOrganization(organizationId) {
    return {
      data: [...store.apiKeys.values()]
        .filter(
          (k) =>
            k.organizationId === organizationId &&
            !k.revokedAt &&
            (k.level === 'organization' ||
              (k.level === 'project' && totalKeyProjects(k.id).length > 1)),
        )
        .map(toKeyListItem),
      nextCursor: null,
    }
  },
  async listApiKeysByProject(organizationId, projectId) {
    const project = store.projects.get(projectId)
    if (!project || project.organizationId !== organizationId) return { own: [], reaching: [] }
    const keys = [...store.apiKeys.values()].filter(
      (k) => k.organizationId === organizationId && !k.revokedAt,
    )
    const own = keys.filter(
      (k) =>
        (k.level === 'project' &&
          totalKeyProjects(k.id).length === 1 &&
          totalKeyProjects(k.id)[0]?.projectId === projectId) ||
        (k.level === 'workspace' &&
          totalKeyWorkspaces(k.id).length > 1 &&
          keyWorkspaceProject(k.id) === projectId),
    )
    // Reaching = multi-project keys with a live slice here; org keys live at the org.
    const reaching = keys.filter(
      (k) =>
        k.level === 'project' &&
        totalKeyProjects(k.id).length > 1 &&
        liveKeyProjects(k.id).includes(projectId),
    )
    return { own: own.map(toKeyListItem), reaching: reaching.map(toKeyListItem) }
  },
  async countApiKeysByWorkspace(projectId) {
    const counts = new Map<string, number>()
    for (const k of store.apiKeys.values()) {
      if (k.level !== 'workspace' || k.revokedAt) continue
      for (const wid of liveKeyWorkspaces(k.id)) {
        if (store.workspaces.get(wid)?.projectId === projectId) {
          counts.set(wid, (counts.get(wid) ?? 0) + 1)
        }
      }
    }
    return [...counts.entries()].map(([id, count]) => {
      const w = store.workspaces.get(id)
      return {
        workspace: { id, slug: w?.slug ?? '', name: w?.name ?? '', colour: w?.colour ?? 'green' },
        count,
      }
    })
  },
  async listApiKeysByWorkspace(workspaceId, nowIso) {
    const project = store.workspaces.get(workspaceId)?.projectId ?? null
    const org = project ? (store.projects.get(project)?.organizationId ?? null) : null
    const unexpired = (k: ApiKey) => !k.expiresAt || k.expiresAt > nowIso
    const keys = [...store.apiKeys.values()].filter((k) => !k.revokedAt)
    const own = keys.filter(
      (k) =>
        k.level === 'workspace' &&
        totalKeyWorkspaces(k.id).length === 1 &&
        totalKeyWorkspaces(k.id)[0]?.workspaceId === workspaceId,
    )
    const reaching = keys.filter(
      (k) =>
        (k.level === 'workspace' &&
          totalKeyWorkspaces(k.id).length > 1 &&
          liveKeyWorkspaces(k.id).includes(workspaceId) &&
          unexpired(k)) ||
        (k.level === 'project' &&
          project !== null &&
          liveKeyProjects(k.id).includes(project) &&
          unexpired(k)) ||
        (k.level === 'organization' && org !== null && k.organizationId === org && unexpired(k)),
    )
    return { own: own.map(toKeyListItem), reaching: reaching.map(toKeyListItem) }
  },
  async updateApiKeyLastUsed(id, lastUsedAt, unlessSince) {
    const k = store.apiKeys.get(id)
    if (k && (k.lastUsedAt === null || k.lastUsedAt < unlessSince)) {
      store.apiKeys.set(id, { ...k, lastUsedAt })
    }
  },
  async revokeApiKey(id, target) {
    const k = store.apiKeys.get(id)
    if (!k || k.revokedAt) return null
    if (!keyLivesAt(k, target)) return null
    const revoked = { ...k, revokedAt: now() }
    store.apiKeys.set(id, revoked)
    return revokedKeyOf(revoked)
  },
  async getHeldApiKey(id, target) {
    const k = store.apiKeys.get(id)
    if (!k || k.revokedAt || (k.source ?? 'key') !== 'key' || !keyLivesAt(k, target)) return null
    return {
      ...k,
      organizationId: k.organizationId,
      createdByName: null,
      opens: true,
      strayed: false,
    }
  },
  async editApiKey(held, _target, edit) {
    const k = store.apiKeys.get(held.id)
    if (!k || k.revokedAt || k.keyHash !== held.keyHash) return false
    store.apiKeys.set(k.id, { ...k, ...edit })
    return true
  },
  async replaceApiKeySecret(held, _target, next) {
    const k = store.apiKeys.get(held.id)
    if (!k || k.revokedAt || k.keyHash !== held.keyHash) return false
    store.apiKeys.set(k.id, { ...k, ...next, parentKeyId: null, lastUsedAt: null })
    return true
  },
  async revokeApiKeyScope(target) {
    const rows = target.level === 'project' ? store.apiKeyProjects : store.apiKeyWorkspaces
    const row = rows.find(
      (r) =>
        r.keyId === target.keyId &&
        !r.revokedAt &&
        (target.level === 'project'
          ? (r as { projectId: string }).projectId === target.projectId
          : (r as { workspaceId: string }).workspaceId === target.workspaceId),
    )
    if (!row) return null
    row.revokedAt = now()
    const live = rows.filter((r) => r.keyId === target.keyId && !r.revokedAt).length
    const k = store.apiKeys.get(target.keyId)
    if (k && !k.revokedAt && live === 0) store.apiKeys.set(target.keyId, { ...k, revokedAt: now() })
    const after = store.apiKeys.get(target.keyId)
    return after ? revokedKeyOf(after) : null
  },

  // Env Vars — store-backed, mirroring the real adapter: one row per level
  // (B4), a write pinned to its place, one name per level, the closest
  // level's value per name when resolving.
  async createEnvVar(data) {
    const { place } = data
    if (place.level !== 'organization') {
      const project = store.projects.get(place.projectId)
      if (!project || project.organizationId !== place.organizationId) return null
      if (place.level === 'workspace') {
        const workspace = store.workspaces.get(place.workspaceId)
        if (!workspace || workspace.projectId !== place.projectId) return null
      }
    }
    const row: EnvVar = {
      id: data.id,
      organizationId: place.organizationId,
      projectId: place.level === 'organization' ? null : place.projectId,
      workspaceId: place.level === 'workspace' ? place.workspaceId : null,
      createdBy: data.createdBy,
      name: data.name,
      value: data.value,
      isSecret: data.isSecret,
      allPlaces: data.allPlaces ?? true,
      createdAt: now(),
      updatedAt: now(),
    }
    for (const v of store.envVars.values()) {
      if (v.name === row.name && envVarAtPlace(v, place)) throw uniqueViolation()
    }
    store.envVars.set(row.id, row)
    return shownEnvVar(row)
  },
  async listEnvVarsByOrganization(organizationId) {
    const rows = [...store.envVars.values()]
    return {
      data: rows
        .filter((v) => v.organizationId === organizationId && v.projectId === null)
        .map((v) => ({
          ...shownEnvVar(v),
          overriddenIn: new Set(
            rows.filter((o) => o.projectId !== null && o.name === v.name).map((o) => o.projectId),
          ).size,
          reach: envVarReach(v),
        })),
      nextCursor: null,
    }
  },
  async listEnvVarsByProject(organizationId, projectId) {
    return {
      data: [...store.envVars.values()]
        .filter(
          (v) =>
            v.organizationId === organizationId &&
            v.projectId === projectId &&
            v.workspaceId === null,
        )
        .map(shownEnvVar),
      nextCursor: null,
    }
  },
  async listEnvVarsByWorkspace(organizationId, projectId, workspaceId) {
    return {
      data: [...store.envVars.values()]
        .filter(
          (v) =>
            v.organizationId === organizationId &&
            v.projectId === projectId &&
            v.workspaceId === workspaceId,
        )
        .map(shownEnvVar),
      nextCursor: null,
    }
  },
  async listResolvedVariablesForProject(organizationId, projectId) {
    const rows = [...store.envVars.values()].filter((v) => v.organizationId === organizationId)
    const own = rows.filter((v) => v.projectId === projectId && v.workspaceId === null)
    const ownNames = new Set(own.map((v) => v.name))
    const org = rows.filter(
      (v) => v.projectId === null && !ownNames.has(v.name) && envVarReaches(v, projectId),
    )
    const byName = (a: EnvVar, b: EnvVar) => a.name.localeCompare(b.name)
    return [...own.sort(byName), ...org.sort(byName)].map((v) => {
      const level = envVarLevel(v) as 'organization' | 'project'
      const overriding = rows.filter((o) => o.workspaceId !== null && o.name === v.name)
      return {
        ...shownEnvVar(v),
        level,
        setAt: { level, id: v.projectId ?? v.organizationId, name: null },
        reach: level === 'project' ? envVarReach(v) : null,
        overriddenIn: overriding.flatMap((o) => {
          const w = store.workspaces.get(o.workspaceId!)
          return w && w.projectId === projectId
            ? [{ id: w.id, slug: w.slug, name: w.name, colour: w.colour }]
            : []
        }),
      }
    })
  },
  async listResolvedVariablesForWorkspace(organizationId, projectId, workspaceId) {
    const inPlace = [...store.envVars.values()]
      .filter(
        (v) =>
          v.organizationId === organizationId &&
          (v.workspaceId === workspaceId ||
            (v.projectId === projectId &&
              v.workspaceId === null &&
              envVarReaches(v, projectId, workspaceId)) ||
            (v.projectId === null && envVarReaches(v, projectId))),
      )
      .sort((a, b) => envVarRank(a) - envVarRank(b) || a.name.localeCompare(b.name))
    const seen = new Set<string>()
    const winners: EnvVar[] = []
    for (const v of inPlace) {
      if (seen.has(v.name)) continue
      seen.add(v.name)
      winners.push(v)
    }
    return winners.map((v) => {
      const level = envVarLevel(v)
      const below = inPlace.find((o) => o.name === v.name && envVarRank(o) > envVarRank(v))
      const overrides = below ? envVarLevel(below) : null
      return {
        ...shownEnvVar(v),
        level,
        source: { level, id: v.workspaceId ?? v.projectId ?? v.organizationId, name: null },
        overrides: overrides === 'project' || overrides === 'organization' ? overrides : null,
      }
    })
  },
  async updateEnvVar(id, place, data) {
    const v = store.envVars.get(id)
    if (!v || !envVarAtPlace(v, place)) return null
    // Mirrors the adapter's reveal guard: a stored secret cannot become
    // readable by flipping the flag without a replacement value.
    if (data.isSecret === false && data.value === undefined && v.isSecret) return null
    if (data.name !== undefined && data.name !== v.name) {
      for (const o of store.envVars.values()) {
        if (o.id !== id && o.name === data.name && envVarAtPlace(o, place)) throw uniqueViolation()
      }
    }
    const updated = { ...v, ...data, updatedAt: now() }
    store.envVars.set(id, updated)
    return shownEnvVar(updated)
  },
  async createEnvVarWithReach(data, placeIds) {
    const ids = [...new Set(placeIds)]
    const { place } = data
    if (place.level === 'workspace') return { failure: 'missing' }
    const belongs = (placeId: string) =>
      place.level === 'project'
        ? store.workspaces.get(placeId)?.projectId === place.projectId
        : store.projects.get(placeId)?.organizationId === place.organizationId
    if (!ids.every(belongs)) return { failure: 'unknown' }
    const own = (placeId: string) =>
      [...store.envVars.values()].some((o) =>
        place.level === 'project'
          ? o.workspaceId === placeId && o.name === data.name
          : o.projectId === placeId && o.workspaceId === null && o.name === data.name,
      )
    const reached = ids.filter((placeId) => !own(placeId))
    if (reached.length === 0) return { failure: 'taken' }
    const row = await mockDb.createEnvVar({ ...data, allPlaces: false })
    if (!row) return { failure: 'missing' }
    store.envVarReach.set(row.id, new Set(reached))
    return { row, reached: reached.sort() }
  },
  async updateEnvVarWithReach(id, place, data, placeIds) {
    const v = store.envVars.get(id)
    if (!v || place.level === 'workspace' || !envVarAtPlace(v, place)) return { failure: 'missing' }
    const ids = [...new Set(placeIds)]
    const belongs = (placeId: string) =>
      place.level === 'project'
        ? store.workspaces.get(placeId)?.projectId === place.projectId
        : store.projects.get(placeId)?.organizationId === place.organizationId
    if (!ids.every(belongs)) return { failure: 'unknown' }
    if (v.allPlaces) return { failure: 'narrowing' }
    const row = await mockDb.updateEnvVar(id, place, data)
    if (!row) return { failure: 'missing' }
    const listed = store.envVarReach.get(id) ?? new Set<string>()
    for (const placeId of ids) {
      const taken = [...store.envVars.values()].some((o) =>
        place.level === 'project'
          ? o.workspaceId === placeId && o.name === row.name
          : o.projectId === placeId && o.workspaceId === null && o.name === row.name,
      )
      if (!taken) listed.add(placeId)
    }
    store.envVarReach.set(id, listed)
    return { row, reached: ids.filter((p) => listed.has(p)).sort() }
  },
  async deleteEnvVar(id, place) {
    const v = store.envVars.get(id)
    if (!v || !envVarAtPlace(v, place)) return null
    store.envVars.delete(id)
    store.envVarReach.delete(id)
    return v.name
  },
  async decodeWorkflowEnvVars(workflow) {
    // Stored as the real adapter stores them (without encryption here).
    if (!workflow.envVars) return []
    try {
      const parsed = JSON.parse(workflow.envVars) as unknown
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  },
  async isSecretVariableAt(id, place) {
    const v = store.envVars.get(id)
    return !!v && envVarAtPlace(v, place) && v.isSecret
  },
  async findEnvVarsByNames(organizationId, names, projectId, workspaceId) {
    if (names.length === 0) return []
    const wanted = new Set(names)
    const inPlace = [...store.envVars.values()]
      .filter(
        (v) =>
          v.organizationId === organizationId &&
          wanted.has(v.name) &&
          ((v.projectId === null && (projectId ? envVarReaches(v, projectId) : v.allPlaces)) ||
            (!!projectId &&
              v.projectId === projectId &&
              v.workspaceId === null &&
              envVarReaches(v, projectId, workspaceId)) ||
            (!!workspaceId && v.workspaceId === workspaceId)),
      )
      .sort((a, b) => envVarRank(a) - envVarRank(b))
    const seen = new Set<string>()
    return inPlace.filter((v) => !seen.has(v.name) && seen.add(v.name) !== null)
  },

  // Installed Nodes
  async installNode(data) {
    const node: InstalledNode = {
      ...data,
      installedAt: now(),
      updatedAt: now(),
    }
    const key = `${data.organizationId}:${data.nodeId}`
    if (store.installedNodes.has(key)) return null
    store.installedNodes.set(key, node)
    return installedRow(node)
  },
  async uninstallNode(organizationId, nodeId) {
    const key = `${organizationId}:${nodeId}`
    const node = store.installedNodes.get(key)
    if (!node) return null
    store.installedNodes.delete(key)
    return { version: node.version, name: bundleNodeName(node.bundle) }
  },
  async listNodeUsage(organizationId) {
    return [...store.installedNodes.values()]
      .filter((n) => n.organizationId === organizationId)
      .map((n) => ({
        nodeId: n.nodeId,
        version: n.version,
        name: null,
        category: null,
        description: null,
        usage: 0,
      }))
  },
  // A page of the list, cut as the adapter cuts it (50 by default, 100 at most).
  async listInstalledNodes(organizationId, pagination) {
    const limit = Math.min(Math.max(1, pagination?.limit ?? 50), 100)
    return {
      data: [...store.installedNodes.values()]
        .filter((n) => n.organizationId === organizationId)
        .slice(0, limit)
        .map(installedRow),
      nextCursor: null,
    }
  },
  async listInstalledNodeBundles(organizationId, nodeIds) {
    return [...store.installedNodes.values()]
      .filter((n) => n.organizationId === organizationId)
      .filter((n) => !nodeIds || nodeIds.includes(n.nodeId))
      .map((n) => ({ bundle: n.bundle }))
  },
  async listInstalledNodeIds(organizationId, nodeIds) {
    return [...store.installedNodes.values()]
      .filter((n) => n.organizationId === organizationId && nodeIds.includes(n.nodeId))
      .map((n) => n.nodeId)
  },
  async getInstalledNodeVersion(organizationId, nodeId) {
    return store.installedNodes.get(`${organizationId}:${nodeId}`)?.version ?? null
  },
  async updateInstalledNodeBundle(organizationId, nodeId, data) {
    const key = `${organizationId}:${nodeId}`
    const n = store.installedNodes.get(key)
    if (!n) return null
    const updated = { ...n, ...data, updatedAt: now() }
    store.installedNodes.set(key, updated)
    return installedRow(updated)
  },

  // The Library runs on the real database (sqlite-app.ts). Here one item
  // exists, so the route guards can be probed past its lookup.
  async getLibraryItemForUser(_userId: string, itemId: string) {
    if (itemId !== 'lib-1') return null
    return {
      item: {
        id: 'lib-1',
        projectId: TEST_PROJECT_ID,
        workspaceId: TEST_WORKSPACE_ID,
        kind: 'module' as const,
        slug: 'fmt',
        name: 'Fmt',
        description: '',
        createdBy: TEST_USER_ID,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      organizationId: TEST_ORG_ID,
      projectName: 'Default',
      owner: { kind: 'workspace' as const, id: TEST_WORKSPACE_ID, name: 'Default' },
      latestVersion: null,
      latestSeq: 0,
      orgRole: 'owner',
      projectGrant: null,
      workspaceGrant: null,
    }
  },
  async createLibraryItem() {
    return notMocked('createLibraryItem')
  },
  async updateLibraryItem() {
    return notMocked('updateLibraryItem')
  },
  async moveLibraryItemToProject() {
    return notMocked('moveLibraryItemToProject')
  },
  async deleteLibraryItemIfUnused() {
    return notMocked('deleteLibraryItemIfUnused')
  },
  async getLibrarySummary() {
    return notMocked('getLibrarySummary')
  },
  async listLibraryFiles() {
    return notMocked('listLibraryFiles')
  },
  async listLibraryFileSummaries() {
    return notMocked('listLibraryFileSummaries')
  },
  async getLibraryFile() {
    return notMocked('getLibraryFile')
  },
  async writeLibraryFile() {
    return notMocked('writeLibraryFile')
  },
  async deleteLibraryFile() {
    return notMocked('deleteLibraryFile')
  },
  async libraryVersionExists() {
    return notMocked('libraryVersionExists')
  },
  async getLibraryVersionFile() {
    return notMocked('getLibraryVersionFile')
  },
  async getLibraryTree() {
    return notMocked('getLibraryTree')
  },
  async getLibraryOwnerTree() {
    return notMocked('getLibraryOwnerTree')
  },
  async getLibraryItemSources() {
    return notMocked('getLibraryItemSources')
  },
  async listLibraryVersions() {
    return notMocked('listLibraryVersions')
  },
  async getLibraryVersion() {
    return notMocked('getLibraryVersion')
  },
  async listLibraryVersionImports() {
    return notMocked('listLibraryVersionImports')
  },
  async resolveLibraryModules() {
    return notMocked('resolveLibraryModules')
  },
  async publishLibraryVersion() {
    return notMocked('publishLibraryVersion')
  },
  async restoreLibraryVersion() {
    return notMocked('restoreLibraryVersion')
  },
  async rewriteLibraryUsages() {
    return notMocked('rewriteLibraryUsages')
  },
  async resolveLibraryBundle() {
    return { items: [], truncated: false, oversize: false }
  },
  async listWorkflowCustomNodes() {
    return []
  },
  async listWorkflowCustomNodeTemplates() {
    return []
  },
  async getLibraryUsages() {
    return notMocked('getLibraryUsages')
  },
  async getLibraryConsumers() {
    return notMocked('getLibraryConsumers')
  },

  // Uploaded images: the routes that store them run on the real database
  // (sqlite-app.ts). The maintenance jobs find nothing here.
  async insertImage() {
    return notMocked('insertImage')
  },
  async insertImages() {
    return notMocked('insertImages')
  },
  async setImageData() {
    return notMocked('setImageData')
  },
  async getImageData() {
    return null
  },
  async getImage() {
    return null
  },
  async setOwnerImage() {
    return notMocked('setOwnerImage')
  },
  async clearOwnerImage() {
    return notMocked('clearOwnerImage')
  },
  async claimOwnerImages() {
    return []
  },
  async listUnreferencedImages() {
    return []
  },
  async claimImages() {
    return []
  },
  async deleteImages() {},
  async existingImages() {
    return []
  },
  async listInlineImages() {
    return []
  },
  async replaceInlineImages() {},
  async clearRemoteImages() {},
}

/** The fact columns of a stored row; a write that gave none reads as a pasted token. */
function storedFacts(facts?: ConnectionFacts) {
  return {
    accountSuffix: facts?.accountSuffix ?? null,
    accountId: facts?.accountId ?? null,
    authKind: facts?.authKind ?? 'api-token',
    canDeploy: facts?.canDeploy ?? true,
  }
}

function factsOf(c: Connection): ConnectionFacts {
  return {
    accountSuffix: c.accountSuffix,
    accountId: c.accountId,
    authKind: c.authKind === 'oauth' ? 'oauth' : 'api-token',
    canDeploy: c.canDeploy,
  }
}

/** A stored connection as the list shows it: the fake keeps no names, projects or deployments. */
function listedConnection(c: Connection): ConnectionListRow {
  // As the statement answers it: no organization, creator or owning-project id.
  const {
    organizationId: _org,
    createdBy: _by,
    projectId: _project,
    credentials: _credentials,
    ...listed
  } = c
  return {
    ...listed,
    ...factsOf(c),
    createdByName: null,
    projects: [],
    hiddenProjects: 0,
    deployments: { count: 0, lastAt: null },
  }
}

let lastAuthRequest: Request | null = null
let lastSessionLookupHeaders: Headers | null = null

/** The request the app last handed better-auth — what its handler sees. */
export function lastAuthHandlerRequest(): Request | null {
  return lastAuthRequest
}

/** The headers the app last looked a session up with. */
export function lastSessionHeaders(): Headers | null {
  return lastSessionLookupHeaders
}

/** A key as request-time auth reads it, the way the real statement shapes it. */
function keyAuthOf(key: ApiKey): ApiKeyAuth {
  const parent = key.parentKeyId ? store.apiKeys.get(key.parentKeyId) : undefined
  return {
    // As the real read: what a request is judged by, never the hash or the rest of the row.
    id: key.id,
    source: key.source ?? 'key',
    name: key.name,
    keyPrefix: key.keyPrefix,
    keySuffix: key.keySuffix,
    level: key.level,
    permissions: key.permissions,
    expiresAt: key.expiresAt,
    lastUsedAt: key.lastUsedAt,
    organizationId: key.organizationId,
    createdBy: key.createdBy,
    parentKeyId: key.parentKeyId,
    // The same membership rule as the scope reads above.
    createdByIsMember: key.createdBy === TEST_USER_ID && key.organizationId === TEST_ORG_ID,
    createdByRole: key.organizationId === TEST_ORG_ID ? testOrgRole : null,
    projectScopes: liveKeyProjects(key.id),
    workspaceScopes: liveKeyWorkspaces(key.id),
    keyProjectId: key.level === 'workspace' ? keyWorkspaceProject(key.id) : null,
    parentKeyLive:
      !key.parentKeyId ||
      (!!parent &&
        !parent.revokedAt &&
        (!parent.expiresAt || Date.parse(parent.expiresAt) > Date.now())),
  }
}

const mockAuth = {
  handler: async (req: Request) => {
    lastAuthRequest = req
    return new Response(JSON.stringify({ ok: true }))
  },
  api: {
    getSession: async ({ headers }: { headers: Headers }) => {
      lastSessionLookupHeaders = headers
      return {
        user: { id: TEST_USER_ID, email: 'test@example.com', name: 'Test' },
        session: {
          id: 'session-1',
          userId: TEST_USER_ID,
          expiresAt: new Date(Date.now() + 86400000),
          activeOrganizationId: TEST_ORG_ID,
        },
      }
    },
  },
} as unknown as Auth

/**
 * Fixture escape hatch: a workflow's `kind` is fixed at creation and cannot be
 * changed through the adapter's update path, so tests that need an existing
 * fixture to be a script set it here.
 */
export function setWorkflowKind(id: string, kind: 'workflow' | 'script') {
  const workflow = store.workflows.get(id)
  if (!workflow) throw new Error(`No workflow ${id} in the test store`)
  store.workflows.set(id, { ...workflow, kind })
}

export { mockDb, mockAuth }

/**
 * A runner that records what it was asked to do. Every lifecycle decision —
 * what gets started, what gets stopped, in which order — is visible here, so
 * the route tests assert on the protocol rather than on a container.
 */
export class FakeTestSessionRunner implements TestSessionRunner {
  readonly runtime = 'node' as const
  /** Set to make the runner one that runs a provider's deployments. */
  provider?: string
  /** Set false for a runner whose sessions hold no container. */
  pooled?: boolean
  /** Set for a runner whose start ends the workflow's earlier session itself. */
  replaces?: boolean
  /** Set for a runner some of whose bindings need a test database. */
  testDatabases?: TestDatabaseSupport
  /** Set false for a runner that runs only the session's own code. */
  runsCalls?: boolean
  started: string[] = []
  /** What each start was told about whose session it is. */
  targets: TestSessionTarget[] = []
  stopped: string[] = []
  triggers: { sessionId: string; payload: unknown }[] = []
  failStart: string | Error | null = null
  failTrigger: Error | null = null
  /** What a start reports back; a runner with no process or port reports nothing. */
  startResult: ((sessionId: string) => { processId?: string; port?: number }) | null = null
  /** Set for a runner that can say whether a session's worker is still there. */
  isLive?: (handle: StartedTestSessionHandle) => Promise<boolean>
  logs_: ProcessLogEntry[] = []

  containerId(sessionId: string) {
    return `fake-${sessionId}`
  }

  /** What each start was given to run. */
  bundles: GeneratedBundle[] = []

  async start(bundle: GeneratedBundle, target: TestSessionTarget) {
    this.bundles.push(bundle)
    if (this.failStart) {
      throw typeof this.failStart === 'string' ? new Error(this.failStart) : this.failStart
    }
    this.started.push(target.sessionId)
    this.targets.push(target)
    if (this.startResult) return this.startResult(target.sessionId)
    return { processId: `pid-${target.sessionId}`, port: 8800 }
  }

  async trigger(handle: StartedTestSessionHandle, payload: unknown) {
    if (this.failTrigger) throw this.failTrigger
    this.triggers.push({ sessionId: handle.sessionId, payload })
    return { status: 200, body: { instanceId: 'inst-1' } }
  }

  /** Each Start schedule's fires, by session; a Stop removes them. */
  scheduleFires = new Map<string, readonly TestScheduleFire[]>()
  failSchedules: Error | null = null

  async startSchedules(handle: StartedTestSessionHandle, fires: readonly TestScheduleFire[]) {
    if (this.failSchedules) throw this.failSchedules
    this.scheduleFires.set(handle.sessionId, fires)
  }

  async stopSchedules(handle: StartedTestSessionHandle) {
    this.scheduleFires.delete(handle.sessionId)
  }

  /** Events sent, oldest first. */
  events: { sessionId: string; instanceId: string; type: string; payload: unknown }[] = []
  /** Instances this session "started": anything else answers 404. */
  instances = new Set(['inst-1'])
  /** What `instanceStatus` reads; a test can step it along. */
  instanceBody: unknown = { status: 'complete' }
  instanceStatusCalls = 0
  /** Set to give the runner step records. */
  instanceSteps?: TestSessionRunner['instanceSteps']
  /** Set to give the runner a terminate; `terminated` records the calls. */
  terminate?: TestSessionRunner['terminate']
  terminated: string[] = []

  async instanceStatus() {
    this.instanceStatusCalls++
    return { status: 200, body: this.instanceBody }
  }

  async sendEvent(
    handle: StartedTestSessionHandle,
    instanceId: string,
    type: string,
    payload: unknown,
  ) {
    if (!this.instances.has(instanceId))
      return { status: 404, body: { message: 'Instance not found' } }
    this.events.push({ sessionId: handle.sessionId, instanceId, type, payload })
    return { status: 200, body: { ok: true } }
  }

  /** Gives the runner a terminate that ends only instances it started. */
  withTerminate(): this {
    this.terminate = async (_handle, instanceId) => {
      if (!this.instances.has(instanceId)) return { status: 404, body: null }
      this.terminated.push(instanceId)
      return { status: 200, body: { status: 'terminated' } }
    }
    return this
  }

  async logs(_handle: StartedTestSessionHandle, after?: string) {
    const seen = Number(after ?? 0)
    return { entries: this.logs_.slice(seen), cursor: String(this.logs_.length) }
  }

  async stop(handle: { sessionId: string }) {
    this.stopped.push(handle.sessionId)
  }
}

// The test project and its Default workspace: what every request resolves
// against. Seeded by resetStore, so a test that only uses the mock db has it too.
function seedTestProject() {
  store.projects.set(TEST_PROJECT_ID, {
    id: TEST_PROJECT_ID,
    organizationId: TEST_ORG_ID,
    name: 'Test Project',
    slug: TEST_PROJECT_SLUG,
    description: null,
    lockedBy: null,
    lockedAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })
  store.workspaces.set(TEST_WORKSPACE_ID, {
    id: TEST_WORKSPACE_ID,
    projectId: TEST_PROJECT_ID,
    name: 'Default',
    slug: 'default',
    description: null,
    colour: 'green',
    createdBy: TEST_USER_ID,
    lockedBy: null,
    lockedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  })
}

export function createTestApp(options?: {
  remoteNodeRegistry?: AppDeps['remoteNodeRegistry']
  testSessionRunner?: AppDeps['testSessionRunner']
  testSessionLimits?: AppDeps['testSessionLimits']
  /** A concrete origin turns the CORS split and the origin check on, as a deployment has it. */
  corsOrigin?: AppDeps['corsOrigin']
  enableLocalDev?: AppDeps['enableLocalDev']
  connectionAddress?: AppDeps['connectionAddress']
  clientIpPolicy?: AppDeps['clientIpPolicy']
  logger?: AppDeps['logger']
  cloudflareOAuth?: AppDeps['cloudflareOAuth']
  webUrl?: AppDeps['webUrl']
  extensions?: AppDeps['extensions']
  disabledFeatures?: AppDeps['disabledFeatures']
  oauthReturnPath?: AppDeps['oauthReturnPath']
  acceptedAuth?: AppDeps['acceptedAuth']
  publicRunUrl?: AppDeps['publicRunUrl']
  accountProviders?: AppDeps['accountProviders']
  runReports?: AppDeps['runReports']
  runInBackground?: AppDeps['runInBackground']
  sharedLimits?: AppDeps['sharedLimits']
  mcp?: AppDeps['mcp']
}) {
  seedTestProject()

  return createApp({
    db: mockDb,
    auth: mockAuth,
    corsOrigin: options?.corsOrigin ?? '*',
    isDev: true,
    cloudflareOAuth: options?.cloudflareOAuth,
    webUrl: options?.webUrl,
    accountProviders: options?.accountProviders,
    runReports: options?.runReports,
    runInBackground: options?.runInBackground,
    sharedLimits: options?.sharedLimits,
    remoteNodeRegistry: options?.remoteNodeRegistry,
    testSessionRunner: options?.testSessionRunner,
    testSessionLimits: options?.testSessionLimits,
    ...(options?.enableLocalDev !== undefined && { enableLocalDev: options.enableLocalDev }),
    ...(options?.connectionAddress && { connectionAddress: options.connectionAddress }),
    ...(options?.clientIpPolicy && { clientIpPolicy: options.clientIpPolicy }),
    ...(options?.logger && { logger: options.logger }),
    ...(options?.extensions && { extensions: options.extensions }),
    ...(options?.disabledFeatures && { disabledFeatures: options.disabledFeatures }),
    ...(options?.oauthReturnPath !== undefined && { oauthReturnPath: options.oauthReturnPath }),
    ...(options?.acceptedAuth && { acceptedAuth: options.acceptedAuth }),
    ...(options?.publicRunUrl !== undefined && { publicRunUrl: options.publicRunUrl }),
    ...(options?.mcp && { mcp: options.mcp }),
  })
}

/** What the routes sent to the fake's Inbox, oldest first. */
export function sentNotifications(): readonly NotificationInsert[] {
  return store.notifications
}

/** The person-wide events (sign-ins, account changes) the routes wrote, oldest first. */
export function recordedPersonAuditEvents(): readonly PersonAuditInsert[] {
  return store.personAuditEvents
}

/** What the routes recorded in the fake's audit log, oldest first. */
export function recordedAuditEvents(): readonly AuditEventInsert[] {
  return store.auditEvents
}

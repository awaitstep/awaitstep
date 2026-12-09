import { describe, it, expect, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { DrizzleDatabaseAdapter } from '../adapters/index.js'
import * as sqliteSchema from '../schema/sqlite/index.js'

const now = '2026-10-08T00:00:00.000Z'

function createTestDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec(`
    CREATE TABLE organization (id text PRIMARY KEY, name text NOT NULL, slug text NOT NULL);
    CREATE TABLE projects (id text PRIMARY KEY, organization_id text NOT NULL, name text NOT NULL, slug text NOT NULL);
    CREATE TABLE workspaces (id text PRIMARY KEY, project_id text NOT NULL, name text NOT NULL, slug text NOT NULL);
    INSERT INTO organization VALUES ('org-1', 'Acme', 'acme');
    INSERT INTO projects VALUES ('p-1', 'org-1', 'Project 101', 'project-101');
    INSERT INTO workspaces VALUES ('ws-1', 'p-1', 'Sales', 'sales');
    CREATE TABLE connections (id text PRIMARY KEY, organization_id text NOT NULL, created_by text, provider text NOT NULL, name text NOT NULL, credentials text NOT NULL, all_projects integer, token_status text NOT NULL DEFAULT 'unchecked', token_expires_at text, token_checked_at text, project_id text, created_at text NOT NULL, updated_at text NOT NULL);
    CREATE TABLE workflows (id text PRIMARY KEY, project_id text NOT NULL, workspace_id text, name text NOT NULL, kind text NOT NULL DEFAULT 'workflow', description text, trigger_code text, current_version_id text, created_by text, created_at text NOT NULL, updated_at text NOT NULL, position integer, archived_at text, deleted_at text);
    CREATE TABLE workflow_runs (id text PRIMARY KEY, workflow_id text NOT NULL REFERENCES workflows(id) ON DELETE CASCADE, version_id text, version_number integer, connection_id text, instance_id text NOT NULL, deployed_name text, trigger text, params text, content_type text, response_status integer, duration_ms integer, status text NOT NULL DEFAULT 'queued', output text, error text, generation integer NOT NULL DEFAULT 0, instance_at integer NOT NULL DEFAULT 0, run_rev integer NOT NULL DEFAULT 0, status_at integer NOT NULL DEFAULT 0, control_at integer NOT NULL DEFAULT 0, steps_rev integer NOT NULL DEFAULT 0, steps_said integer, step_names_said integer, step_outputs_said integer, step_details_said integer, heard_at integer, started_at text, ended_at text, ended_by text, created_at text NOT NULL, updated_at text NOT NULL);
    CREATE TABLE deployments (id text PRIMARY KEY, workflow_id text NOT NULL, version_id text, version_number integer, connection_id text, service_name text NOT NULL, service_url text, deployed_name text, status text NOT NULL, error text, created_at text NOT NULL, config_snapshot text);
    CREATE TABLE workflow_run_steps (
      id text PRIMARY KEY, run_id text NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
      node_id text, step_name text NOT NULL, kind text NOT NULL, step_index integer NOT NULL DEFAULT 1,
      status text NOT NULL, attempt_count integer NOT NULL DEFAULT 1, error text,
      started_at text, ended_at text, output text, output_truncated integer NOT NULL DEFAULT 0, attempts text,
      wait_until text, rev integer NOT NULL DEFAULT 0,
      created_at text NOT NULL, updated_at text NOT NULL
    );
    CREATE UNIQUE INDEX idx_workflow_run_steps_identity ON workflow_run_steps (run_id, step_name, kind, step_index);
  `)
  // Bound parameters per statement, to hold every write under D1's cap of 100.
  const params: number[] = []
  const adapter = new DrizzleDatabaseAdapter(
    drizzle(sqlite, { logger: { logQuery: (_query, bound) => params.push(bound.length) } }),
    sqliteSchema,
  )
  return { adapter, sqlite, params }
}

function seedRun(sqlite: Database.Database, runId: string, status = 'running') {
  sqlite
    .prepare(
      `INSERT INTO workflows (id, project_id, workspace_id, name, created_at, updated_at) VALUES ('wf-1', 'p-1', 'ws-1', 'My Flow', ?, ?)
       ON CONFLICT (id) DO NOTHING`,
    )
    .run(now, now)
  sqlite
    .prepare(
      `INSERT INTO workflow_runs (id, workflow_id, version_id, connection_id, instance_id, status, created_at, updated_at)
       VALUES (?, 'wf-1', 'v-1', 'conn-1', ?, ?, ?, ?)`,
    )
    .run(runId, `inst-${runId}`, status, now, now)
}

type StepRow = {
  id: string
  stepName: string
  kind: string
  stepIndex: number
  status: string
  attemptCount: number
  nodeId: string | null
  startedAt: string | null
  endedAt: string | null
  output: string | null
  outputTruncated: number
  attempts: string | null
}

function step(overrides: Partial<StepRow> = {}): StepRow {
  return {
    id: `rs-${Math.random().toString(36).slice(2)}`,
    nodeId: 'node-1',
    stepName: 'node-1',
    kind: 'do',
    stepIndex: 1,
    status: 'running',
    attemptCount: 1,
    startedAt: now,
    endedAt: null,
    output: null,
    outputTruncated: 0,
    attempts: null,
    ...overrides,
  }
}

/** Seeds step rows as a run's tracker leaves them. */
function putSteps(sqlite: Database.Database, runId: string, rows: StepRow[]) {
  const insert = sqlite.prepare(
    `INSERT INTO workflow_run_steps (id, run_id, node_id, step_name, kind, step_index, status, attempt_count, started_at, ended_at, output, output_truncated, attempts, created_at, updated_at)
     VALUES (@id, @runId, @nodeId, @stepName, @kind, @stepIndex, @status, @attemptCount, @startedAt, @endedAt, @output, @outputTruncated, @attempts, @now, @now)`,
  )
  for (const row of rows) insert.run({ ...row, runId, now })
}

describe('RunStepsAdapter', () => {
  let adapter: DrizzleDatabaseAdapter
  let sqlite: Database.Database

  beforeEach(() => {
    ;({ adapter, sqlite } = createTestDb())
    seedRun(sqlite, 'run-1')
  })

  it('reads a run’s steps scoped to the owning workflow', async () => {
    putSteps(sqlite, 'run-1', [step(), step({ id: 'rs-2', stepName: 'node-2', nodeId: 'node-2' })])
    const steps = await adapter.listRunSteps('run-1', 'wf-1')
    expect(steps.map((s) => s.stepName).sort()).toEqual(['node-1', 'node-2'])
    expect(await adapter.listRunSteps('run-1', 'other-wf')).toEqual([])
  })

  it('yields no rows for a run with no steps yet', async () => {
    expect(await adapter.listRunSteps('run-1', 'wf-1')).toEqual([])
  })

  it('lists the steps of a run without the snapshot', async () => {
    putSteps(sqlite, 'run-1', [step({ stepIndex: 1 }), step({ stepIndex: 2 })])
    const steps = await adapter.listRunSteps('run-1', 'wf-1')
    expect(steps).toHaveLength(2)
    expect(steps[0]).not.toHaveProperty('configSnapshot')
  })
})

describe('getRunOutcomes', () => {
  it('answers how a run came out with its workflow’s kind, name and place, only for its workflow and organization', async () => {
    const { adapter, sqlite } = createTestDb()
    seedRun(sqlite, 'run-1', 'errored')
    sqlite.exec(`UPDATE workflow_runs SET error = '{"name":"E","message":"m"}' WHERE id = 'run-1'`)
    const ref = { runId: 'run-1', workflowId: 'wf-1', organizationId: 'org-1' }
    expect(
      await adapter.getRunOutcomes([
        ref,
        { ...ref, workflowId: 'other-wf' },
        { ...ref, runId: 'run-none' },
        { ...ref, organizationId: 'org-other' },
      ]),
    ).toEqual([
      {
        status: 'errored',
        error: '{"name":"E","message":"m"}',
        workflowKind: 'workflow',
        workflowName: 'My Flow',
        place: {
          organizationId: 'org-1',
          orgSlug: 'acme',
          projectId: 'p-1',
          projectSlug: 'project-101',
          projectName: 'Project 101',
          workspaceId: 'ws-1',
          workspaceSlug: 'sales',
          workspaceName: 'Sales',
        },
      },
      null,
      null,
      null,
    ])
  })
})

describe('getWorkflowFailurePlace', () => {
  it('answers a workflow’s name and place, only for its own organization', async () => {
    const { adapter, sqlite } = createTestDb()
    seedRun(sqlite, 'run-1', 'complete')
    expect(await adapter.getWorkflowFailurePlace('wf-1', 'org-1')).toEqual({
      workflowName: 'My Flow',
      place: {
        organizationId: 'org-1',
        orgSlug: 'acme',
        projectId: 'p-1',
        projectSlug: 'project-101',
        projectName: 'Project 101',
        workspaceId: 'ws-1',
        workspaceSlug: 'sales',
        workspaceName: 'Sales',
      },
    })
    expect(await adapter.getWorkflowFailurePlace('wf-1', 'org-other')).toBeNull()
    expect(await adapter.getWorkflowFailurePlace('wf-none', 'org-1')).toBeNull()
  })
})

describe('recordRunControl', () => {
  const stored = (sqlite: ReturnType<typeof createTestDb>['sqlite'], id: string) =>
    sqlite.prepare('SELECT status, control_at FROM workflow_runs WHERE id = ?').get(id)

  it('writes the status a button asked for, with when it was pressed', async () => {
    const { adapter, sqlite } = createTestDb()
    seedRun(sqlite, 'run-1', 'running')
    await expect(adapter.recordRunControl('run-1', 'paused', 1_800_000_000_000)).resolves.toBe(true)
    expect(stored(sqlite, 'run-1')).toEqual({ status: 'paused', control_at: 1_800_000_000_000 })
  })

  // On a real account, pause pressed on a terminated run left it `paused` for good.
  it.each(['complete', 'errored', 'terminated'])(
    'leaves a run that is already %s as it was',
    async (status) => {
      const { adapter, sqlite } = createTestDb()
      seedRun(sqlite, 'run-1', status)
      await expect(adapter.recordRunControl('run-1', 'paused', 5)).resolves.toBe(false)
      expect(stored(sqlite, 'run-1')).toEqual({ status, control_at: 0 })
    },
  )

  it('says so of a run that is not there', async () => {
    const { adapter } = createTestDb()
    await expect(adapter.recordRunControl('missing', 'paused', 5)).resolves.toBe(false)
  })
})

describe('a step’s output and tries', () => {
  it('stays out of the list and is read one step at a time, only through its workflow', async () => {
    const { adapter, sqlite } = createTestDb()
    seedRun(sqlite, 'run-1')
    putSteps(sqlite, 'run-1', [
      step({
        id: 'rs-1',
        status: 'complete',
        output: '{"sent":3}',
        attempts: '[{"start":"a","end":"b"}]',
      }),
    ])
    const steps = await adapter.listRunSteps('run-1', 'wf-1')
    expect(steps[0]).not.toHaveProperty('output')
    expect(await adapter.getRunStepExtras('rs-1', 'run-1', 'wf-1')).toEqual({
      output: '{"sent":3}',
      outputTruncated: false,
      attempts: '[{"start":"a","end":"b"}]',
    })
    expect(await adapter.getRunStepExtras('rs-1', 'run-1', 'wf-other')).toBeNull()

    // A step whose output was cut says so.
    putSteps(sqlite, 'run-1', [
      step({ id: 'rs-x', stepName: 'cut', status: 'complete', output: '{"se', outputTruncated: 1 }),
    ])
    expect((await adapter.getRunStepExtras('rs-x', 'run-1', 'wf-1'))!.outputTruncated).toBe(true)
  })
})

describe('a run’s trigger and payload', () => {
  it('keeps them, flags the payload on the run, and reads it only for its workflow and account', async () => {
    const { adapter, sqlite } = createTestDb()
    seedRun(sqlite, 'seed')
    const run = await adapter.createRun({
      id: 'run-2',
      workflowId: 'wf-1',
      versionId: null,
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-2',
      trigger: 'api',
      params: '{"n":1}',
      status: 'queued',
    })
    expect(run.params).toBe('{"n":1}')
    expect(await adapter.getRunDetail('run-2', 'wf-1')).toMatchObject({
      trigger: 'api',
      hasParams: true,
    })
    expect(await adapter.getRunDetail('seed', 'wf-1')).toMatchObject({
      trigger: null,
      hasParams: false,
    })
    expect(await adapter.getRunParams('run-2', 'wf-1')).toEqual({
      params: '{"n":1}',
      contentType: null,
    })
    expect(await adapter.getRunParams('run-2', 'wf-1', 'conn-1')).toEqual({
      params: '{"n":1}',
      contentType: null,
    })
    expect(await adapter.getRunParams('run-2', 'wf-1', 'conn-other')).toBeNull()
    expect(await adapter.getRunParams('run-2', 'wf-other')).toBeNull()
  })

  it('keeps a call’s body type, so it is sent again the same way', async () => {
    const { adapter, sqlite } = createTestDb()
    seedRun(sqlite, 'seed')
    await adapter.createRun({
      id: 'call-1',
      workflowId: 'wf-1',
      versionId: null,
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'call_1',
      trigger: 'api',
      params: '"a=1"',
      contentType: 'application/x-www-form-urlencoded',
      status: 'complete',
    })
    expect(await adapter.getRunParams('call-1', 'wf-1', 'conn-1')).toEqual({
      params: '"a=1"',
      contentType: 'application/x-www-form-urlencoded',
    })
  })
})

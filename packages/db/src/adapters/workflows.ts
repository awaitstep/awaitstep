import { eq, and, asc, isNull, sql } from 'drizzle-orm'
import type { Workflow, WorkflowBuildColumns, WorkflowDeleteOutcome } from '../types.js'
import { boundFields } from './insert-where.js'
import { truthy } from './item-reads.js'
import { lockedLiveVersion, type LiveLockTables } from './live-lock.js'
import { stillDeployed } from './still-deployed.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export class WorkflowsAdapter {
  constructor(
    private db: AnyTable,
    private table: AnyTable,
    private workspacesTable: AnyTable,
    /** What the live-lock rule reads (`workflows` is this adapter's own table). */
    private lockTables: LiveLockTables,
  ) {}

  /**
   * Writes the workflow into `workspaceId` if that workspace is the
   * project's, or into the project's oldest workspace when none is named —
   * an `INSERT … SELECT` over the workspaces table, so the check or the
   * choice and the write are one statement. Null when the named workspace is
   * not the project's.
   */
  async create(data: {
    id: string
    projectId: string
    workspaceId?: string | null
    createdBy: string
    name: string
    description?: string
    kind?: 'workflow' | 'script'
  }): Promise<Workflow | null> {
    const now = new Date().toISOString()
    const row = {
      id: data.id,
      projectId: data.projectId,
      createdBy: data.createdBy,
      name: data.name,
      description: data.description ?? null,
      kind: data.kind ?? 'workflow',
      currentVersionId: null,
      envVars: null,
      triggerCode: null,
      dependencies: null,
      deployConfig: null,
      createdAt: now,
      updatedAt: now,
    }
    const ws = this.workspacesTable
    const fields = { ...boundFields(this.table, row), workspaceId: ws.id }
    const pick = data.workspaceId
      ? and(eq(ws.projectId, data.projectId), eq(ws.id, data.workspaceId))
      : eq(ws.projectId, data.projectId)
    const rows = await this.db
      .insert(this.table)
      .select(
        this.db.select(fields).from(ws).where(pick).orderBy(asc(ws.createdAt), asc(ws.id)).limit(1),
      )
      .returning(this.columns())
    return (rows[0] as Workflow | undefined) ?? null
  }

  /**
   * A workflow as its reads and writes answer it: each column by name, so one
   * added to the table reaches no response until it is listed here.
   */
  private columns() {
    const wf = this.table
    return {
      id: wf.id,
      projectId: wf.projectId,
      workspaceId: wf.workspaceId,
      createdBy: wf.createdBy,
      name: wf.name,
      description: wf.description,
      kind: wf.kind,
      currentVersionId: wf.currentVersionId,
      envVars: wf.envVars,
      triggerCode: wf.triggerCode,
      dependencies: wf.dependencies,
      deployConfig: wf.deployConfig,
      sharedBy: wf.sharedBy,
      sharedAt: wf.sharedAt,
      createdAt: wf.createdAt,
      updatedAt: wf.updatedAt,
    }
  }

  async getById(id: string): Promise<Workflow | null> {
    const rows = await this.db
      .select(this.columns())
      .from(this.table)
      .where(eq(this.table.id, id))
      .limit(1)
    return rows[0] ?? null
  }

  /** The workflow's variables, trigger code, dependencies and legacy deploy config: what a request's scope leaves unread. */
  async getBuildColumns(id: string): Promise<WorkflowBuildColumns | null> {
    const rows: WorkflowBuildColumns[] = await this.db
      .select({
        envVars: this.table.envVars,
        triggerCode: this.table.triggerCode,
        dependencies: this.table.dependencies,
        deployConfig: this.table.deployConfig,
      })
      .from(this.table)
      .where(eq(this.table.id, id))
      .limit(1)
    return rows[0] ?? null
  }

  /**
   * Writes the fields and answers the row as written, in one statement. With
   * `guard`, only while the stored variables are still the text the caller
   * read: the check rides in the UPDATE, so of two editors who read the same
   * variables the second writes nothing. Null when no row was written: the
   * workflow is gone, or its variables changed.
   */
  async update(
    id: string,
    data: {
      name?: string
      description?: string
      currentVersionId?: string | null
      envVars?: string | null
      triggerCode?: string | null
      dependencies?: string | null
      deployConfig?: string | null
    },
    guard?: { storedEnvVars: string | null },
  ): Promise<Workflow | null> {
    // Named columns, never a spread: a workflow's project and workspace are
    // set where it is created or moved between workspaces, never by an edit.
    const {
      name,
      description,
      currentVersionId,
      envVars,
      triggerCode,
      dependencies,
      deployConfig,
    } = data
    const unchanged = guard
      ? guard.storedEnvVars === null
        ? isNull(this.table.envVars)
        : eq(this.table.envVars, guard.storedEnvVars)
      : undefined
    const rows = await this.db
      .update(this.table)
      .set({
        name,
        description,
        currentVersionId,
        envVars,
        triggerCode,
        dependencies,
        deployConfig,
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(this.table.id, id), unchanged))
      .returning(this.columns())
    return (rows[0] as Workflow | undefined) ?? null
  }

  /**
   * Deletes the workflow unless a locked version is live on one of its
   * accounts, or it is still deployed on any (its rows go with it, and its
   * Worker would go on running with nothing left to take it down) — decided
   * in the statement, not on a row read before it. Answers which way it went;
   * `missing` when another delete got there first.
   */
  async delete(id: string): Promise<WorkflowDeleteOutcome> {
    const rows = await this.db
      .delete(this.table)
      .where(
        and(
          eq(this.table.id, id),
          sql`not (${lockedLiveVersion(this.lockTables, id)})`,
          sql`not (${stillDeployed(this.lockTables, { workflowId: id })})`,
        ),
      )
      .returning({ id: this.table.id })
    if (rows.length > 0) return 'deleted'
    const block = await this.deleteBlock(id)
    if (block === null) return 'missing'
    // Neither any more: what refused it went between the two statements. Answered as the lock was.
    return block === 'deployed' ? 'deployed' : 'locked'
  }

  /**
   * What a delete of the workflow would be refused for, read on its own: one
   * statement. The lock is named first, as the delete's dialog names it. Null
   * for a workflow that is gone.
   */
  async deleteBlock(id: string): Promise<'locked' | 'deployed' | 'none' | null> {
    const rows = await this.db
      .select({
        locked: lockedLiveVersion(this.lockTables, id),
        deployed: stillDeployed(this.lockTables, { workflowId: id }),
      })
      .from(this.table)
      .where(eq(this.table.id, id))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return truthy(row.locked) ? 'locked' : truthy(row.deployed) ? 'deployed' : 'none'
  }

  /** A locked version is live on any of its accounts: the shared rule, read on its own. False for a workflow that is gone. */
  async hasLockedLiveVersion(workflowId: string): Promise<boolean> {
    const rows = await this.db
      .select({
        locked: lockedLiveVersion(this.lockTables, workflowId),
      })
      .from(this.table)
      .where(eq(this.table.id, workflowId))
      .limit(1)
    return truthy(rows[0]?.locked)
  }
}

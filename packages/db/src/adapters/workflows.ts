import { eq, desc, and, or, lt, asc, sql } from 'drizzle-orm'
import type { Workflow, WorkflowDeleteOutcome } from '../types.js'
import { boundFields } from './insert-where.js'
import { truthy } from './item-reads.js'
import { lockedLiveVersion, type LiveLockTables } from './live-lock.js'
import { stillDeployed } from './still-deployed.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'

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
      .returning()
    return (rows[0] as Workflow | undefined) ?? null
  }

  async getById(id: string): Promise<Workflow | null> {
    const rows = await this.db.select().from(this.table).where(eq(this.table.id, id)).limit(1)
    return rows[0] ?? null
  }

  async listByProject(
    projectId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<Workflow>> {
    const limit = clampLimit(pagination?.limit)
    const conditions = [eq(this.table.projectId, projectId)]
    if (pagination?.cursor) {
      const { id: cursorId, timestamp } = decodeCursor(pagination.cursor)
      conditions.push(
        or(
          lt(this.table.createdAt, timestamp),
          and(eq(this.table.createdAt, timestamp), lt(this.table.id, cursorId)),
        )!,
      )
    }
    const rows = await this.db
      .select()
      .from(this.table)
      .where(and(...conditions))
      .orderBy(desc(this.table.createdAt), desc(this.table.id))
      .limit(limit + 1)
    return paginateResults(rows, limit, (r) => r.createdAt)
  }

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
  ): Promise<Workflow> {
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
    await this.db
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
      .where(eq(this.table.id, id))
    const updated = await this.getById(id)
    if (!updated) throw new Error(`Workflow ${id} not found`)
    return updated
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

  /** A locked version is live on any of its accounts. */
  hasLockedLiveVersion(workflowId: string): Promise<boolean> {
    return this.readLiveLock(workflowId)
  }

  /** The version live on that account (its newest successful deploy) is locked. */
  isLiveVersionLocked(workflowId: string, connectionId: string): Promise<boolean> {
    return this.readLiveLock(workflowId, connectionId)
  }

  /** The shared rule, read on its own: one statement, false for a workflow that is gone. */
  private async readLiveLock(workflowId: string, connectionId?: string): Promise<boolean> {
    const rows = await this.db
      .select({
        locked: lockedLiveVersion(this.lockTables, workflowId, connectionId),
      })
      .from(this.table)
      .where(eq(this.table.id, workflowId))
      .limit(1)
    return truthy(rows[0]?.locked)
  }
}

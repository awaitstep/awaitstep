import { aliasedTable, and, asc, desc, eq, ne, sql, type SQL } from 'drizzle-orm'
import type {
  CallNotLiveRow,
  CallOptionRow,
  CallTargetInputsRow,
  ResolvedCallTargetRow,
} from '../types.js'
import {
  aliasedFrom,
  fieldOf,
  idList,
  jsonArrayOf,
  jsonArrayOfValues,
  readJsonArray,
  type Dialect,
} from './json-array.js'
import type { OverviewTables } from './overview-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/**
 * The reach rule for calls: `wf` is in the caller's project, and in its
 * workspace or shared to the project. Save, deploy, the picker and the
 * unreachable-call check all read it from here.
 */
export function callReach(caller: AnyTable, wf: AnyTable): SQL {
  return sql`(${caller.projectId} = ${wf.projectId} and (${caller.workspaceId} = ${wf.workspaceId} or ${wf.sharedAt} is not null))`
}

/** A JSON list as the driver returns it (text on sqlite, text here on pg too), or null. */
function jsonListOrNull(value: unknown): unknown[] | null {
  if (value == null) return null
  const list = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  return Array.isArray(list) ? list : null
}

/**
 * What a call node's target picker, a deploy and a save read about the
 * workflows and functions a workflow calls: one statement each, with the
 * reach rule in its joins.
 */
export class CallTargetsAdapter {
  constructor(
    private db: AnyTable,
    private t: OverviewTables,
    private dialect: Dialect,
  ) {}

  /**
   * A version's Trigger node, read in SQL: its declared inputs (JSON) and the
   * method its HTTP trigger answers (null when HTTP is off).
   */
  private triggerOf(v: AnyTable): { inputs: SQL; method: SQL<string | null> } {
    return this.dialect === 'pg'
      ? {
          inputs: sql`((${v.ir})::json->'trigger'->'inputs')::text`,
          method: sql<string | null>`((${v.ir})::json->'trigger'->'http'->>'method')`,
        }
      : {
          inputs: sql`json_extract(${v.ir}, '$.trigger.inputs')`,
          method: sql<string | null>`json_extract(${v.ir}, '$.trigger.http.method')`,
        }
  }

  /** A successful deploy of `wf` on `account` (the newest one is what is live there). */
  private liveOn(wf: AnyTable, account: SQL | unknown, alias: string): SQL {
    const d = aliasedTable(this.t.deployments, alias)
    return sql`exists (select 1 from ${aliasedFrom(d)} where ${d.workflowId} = ${wf.id} and ${d.connectionId} = ${account} and ${d.status} = 'success')`
  }

  /**
   * The workflows (or functions) the caller may call, for its picker: its
   * own workspace's first, then those other workspaces of the project share,
   * by name. Each says where it comes from and the accounts it is live on,
   * with the version live there. Never the caller itself.
   */
  async options(
    workflowId: string,
    organizationId: string,
    kind: 'workflow' | 'script',
    /** Only this one: the picked target a closed picker shows. */
    id?: string,
  ): Promise<CallOptionRow[]> {
    const wf = aliasedTable(this.t.workflows, 'cow')
    const caller = aliasedTable(this.t.workflows, 'coc')
    const p = aliasedTable(this.t.projects, 'cop')
    const ws = aliasedTable(this.t.workspaces, 'cows')
    const d = aliasedTable(this.t.deployments, 'cod')
    const c = aliasedTable(this.t.connections, 'coa')
    const newer = aliasedTable(this.t.deployments, 'con')
    const own = sql`${wf.workspaceId} = ${caller.workspaceId}`
    // Per account, its newest successful deploy: no later success on the same account.
    const liveOn = fieldOf(
      sql`(select ${jsonArrayOf(this.dialect, { account: c.name, version: d.versionNumber }, sql`${c.name}`)} from ${aliasedFrom(d)} inner join ${aliasedFrom(c)} on ${c.id} = ${d.connectionId} where ${d.workflowId} = ${wf.id} and ${d.status} = 'success' and not exists (select 1 from ${aliasedFrom(newer)} where ${newer.workflowId} = ${d.workflowId} and ${newer.connectionId} = ${d.connectionId} and ${newer.status} = 'success' and (${newer.createdAt} > ${d.createdAt} or (${newer.createdAt} = ${d.createdAt} and ${newer.id} > ${d.id}))))`,
    )
    const rows: (Omit<CallOptionRow, 'liveOn'> & { liveOn: unknown })[] = await this.db
      .select({
        id: wf.id,
        name: wf.name,
        sharedFrom: sql<string | null>`case when ${own} then null else ${ws.name} end`,
        workspaceSlug: ws.slug,
        liveOn,
      })
      .from(wf)
      .innerJoin(caller, eq(caller.id, workflowId))
      .innerJoin(p, eq(p.id, wf.projectId))
      .innerJoin(ws, eq(ws.id, wf.workspaceId))
      .where(
        and(
          eq(p.organizationId, organizationId),
          eq(wf.kind, kind),
          ne(wf.id, caller.id),
          callReach(caller, wf),
          id === undefined ? undefined : eq(wf.id, id),
        ),
      )
      .orderBy(desc(sql`case when ${own} then 1 else 0 end`), asc(wf.name), asc(wf.id))
    return rows.map((row) => ({
      ...row,
      liveOn: readJsonArray<CallOptionRow['liveOn'][number]>(row.liveOn),
    }))
  }

  /**
   * For each of `ids` the caller may reach: its name, kind, and its newest
   * successful deploy on `connectionId` (what it is deployed as there, its
   * workflow name and entry class), nulls when it is not live there. An id
   * out of reach, or no workflow of the organization, is left out.
   */
  async resolve(
    workflowId: string,
    organizationId: string,
    connectionId: string,
    ids: readonly string[],
  ): Promise<ResolvedCallTargetRow[]> {
    const asked = [...new Set(ids)]
    if (asked.length === 0) return []
    const wf = aliasedTable(this.t.workflows, 'crw')
    const caller = aliasedTable(this.t.workflows, 'crc')
    const p = aliasedTable(this.t.projects, 'crp')
    const d = aliasedTable(this.t.deployments, 'crd')
    const nd = aliasedTable(this.t.deployments, 'crn')
    const lv = aliasedTable(this.t.workflowVersions, 'crv')
    const newest = sql`(select ${nd.id} from ${aliasedFrom(nd)} where ${nd.workflowId} = ${wf.id} and ${nd.connectionId} = ${connectionId} and ${nd.status} = 'success' order by ${nd.createdAt} desc, ${nd.id} desc limit 1)`
    // The version that deploy shipped: what the target takes there.
    const live = this.triggerOf(lv)
    const rows: (Omit<ResolvedCallTargetRow, 'liveInputs'> & { liveInputs: unknown })[] =
      await this.db
        .select({
          id: wf.id,
          name: wf.name,
          kind: wf.kind,
          serviceName: d.serviceName,
          deployedName: d.deployedName,
          entryClass: d.entryClass,
          liveInputs: live.inputs,
          liveMethod: live.method,
        })
        .from(wf)
        .innerJoin(caller, eq(caller.id, workflowId))
        .innerJoin(p, eq(p.id, wf.projectId))
        .leftJoin(d, eq(d.id, newest))
        .leftJoin(lv, eq(lv.id, d.versionId))
        .where(
          and(
            eq(p.organizationId, organizationId),
            sql`${wf.id} in ${idList(this.dialect, asked)}`,
            callReach(caller, wf),
          ),
        )
    return rows.map((row) => ({ ...row, liveInputs: jsonListOrNull(row.liveInputs) }))
  }

  /**
   * For each of `ids` the caller may reach: its name, kind, and what its
   * current version's Trigger node declares it takes. An id out of reach, no
   * workflow of the organization, or (with `kind`) of another kind, is left out.
   */
  async inputs(
    workflowId: string,
    organizationId: string,
    ids: readonly string[],
    kind?: 'workflow' | 'script',
  ): Promise<CallTargetInputsRow[]> {
    const asked = [...new Set(ids)]
    if (asked.length === 0) return []
    const wf = aliasedTable(this.t.workflows, 'ciw')
    const caller = aliasedTable(this.t.workflows, 'cic')
    const p = aliasedTable(this.t.projects, 'cip')
    const v = aliasedTable(this.t.workflowVersions, 'civ')
    const trigger = this.triggerOf(v)
    const rows: (Omit<CallTargetInputsRow, 'inputs'> & { inputs: unknown })[] = await this.db
      .select({
        id: wf.id,
        name: wf.name,
        kind: wf.kind,
        inputs: trigger.inputs,
        method: trigger.method,
      })
      .from(wf)
      .innerJoin(caller, eq(caller.id, workflowId))
      .innerJoin(p, eq(p.id, wf.projectId))
      .leftJoin(v, eq(v.id, wf.currentVersionId))
      .where(
        and(
          eq(p.organizationId, organizationId),
          sql`${wf.id} in ${idList(this.dialect, asked)}`,
          callReach(caller, wf),
          kind === undefined ? undefined : eq(wf.kind, kind),
        ),
      )
    return rows.map((row) => ({ ...row, inputs: jsonListOrNull(row.inputs) }))
  }

  /**
   * For each of `ids` the caller may reach and is not live everywhere the
   * caller is: its name, the accounts the caller is live on where it isn't,
   * and whether it is live anywhere. What a save warns about.
   */
  async notLive(
    workflowId: string,
    organizationId: string,
    ids: readonly string[],
  ): Promise<CallNotLiveRow[]> {
    const asked = [...new Set(ids)]
    if (asked.length === 0) return []
    const wf = aliasedTable(this.t.workflows, 'cnw')
    const caller = aliasedTable(this.t.workflows, 'cnc')
    const p = aliasedTable(this.t.projects, 'cnp')
    const c = aliasedTable(this.t.connections, 'cna')
    const anywhere = aliasedTable(this.t.deployments, 'cny')
    const missing = sql`${this.liveOn(caller, c.id, 'cnl')} and not ${this.liveOn(wf, c.id, 'cnt')}`
    const missingOn = fieldOf(
      sql`(select ${jsonArrayOfValues(this.dialect, sql`${c.name}`, sql`${c.name}`)} from ${aliasedFrom(c)} where ${missing})`,
    )
    const liveSomewhere = sql`exists (select 1 from ${aliasedFrom(anywhere)} where ${anywhere.workflowId} = ${wf.id} and ${anywhere.status} = 'success' and ${anywhere.connectionId} is not null)`
    const rows: { id: string; name: string; missingOn: unknown; liveAnywhere: number }[] =
      await this.db
        .select({
          id: wf.id,
          name: wf.name,
          missingOn,
          liveAnywhere: sql<number>`case when ${liveSomewhere} then 1 else 0 end`,
        })
        .from(wf)
        .innerJoin(caller, eq(caller.id, workflowId))
        .innerJoin(p, eq(p.id, wf.projectId))
        .where(
          and(
            eq(p.organizationId, organizationId),
            sql`${wf.id} in ${idList(this.dialect, asked)}`,
            callReach(caller, wf),
            sql`(not ${liveSomewhere} or exists (select 1 from ${aliasedFrom(c)} where ${missing}))`,
          ),
        )
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      missingOn: readJsonArray<string>(row.missingOn),
      liveAnywhere: Number(row.liveAnywhere) === 1,
    }))
  }
}

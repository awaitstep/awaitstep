import { sql, type SQL } from 'drizzle-orm'
import type {
  ItemCodeChangesRow,
  ItemNodeTemplateRows,
  ItemNodesRow,
  ItemPlacedNodesRow,
  ItemRunGraphRow,
} from '../item-page-types.js'
import type {
  WorkflowCustomNode,
  WorkflowCustomNodeReach,
  WorkflowCustomNodeTemplate,
} from '../library-types.js'
import { idList, readJsonArray, readJsonObject, type Dialect } from './json-array.js'
import type { LibraryCustomNodesAdapter } from './library-custom-nodes.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

const FROM_ONE = sql`(select 1) as one`

/**
 * The nodes an item's editor draws and generates with: those its graph
 * places, all it may add, the templates of the types named. One statement
 * each, the organization read from the workflow's own project.
 *
 * Raw SQL: JSON documents are unpacked in FROM, which the query builder
 * cannot spell. Every value is bound.
 */
export class ItemNodesAdapter {
  constructor(
    private db: AnyDb,
    private dialect: Dialect,
    private customNodes: LibraryCustomNodesAdapter,
  ) {}

  /** The node types a version places (else the latest save), and the definitions it needs for them. */
  async placed(
    workflowId: string,
    versionId: string | null,
    reach: WorkflowCustomNodeReach,
  ): Promise<ItemPlacedNodesRow> {
    const { ir: _unread, ...placed } = await this.placedIn(
      workflowId,
      reach,
      this.versionIr(workflowId, versionId),
      false,
    )
    return placed
  }

  /**
   * The graph a run took and the definitions its nodes need; the version is
   * found from the run. A call (AwaitStep's own `call_` id, unless the run was
   * started directly: `isCallRun`) has no graph to show, so none is read for
   * it, nor any definition.
   */
  forRun(
    workflowId: string,
    runId: string,
    reach: WorkflowCustomNodeReach,
  ): Promise<ItemRunGraphRow> {
    const ir = sql`(select v.ir from workflow_runs r inner join workflow_versions v on v.id = r.version_id and v.workflow_id = r.workflow_id where r.id = ${runId} and r.workflow_id = ${workflowId} and not (substr(r.instance_id, 1, 5) = 'call_' and (r."trigger" is null or r."trigger" <> 'direct')) limit 1)`
    return this.placedIn(workflowId, reach, ir, true)
  }

  /** The types a graph (`ir`, a scalar subquery) places and their definitions, with the graph itself when asked. */
  private async placedIn(
    workflowId: string,
    reach: WorkflowCustomNodeReach,
    ir: SQL,
    withGraph: boolean,
  ): Promise<ItemRunGraphRow> {
    const types = sql.raw('select type from placed')
    const custom = this.customNodes.definitions(
      workflowId,
      reach,
      sql`('custom:' || n.id) in (${types})`,
    )
    const list =
      this.dialect === 'pg'
        ? sql`(select coalesce(json_agg(type), '[]'::json) from placed)`
        : sql`(select json_group_array(type) from placed)`
    const placed = this.db.$with('placed', {}).as(this.typesOf(ir))
    const rows = await this.db
      .with(placed)
      .select({
        types: list,
        installed: this.installedDefinitions(workflowId, sql`i.node_id in (${types})`),
        custom,
        ...(withGraph && { ir: sql<string | null>`${ir}` }),
      })
      .from(FROM_ONE)
    const row = rows[0] as
      { types: unknown; installed: unknown; custom: unknown; ir?: string | null } | undefined
    return { ir: row?.ir ?? null, types: readJsonArray<string>(row?.types), ...nodesOf(row) }
  }

  /** Every node the organization installed and the Library offers this workflow. */
  async all(workflowId: string, reach: WorkflowCustomNodeReach): Promise<ItemNodesRow> {
    const rows = await this.db
      .select({
        installed: this.installedDefinitions(workflowId),
        custom: this.customNodes.definitions(workflowId, reach),
      })
      .from(FROM_ONE)
    return nodesOf(rows[0])
  }

  /** The templates of the installed node ids and Library items named. */
  async templates(
    workflowId: string,
    named: { nodeIds: string[]; itemIds: string[] },
    reach: WorkflowCustomNodeReach,
  ): Promise<ItemNodeTemplateRows> {
    const field =
      this.dialect === 'pg'
        ? sql`i.bundle::json -> 'templates'`
        : sql`json(json_extract(i.bundle, '$.templates'))`
    const item =
      this.dialect === 'pg'
        ? sql`json_build_object('nodeId', i.node_id, 'templates', ${field})`
        : sql`json_object('nodeId', i.node_id, 'templates', ${field})`
    const rows = await this.db
      .select({
        installed: this.installed(
          workflowId,
          item,
          sql`i.node_id in ${idList(this.dialect, named.nodeIds)}`,
        ),
        custom: this.customNodes.templates(workflowId, named.itemIds, reach),
      })
      .from(FROM_ONE)
    return {
      installed: readJsonArray<ItemNodeTemplateRows['installed'][number]>(rows[0]?.installed),
      custom: readJsonArray<WorkflowCustomNodeTemplate>(rows[0]?.custom),
    }
  }

  /**
   * The stored files' hashes and the latest version. Its graph is read only
   * when the version is not the one `known` names: an idle check reads none.
   */
  async codeChanges(workflowId: string, known: string | null): Promise<ItemCodeChangesRow> {
    const pg = this.dialect === 'pg'
    const object = sql.raw(pg ? 'json_build_object' : 'json_object')
    const file = sql`${object}('path', f.path, 'hash', f.hash)`
    const files = pg
      ? sql`(select coalesce(json_agg(${file} order by f.path), '[]'::json) from workflow_files f where f.workflow_id = ${workflowId})`
      : sql`(select json_group_array(json(${file}) order by f.path) from workflow_files f where f.workflow_id = ${workflowId})`
    // Saving over an undeployed version keeps its id and moves its date.
    const stamp = sql`(v.id || ':' || v.created_at)`
    const version = sql`(select ${object}('id', v.id, 'stamp', ${stamp}, 'ir', case when ${stamp} = ${known ?? ''} then null else v.ir end) from workflow_versions v where v.workflow_id = ${workflowId} order by v.version desc limit 1)`
    const rows = await this.db.select({ files, version }).from(FROM_ONE)
    return {
      files: readJsonArray<ItemCodeChangesRow['files'][number]>(rows[0]?.files),
      version: readJsonObject<NonNullable<ItemCodeChangesRow['version']>>(rows[0]?.version),
    }
  }

  async graph(workflowId: string, versionId: string): Promise<string | null> {
    const ir = sql<
      string | null
    >`(select v.ir from workflow_versions v where v.id = ${versionId} and v.workflow_id = ${workflowId})`
    const rows = await this.db.select({ ir }).from(FROM_ONE)
    return rows[0]?.ir ?? null
  }

  /** The version's graph, else the latest save's, as a scalar subquery. */
  private versionIr(workflowId: string, versionId: string | null): SQL {
    const which = versionId === null ? sql`` : sql` and v.id = ${versionId}`
    return sql`(select v.ir from workflow_versions v where v.workflow_id = ${workflowId}${which} order by v.version desc limit 1)`
  }

  /** The distinct node types a graph (`ir`, a scalar subquery) places. */
  private typesOf(ir: SQL): SQL {
    return this.dialect === 'pg'
      ? sql`select distinct g.n ->> 'type' as type from json_array_elements(${ir}::json -> 'nodes') as g(n) where g.n ->> 'type' is not null`
      : sql`select distinct json_extract(g.value, '$.type') as type from json_each(${ir}, '$.nodes') as g where json_extract(g.value, '$.type') is not null`
  }

  private installedDefinitions(workflowId: string, only?: SQL): SQL {
    const definition =
      this.dialect === 'pg'
        ? sql`i.bundle::json -> 'definition'`
        : sql`json(json_extract(i.bundle, '$.definition'))`
    return this.installed(workflowId, definition, only)
  }

  private installed(workflowId: string, item: SQL, only?: SQL): SQL {
    const items =
      this.dialect === 'pg'
        ? sql`coalesce(json_agg(${item} order by i.installed_at desc, i.id desc), '[]'::json)`
        : sql`json_group_array(json(${item}) order by i.installed_at desc, i.id desc)`
    return sql`(select ${items} from workflows w inner join projects p on p.id = w.project_id inner join installed_nodes i on i.organization_id = p.organization_id where w.id = ${workflowId}${only ? sql` and ${only}` : sql``})`
  }
}

function nodesOf(row: { installed: unknown; custom: unknown } | undefined): ItemNodesRow {
  return {
    installed: readJsonArray<ItemNodesRow['installed'][number]>(row?.installed),
    custom: readJsonArray<WorkflowCustomNode>(row?.custom),
  }
}

import { sql, type SQL } from 'drizzle-orm'
import type {
  AssistantMentionRow,
  AssistantMentionScope,
  AssistantMentionStore,
  AssistantNodeRow,
  AssistantPerson,
} from '../assistant-types.js'
import { idList, jsonWhole, type Dialect } from './json-array.js'
import type { RoleFields } from './role-fields.js'
import { containsText, startsWith } from './text-search.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any

/**
 * What a message to the Assistant can point to. One statement each, raw SQL:
 * the query builder can't spell a union, or a graph unpacked, in FROM. Every
 * value is bound.
 */
export class AssistantMentionsAdapter implements AssistantMentionStore {
  constructor(
    private db: AnyDb,
    private roles: RoleFields,
    private dialect: Dialect,
  ) {}

  search(
    scope: AssistantMentionScope,
    { search, except, limit }: { search: string; except?: string; limit: number },
  ): Promise<AssistantMentionRow[]> {
    return this.usable(
      scope,
      (id, name) =>
        sql`${this.named(name, search)}${except === undefined ? sql`` : sql` and ${id} <> ${except}`}`,
      search,
      limit,
    )
  }

  async find(scope: AssistantMentionScope, ids: readonly string[]): Promise<AssistantMentionRow[]> {
    const asked = [...new Set(ids)]
    if (asked.length === 0) return []
    return this.usable(
      scope,
      (id) => sql`${id} in ${idList(this.dialect, asked)}`,
      '',
      asked.length,
    )
  }

  async nodes(
    person: AssistantPerson,
    workflowId: string,
    { search, limit }: { search: string; limit: number },
  ): Promise<AssistantNodeRow[]> {
    const pg = this.dialect === 'pg'
    const visible = this.roles.workflowVisible(person.userId, sql`w.workspace_id`)
    const latest = sql`(select v.ir from workflow_versions v inner join workflows w on w.id = v.workflow_id inner join projects p on p.id = w.project_id where v.workflow_id = ${workflowId} and p.organization_id = ${person.organizationId} and ${visible} order by v.version desc limit 1)`
    const field = (key: 'id' | 'name' | 'type') =>
      pg ? sql.raw(`g.n ->> '${key}'`) : sql.raw(`json_extract(g.value, '$.${key}')`)
    const nodes = pg
      ? sql`latest inner join lateral json_array_elements(${jsonWhole(sql`latest.ir`)} -> 'nodes') as g(n) on true`
      : sql`latest, json_each(latest.ir, '$.nodes') as g`
    const trigger = pg
      ? sql`json_typeof(${jsonWhole(sql`latest.ir`)} -> 'trigger') = 'object'`
      : sql`json_type(latest.ir, '$.trigger') = 'object'`
    const all = sql`(with latest as (select ${latest} as ir) select 'node' as kind, ${field('id')} as id, ${field('name')} as name, ${field('type')} as type from ${nodes} union all select 'trigger', 'trigger', 'Trigger', 'trigger' from latest where ${trigger}) as m`
    return this.db
      .select({
        kind: sql`m.kind`,
        id: sql`m.id`,
        name: sql`m.name`,
        type: sql`m.type`,
      })
      .from(all)
      .where(sql`m.name <> '' and ${this.named(sql`m.name`, search)}`)
      .orderBy(sql`case when m.type = 'step' then 0 else 1 end`, ...this.byName(search))
      .limit(limit)
  }

  /** The workflows and modules that can be used in the scope and that the person can open. */
  private usable(
    { userId, projectId, workspaceId }: AssistantMentionScope,
    only: (id: SQL, name: SQL) => SQL,
    search: string,
    limit: number,
  ): Promise<AssistantMentionRow[]> {
    const here = workspaceId ?? ''
    // The scope's own workspace was opened to ask this: only the others are checked.
    const shared = sql`(w.shared_at is not null and ${this.roles.workflowVisible(userId, sql`w.workspace_id`)})`
    const workflows = sql`select case when w.kind = 'script' then 'function' else 'workflow' end as kind, w.id as id, w.name as name from workflows w where w.project_id = ${projectId} and (w.workspace_id = ${here} or ${shared}) and ${only(sql`w.id`, sql`w.name`)}`
    const modules = sql`select 'module', i.id, i.name from library_items i where i.project_id = ${projectId} and (i.workspace_id is null or i.workspace_id = ${here}) and i.kind = 'module' and exists (select 1 from library_versions v where v.item_id = i.id) and ${only(sql`i.id`, sql`i.name`)}`
    return this.db
      .select({ kind: sql`m.kind`, id: sql`m.id`, name: sql`m.name` })
      .from(sql`(${workflows} union all ${modules}) as m`)
      .orderBy(...this.byName(search))
      .limit(limit)
  }

  private named(name: SQL, search: string): SQL {
    return search === '' ? sql`1 = 1` : containsText(this.dialect, name, search)
  }

  /** Names that begin with what was typed come first. */
  private byName(search: string): SQL[] {
    const first =
      search === ''
        ? []
        : [sql`case when ${startsWith(sql`lower(m.name)`, search.toLowerCase())} then 0 else 1 end`]
    return [...first, sql`lower(m.name)`, sql`m.id`]
  }
}

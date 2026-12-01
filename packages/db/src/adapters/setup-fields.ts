import { aliasedTable, sql, type SQL } from 'drizzle-orm'
import { isProjectsAccount, type ReachTables } from './connection-reach.js'
import { aliasedFrom, type Dialect } from './json-array.js'
import { reachesProject, type VariableReachTables } from './variable-reach.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface SetupTables extends VariableReachTables, ReachTables {
  connections: AnyTable
  envVars: AnyTable
  apiKeys: AnyTable
  apiKeyProjects: AnyTable
}

/** What a project has set up, as the subqueries its welcome and its dialogs each pick from. */
export class SetupFields {
  constructor(
    private t: SetupTables,
    private dialect: Dialect,
  ) {}

  /** One of the project's Cloudflare accounts has a token that works and hasn't expired. */
  cloudflareConnected(p: AnyTable, now: string): SQL {
    const c = aliasedTable(this.t.connections, 'psc')
    return sql`exists (select 1 from ${aliasedFrom(c)} where ${c.organizationId} = ${p.organizationId} and ${c.provider} = 'cloudflare' and ${isProjectsAccount(this.dialect, this.t, c, p.id)} and ${c.tokenStatus} <> 'invalid' and (${c.tokenExpiresAt} is null or ${c.tokenExpiresAt} > ${now}))`
  }

  /** The organization variables it inherits: those it doesn't set itself. */
  orgVariables(p: AnyTable): SQL<number> {
    const ov = aliasedTable(this.t.envVars, 'psov')
    const pv = aliasedTable(this.t.envVars, 'pspv')
    return sql<number>`(select count(*) from ${aliasedFrom(ov)} where ${ov.organizationId} = ${p.organizationId} and ${ov.projectId} is null and ${ov.workspaceId} is null and ${reachesProject(this.dialect, this.t, ov, p.id)} and not exists (select 1 from ${aliasedFrom(pv)} where ${this.ownVariable(pv, p)} and ${pv.name} = ${ov.name}))`.mapWith(
      Number,
    )
  }

  projectVariables(p: AnyTable): SQL<number> {
    const pv = aliasedTable(this.t.envVars, 'pspv')
    return sql<number>`(select count(*) from ${aliasedFrom(pv)} where ${this.ownVariable(pv, p)})`.mapWith(
      Number,
    )
  }

  /** The project's live keys. */
  projectKeys(p: AnyTable, now: string): SQL<number> {
    const k = aliasedTable(this.t.apiKeys, 'psk')
    const akp = aliasedTable(this.t.apiKeyProjects, 'pskp')
    return sql<number>`(select count(*) from ${aliasedFrom(k)} where ${k.level} = 'project' and ${k.revokedAt} is null and (${k.expiresAt} is null or ${k.expiresAt} > ${now}) and exists (select 1 from ${aliasedFrom(akp)} where ${akp.keyId} = ${k.id} and ${akp.projectId} = ${p.id} and ${akp.revokedAt} is null))`.mapWith(
      Number,
    )
  }

  private ownVariable(v: AnyTable, p: AnyTable): SQL {
    return sql`${v.projectId} = ${p.id} and ${v.workspaceId} is null`
  }
}

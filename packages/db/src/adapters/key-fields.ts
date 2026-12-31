import { aliasedTable, and, eq, or, sql, type SQL } from 'drizzle-orm'
import { aliasedFrom } from './json-array.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

/** The tables keys are written and read with; the access ones are absent in app-only test schemas. */
export interface ApiKeyTables {
  apiKeys: AnyTable
  apiKeyProjects: AnyTable
  apiKeyWorkspaces: AnyTable
  projects: AnyTable
  workspaces?: AnyTable
  user?: AnyTable
  member?: AnyTable
  projectMembers?: AnyTable
  workspaceMembers?: AnyTable
  /** Absent from a schema with app tables only: a key's reach then lists no organization. */
  organization?: AnyTable
}

/** Where a key lives and what it reaches, as conditions every key read and revoke shares. */
export class KeyFields {
  constructor(private t: ApiKeyTables) {}

  /** EXISTS a live (unrevoked) project slice of key `kId` for `projectId`. */
  liveProjectSlice(kId: SQL | unknown, projectId: SQL | unknown): SQL {
    const a = aliasedTable(this.t.apiKeyProjects, 'lps')
    return sql`exists (select 1 from ${aliasedFrom(a)} where ${a.keyId} = ${kId} and ${a.projectId} = ${projectId} and ${a.revokedAt} is null)`
  }

  /** EXISTS a live workspace slice of key `kId` for `workspaceId`. */
  liveWorkspaceSlice(kId: SQL | unknown, workspaceId: SQL | unknown): SQL {
    const a = aliasedTable(this.t.apiKeyWorkspaces, 'lws')
    return sql`exists (select 1 from ${aliasedFrom(a)} where ${a.keyId} = ${kId} and ${a.workspaceId} = ${workspaceId} and ${a.revokedAt} is null)`
  }

  /** How many project rows key `kId` has in all (revoked included): its home turns on >1. */
  totalProjectCount(kId: SQL | unknown): SQL<number> {
    const a = aliasedTable(this.t.apiKeyProjects, 'tpc')
    return sql<number>`(select count(*) from ${aliasedFrom(a)} where ${a.keyId} = ${kId})`.mapWith(
      Number,
    )
  }

  totalWorkspaceCount(kId: SQL | unknown): SQL<number> {
    const a = aliasedTable(this.t.apiKeyWorkspaces, 'twc')
    return sql<number>`(select count(*) from ${aliasedFrom(a)} where ${a.keyId} = ${kId})`.mapWith(
      Number,
    )
  }

  /** The single project of a one-project key, as a scalar — for home-at-project checks. */
  soleProjectId(kId: SQL | unknown): SQL {
    const a = aliasedTable(this.t.apiKeyProjects, 'spi')
    return sql`(select ${a.projectId} from ${aliasedFrom(a)} where ${a.keyId} = ${kId} limit 1)`
  }

  soleWorkspaceId(kId: SQL | unknown): SQL {
    const a = aliasedTable(this.t.apiKeyWorkspaces, 'swi')
    return sql`(select ${a.workspaceId} from ${aliasedFrom(a)} where ${a.keyId} = ${kId} limit 1)`
  }

  /**
   * Whether workspace-level key `kId` belongs to project `projectId` — its
   * workspaces are all of one project, so a multi-workspace key's home is that
   * project. One matching workspace is enough.
   */
  workspaceKeyInProject(kId: SQL | unknown, projectId: SQL | unknown): SQL {
    const a = aliasedTable(this.t.apiKeyWorkspaces, 'wkp')
    const w = aliasedTable(this.t.workspaces, 'wkpw')
    return sql`exists (select 1 from ${aliasedFrom(a)} inner join ${aliasedFrom(w)} on ${w.id} = ${a.workspaceId} where ${a.keyId} = ${kId} and ${w.projectId} = ${projectId})`
  }

  /**
   * Keys with a scope row (a revoked one too) in one of the places named: the
   * project itself, the workspace itself, or any workspace of a project.
   * Every key a place's list shows has such a row, so naming them beside the
   * list's own condition changes no answer; it lets the statement reach its
   * keys through the scope rows' indexes instead of passing over every key
   * there is, in every organization.
   */
  scopedTo(
    k: AnyTable,
    places: {
      projectId?: SQL | unknown
      workspaceId?: SQL | unknown
      workspacesOfProjectId?: SQL | unknown
    },
  ): SQL {
    const rows: SQL[] = []
    if (places.projectId !== undefined) {
      const a = aliasedTable(this.t.apiKeyProjects, 'skp')
      rows.push(
        sql`select ${a.keyId} from ${aliasedFrom(a)} where ${a.projectId} = ${places.projectId}`,
      )
    }
    if (places.workspaceId !== undefined) {
      const a = aliasedTable(this.t.apiKeyWorkspaces, 'skw')
      rows.push(
        sql`select ${a.keyId} from ${aliasedFrom(a)} where ${a.workspaceId} = ${places.workspaceId}`,
      )
    }
    if (places.workspacesOfProjectId !== undefined) {
      const a = aliasedTable(this.t.apiKeyWorkspaces, 'skpw')
      const w = aliasedTable(this.t.workspaces, 'skpp')
      rows.push(
        sql`select ${a.keyId} from ${aliasedFrom(a)} inner join ${aliasedFrom(w)} on ${w.id} = ${a.workspaceId} where ${w.projectId} = ${places.workspacesOfProjectId}`,
      )
    }
    return sql`${k.id} in (${sql.join(rows, sql` union all `)})`
  }

  /** The organization's own keys, and its multi-project keys. */
  homedAtOrganization(k: AnyTable): SQL {
    return or(
      eq(k.level, 'organization'),
      and(eq(k.level, 'project'), sql`${this.totalProjectCount(k.id)} > 1`),
    )!
  }

  /** The project's single-project keys, and its multi-workspace keys. */
  homedAtProject(k: AnyTable, projectId: SQL | unknown): SQL {
    return or(
      and(
        eq(k.level, 'project'),
        sql`${this.totalProjectCount(k.id)} = 1`,
        sql`${this.soleProjectId(k.id)} = ${projectId}`,
      ),
      and(
        eq(k.level, 'workspace'),
        sql`${this.totalWorkspaceCount(k.id)} > 1`,
        this.workspaceKeyInProject(k.id, projectId),
      ),
    )!
  }

  /** The workspace's single-workspace keys. */
  homedAtWorkspace(k: AnyTable, workspaceId: SQL | unknown): SQL {
    return and(
      eq(k.level, 'workspace'),
      sql`${this.totalWorkspaceCount(k.id)} = 1`,
      sql`${this.soleWorkspaceId(k.id)} = ${workspaceId}`,
    )!
  }

  /** Multi-project keys with a live slice in the project. */
  reachingProject(k: AnyTable, projectId: SQL | unknown): SQL {
    return and(
      eq(k.level, 'project'),
      sql`${this.totalProjectCount(k.id)} > 1`,
      this.liveProjectSlice(k.id, projectId),
    )!
  }

  /** Multi-workspace keys with a live slice in the workspace. */
  sharedWithWorkspace(k: AnyTable, workspaceId: SQL | unknown): SQL {
    return and(
      eq(k.level, 'workspace'),
      sql`${this.totalWorkspaceCount(k.id)} > 1`,
      this.liveWorkspaceSlice(k.id, workspaceId),
    )!
  }

  /** Project keys with a live slice in the project: they work in every workspace of it. */
  worksInProject(k: AnyTable, projectId: SQL | unknown): SQL {
    return and(eq(k.level, 'project'), this.liveProjectSlice(k.id, projectId))!
  }
}

/**
 * How many live keys work in the project: its project-level keys with an
 * unrevoked slice there, counted from the slices (one row a key).
 */
export function liveProjectKeyCount(
  t: Pick<ApiKeyTables, 'apiKeys' | 'apiKeyProjects'>,
  projectId: SQL | unknown,
  now: string,
): SQL {
  const k = aliasedTable(t.apiKeys, 'psk')
  const akp = aliasedTable(t.apiKeyProjects, 'pskp')
  return sql`(select count(*) from ${aliasedFrom(akp)} inner join ${aliasedFrom(k)} on ${k.id} = ${akp.keyId} where ${akp.projectId} = ${projectId} and ${akp.revokedAt} is null and ${k.level} = 'project' and ${k.revokedAt} is null and (${k.expiresAt} is null or ${k.expiresAt} > ${now}))`
}

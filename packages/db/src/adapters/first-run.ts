import { and, asc, eq, isNull, sql, type SQL } from 'drizzle-orm'
import type { FirstPlaceInsert, FirstPlaceResult, FirstPlaceSlugs } from '../types.js'
import { atomicallyReturning } from './atomic.js'
import { insertWhereQuery } from './insert-where.js'
import { newProjectRows } from './project-rows.js'
import { startsWith } from './text-search.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

export interface FirstRunTables {
  user: AnyTable
  organization: AnyTable
  member: AnyTable
  projects: AnyTable
  workspaces: AnyTable
}

/**
 * The end of the first-run screens for someone nobody invited: their name,
 * and an organization with a project to start in.
 */
export class FirstRunAdapter {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private db: any,
    private t: FirstRunTables,
  ) {}

  /**
   * Writes it all as one unit, once per person. The stamp comes first: a
   * second request waits for the first one's, finds it taken, and makes
   * nothing. The organization hangs on this request's own stamp and on the
   * person being in none yet; every later row hangs on the organization.
   */
  async createFirstPlace(data: FirstPlaceInsert, now: Date): Promise<FirstPlaceResult> {
    const { user: u, organization: o, member: m, projects: p, workspaces: w } = this.t
    const at = now.toISOString()
    const { project, workspace } = newProjectRows(
      {
        id: data.project.id,
        organizationId: data.organization.id,
        name: data.project.name,
        slug: data.project.slug,
        defaultWorkspaceId: data.project.defaultWorkspaceId,
        createdBy: data.userId,
      },
      at,
    )
    const member = {
      id: data.memberId,
      userId: data.userId,
      organizationId: data.organization.id,
      role: 'owner',
      createdAt: at,
    }
    const stampedNow = and(
      eq(u.id, data.userId),
      eq(u.onboardedAt, at),
      sql`not exists (select 1 from ${m} where ${m.userId} = ${data.userId})`,
    ) as SQL
    const made = eq(o.id, data.organization.id)

    const [, organizations] = await atomicallyReturning<{ id: string }>(this.db, (tx) => [
      tx
        .update(u)
        .set({ name: data.userName, onboardedAt: at, updatedAt: at })
        .where(and(eq(u.id, data.userId), isNull(u.onboardedAt)))
        .returning({ id: u.id }),
      insertWhereQuery(tx, o, { ...data.organization, createdAt: at }, u, stampedNow),
      insertWhereQuery(tx, m, member, o, made),
      insertWhereQuery(tx, p, project, o, made),
      insertWhereQuery(tx, w, workspace, o, made),
    ])
    if ((organizations?.length ?? 0) > 0) {
      return {
        created: true,
        place: {
          organization: data.organization.slug,
          project: data.project.slug,
          projectId: data.project.id,
        },
      }
    }
    return { created: false, place: await this.ownPlace(data.userId) }
  }

  /** Every organization's slug beginning with `prefix`: slugs are unique across the install. */
  async organizationSlugs(prefix: string): Promise<string[]> {
    const o = this.t.organization
    const rows: { slug: string }[] = await this.db
      .select({ slug: o.slug })
      .from(o)
      .where(startsWith(o.slug, prefix))
    return rows.map((row) => row.slug)
  }

  /** The first organization the person owns, and its first project. */
  private async ownPlace(userId: string): Promise<FirstPlaceSlugs | null> {
    const { organization: o, member: m, projects: p } = this.t
    const rows: FirstPlaceSlugs[] = await this.db
      .select({ organization: o.slug, project: p.slug, projectId: p.id })
      .from(m)
      .innerJoin(o, eq(o.id, m.organizationId))
      .leftJoin(p, eq(p.organizationId, o.id))
      .where(and(eq(m.userId, userId), eq(m.role, 'owner')))
      .orderBy(asc(m.createdAt), asc(p.createdAt))
      .limit(1)
    return rows[0] ?? null
  }
}

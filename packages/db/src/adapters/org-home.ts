import { aliasedTable, and, desc, eq, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import type { HomeProjectRow, HomeProjectsQuery } from '../org-home-types.js'
import { decodeCursor, paginateResults, type PaginatedResult } from '../pagination.js'
import { aliasedFrom, fieldOf, readJsonArray, jsonArrayOf, type Dialect } from './json-array.js'
import { OverviewFields, type OverviewTables } from './overview-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

const PAGE = 24
// As many as a card's avatar stack shows.
const FIRST_FACES = 3

type Read = Omit<HomeProjectRow, 'workspaces' | 'people' | 'current'> & {
  createdAt: string
  workspaces: unknown
  peopleCount: number
  people: unknown
  isCurrent: number
}

/** The org home's cards: one statement a page, cut to the places the viewer can open. */
export class OrgHomeAdapter {
  private fields: OverviewFields

  constructor(
    private db: AnyTable,
    private t: OverviewTables,
    private dialect: Dialect,
  ) {
    this.fields = new OverviewFields(t, dialect)
  }

  async projects(
    organizationId: string,
    viewerId: string,
    { search, recent, cursor }: HomeProjectsQuery,
  ): Promise<PaginatedResult<HomeProjectRow>> {
    const p = aliasedTable(this.t.projects, 'ohp')
    const viewer = { userId: viewerId, organizationId }
    const current = this.current(organizationId, viewerId, recent)
    const isCurrent = current ? sql`case when ${p.id} = ${current} then 1 else 0 end` : sql`0`
    const faces = this.fields.projectFaces(p.id, viewer, FIRST_FACES)
    const health = this.fields.projectHealth(p.id, viewer)
    const rows: Read[] = await this.db
      .select({
        id: p.id,
        slug: p.slug,
        name: p.name,
        description: p.description,
        createdAt: p.createdAt,
        workspaces: fieldOf(this.workspaces(p, viewerId, organizationId)),
        workflows: fieldOf(health.workflows),
        failing: fieldOf(health.failing),
        lastRunAt: fieldOf(health.lastRunAt),
        peopleCount: fieldOf(faces.count),
        people: fieldOf(faces.people),
        isCurrent: sql<number>`${isCurrent}`.mapWith(Number),
      })
      .from(p)
      .where(
        and(
          this.open(p, organizationId, viewerId),
          search ? this.matches(p, viewerId, organizationId, search) : undefined,
          cursor ? this.after(p, current, cursor) : undefined,
        ),
      )
      .orderBy(...(current ? [desc(isCurrent)] : []), desc(p.createdAt), desc(p.id))
      .limit(PAGE + 1)
    const { data, nextCursor } = paginateResults(rows, PAGE, (row) => row.createdAt)
    return {
      nextCursor,
      data: data.map(({ createdAt: _, peopleCount, people, isCurrent: mark, ...row }) => ({
        ...row,
        workspaces: readJsonArray(row.workspaces),
        people: { count: peopleCount, first: readJsonArray(people) },
        current: mark === 1,
      })),
    }
  }

  private open(p: AnyTable, organizationId: string, viewerId: string): SQL {
    return and(
      eq(p.organizationId, organizationId),
      this.fields.roles.projectVisible(viewerId, { organizationId, projectId: p.id }),
    )!
  }

  /** The first of `recent` the viewer can open, searched or not. */
  private current(organizationId: string, viewerId: string, recent: string[]): SQL | null {
    if (recent.length === 0) return null
    const c = aliasedTable(this.t.projects, 'ohc')
    const rank = recent.map((slug, i) => sql`when ${slug} then ${sql.raw(String(i))}`)
    const slugs = sql.join(
      recent.map((slug) => sql`${slug}`),
      sql`, `,
    )
    return sql`(select ${c.id} from ${aliasedFrom(c)} where ${this.open(c, organizationId, viewerId)} and ${c.slug} in (${slugs}) order by case ${c.slug} ${sql.join(rank, sql` `)} end limit 1)`
  }

  /** The rows after `cursor`. The current project led the first page and is not repeated. */
  private after(p: AnyTable, current: SQL | null, cursor: string): SQL {
    const { id, timestamp } = decodeCursor(cursor)
    const older = or(lt(p.createdAt, timestamp), and(eq(p.createdAt, timestamp), lt(p.id, id)))!
    return current ? and(older, ne(p.id, sql`coalesce(${current}, '')`))! : older
  }

  private matches(p: AnyTable, viewerId: string, organizationId: string, search: string): SQL {
    const w = aliasedTable(this.t.workspaces, 'ohs')
    const pattern = `%${search.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`)}%`
    const like = (name: SQL | unknown) => sql`lower(${name}) like ${pattern} escape '\\'`
    return sql`(${like(p.name)} or exists (select 1 from ${aliasedFrom(w)} where ${w.projectId} = ${p.id} and ${like(w.name)} and ${this.opens(p, w, viewerId, organizationId)}))`
  }

  private workspaces(p: AnyTable, viewerId: string, organizationId: string): SQL {
    const w = aliasedTable(this.t.workspaces, 'ohw')
    const list = jsonArrayOf(
      this.dialect,
      { id: w.id, name: w.name, colour: w.colour },
      sql`${w.createdAt}, ${w.id}`,
    )
    return sql`(select ${list} from ${aliasedFrom(w)} where ${w.projectId} = ${p.id} and ${this.opens(p, w, viewerId, organizationId)})`
  }

  private opens(p: AnyTable, w: AnyTable, viewerId: string, organizationId: string): SQL {
    return sql`${this.fields.roles.workspaceRoleOf(viewerId, { organizationId, projectId: p.id, workspaceId: w.id })} is not null`
  }
}

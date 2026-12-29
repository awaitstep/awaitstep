import { aliasedTable, and, eq, sql, type SQL } from 'drizzle-orm'
import type {
  AssistantPerson,
  AssistantProposalOfChat,
  AssistantProposalRead,
  AssistantProposalStore,
  AssistantProposalWrite,
} from '../assistant-types.js'
import { boundFields } from './insert-where.js'
import { aliasedFrom, fieldOf } from './json-array.js'
import type { RoleFields } from './role-fields.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTable = any

interface ProposalTables {
  assistantProposals: AnyTable
  assistantTurns: AnyTable
  assistantChats: AnyTable
  assistantUndo: AnyTable
  workflows: AnyTable
  workflowVersions: AnyTable
  workspaces: AnyTable
  projects: AnyTable
}

/** Whether one of a proposal's changes is undecided. Every quote inside a name is escaped, so only the key itself matches. */
export function hasWaiting(changes: unknown): SQL {
  return sql`${changes} like '%"state":"waiting"%'`
}

/** What the Assistant would change, beside the workflows it would change: one row per person and workflow. */
export class AssistantProposalsAdapter implements AssistantProposalStore {
  constructor(
    private db: AnyTable,
    private t: ProposalTables,
    private roles: RoleFields,
  ) {}

  async read(
    userId: string,
    workflowId: string,
    turnId: string | null,
  ): Promise<AssistantProposalRead> {
    const { assistantProposals: p, workflows: w } = this.t
    const version = aliasedTable(this.t.workflowVersions, 'apv')
    const kept = aliasedTable(this.t.assistantUndo, 'apu')
    const firstOfTurn = turnId
      ? sql` or exists (select 1 from ${aliasedFrom(kept)} where ${kept.turnId} = ${turnId} and ${kept.workflowId} = ${w.id})`
      : sql``
    const rows = await this.db
      .select({
        turnId: p.turnId,
        content: p.content,
        changes: p.changes,
        revision: p.revision,
        direct: fieldOf(
          sql`case when not exists (select 1 from ${aliasedFrom(version)} where ${version.workflowId} = ${w.id})${firstOfTurn} then 1 else 0 end`,
        ),
      })
      .from(w)
      .leftJoin(p, and(eq(p.workflowId, w.id), eq(p.userId, userId)))
      .where(eq(w.id, workflowId))
      .limit(1)
    const row = rows[0]
    if (!row) return { direct: true, proposal: null }
    const { direct, ...proposal } = row
    return { direct: Number(direct) === 1, proposal: proposal.revision === null ? null : proposal }
  }

  async write({ opened, whileRunning, ...row }: AssistantProposalWrite): Promise<boolean> {
    const { assistantProposals: p, assistantTurns, workflows: w } = this.t
    const turn = aliasedTable(assistantTurns, 'apt')
    // Stopped meanwhile: nothing more is written for it.
    const going: SQL | undefined = whileRunning
      ? sql`exists (select 1 from ${aliasedFrom(turn)} where ${turn.id} = ${row.turnId} and ${turn.status} = 'running')`
      : undefined
    const rows = await (opened === null
      ? this.db
          .insert(p)
          .select(
            this.db
              .select(boundFields(p, { ...row }))
              .from(w)
              .where(and(eq(w.id, row.workflowId), going)),
          )
          .onConflictDoNothing({ target: [p.workflowId, p.userId] })
          .returning({ revision: p.revision })
      : this.db
          .update(p)
          .set({
            turnId: row.turnId,
            content: row.content,
            changes: row.changes,
            revision: row.revision,
            updatedAt: row.updatedAt,
          })
          .where(
            and(
              eq(p.workflowId, row.workflowId),
              eq(p.userId, row.userId),
              eq(p.revision, opened),
              going,
            ),
          )
          .returning({ revision: p.revision }))
    return rows.length > 0
  }

  async ofChat(person: AssistantPerson, chatId: string): Promise<AssistantProposalOfChat[]> {
    const { assistantProposals: p, workflows: w, workspaces: s, projects: o } = this.t
    const chat = aliasedTable(this.t.assistantChats, 'apc')
    const turn = aliasedTable(this.t.assistantTurns, 'apn')
    return this.db
      .select({
        workflowId: p.workflowId,
        workflowName: w.name,
        project: o.slug,
        workspace: s.slug,
        turnId: p.turnId,
        changes: p.changes,
        revision: p.revision,
      })
      .from(p)
      .innerJoin(w, eq(w.id, p.workflowId))
      .innerJoin(s, eq(s.id, w.workspaceId))
      .innerJoin(o, eq(o.id, s.projectId))
      .where(
        and(
          eq(p.userId, person.userId),
          eq(o.organizationId, person.organizationId),
          this.roles.workflowVisible(person.userId, sql`${w.workspaceId}`),
          // Its own, and what an earlier chat left waiting in the workflow it is about.
          sql`exists (select 1 from ${aliasedFrom(chat)} where ${chat.id} = ${chatId} and ${chat.userId} = ${person.userId} and ${chat.organizationId} = ${person.organizationId} and (${chat.workflowId} = ${p.workflowId} or exists (select 1 from ${aliasedFrom(turn)} where ${turn.id} = ${p.turnId} and ${turn.chatId} = ${chat.id})))`,
        ),
      )
  }
}

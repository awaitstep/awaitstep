import type { ReactNode } from 'react'
import { Check, X } from 'lucide-react'
import type { AssistantProposal, AssistantProposedChange } from '@awaitstep/ir'
import type { Decisions, RefusedDecision } from '../../data/dashboard/assistant-proposals'
import { waitingOf } from '../../lib/assistant/proposals'
import { needsWords } from '../../lib/assistant/proposal-words'
import { itemPath } from '../../lib/dashboard-paths'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { ProblemCard } from './problem-card'
import { useThisChat } from './use-chat'

const CHANGE = { new: 'New', changed: 'Changed', removed: 'Removed' } as const

interface ProposedChangesProps {
  proposal: AssistantProposal
  /** The chat shows several workflows' changes: each says whose they are. */
  named: boolean
  /** Its changes can be decided here, now. */
  open: boolean
  decisions: Decisions
}

/** What Steppy would change in one workflow, a row each, with the person's answer. */
export function ProposedChanges({ proposal, named, open, decisions }: ProposedChangesProps) {
  const refused = decisions.refused?.workflowId === proposal.workflowId ? decisions.refused : null
  const alone = proposal.changes.length === 1
  return (
    <div className="flex flex-col gap-2">
      {named && <p className="text-xs text-muted-foreground">{proposal.workflowName}</p>}
      <ul className="divide-y divide-border rounded-lg border border-border bg-background">
        {proposal.changes.map((change) => (
          <ChangeRow
            key={change.id}
            proposal={proposal}
            change={change}
            open={open && !alone}
            refused={refused}
            decisions={decisions}
          />
        ))}
      </ul>
      {refused?.refusal.problem === 'changed' && (
        <p role="alert" className="text-xs text-status-warning">
          The workflow was edited after Steppy’s changes. Review them again.
        </p>
      )}
    </div>
  )
}

interface ChangeRowProps {
  proposal: AssistantProposal
  change: AssistantProposedChange
  open: boolean
  refused: RefusedDecision | null
  decisions: Decisions
}

function ChangeRow({ proposal, change, open, refused, decisions }: ChangeRowProps) {
  const { working } = useThisChat()
  const { id, name, state } = change
  const off = working || decisions.busy

  function handleKeep() {
    void decisions.decide(proposal, 'keep', [id])
  }

  function handleDiscard() {
    void decisions.decide(proposal, 'discard', [id])
  }

  return (
    <li className="flex flex-col">
      <div className="flex min-h-11 items-center gap-2 pl-3 pr-1 text-[13px] md:min-h-8.5 md:pl-2.5">
        <ChangeName proposal={proposal} change={change} />
        <span className="flex-1 whitespace-nowrap text-xs text-muted-foreground">
          {CHANGE[change.change]}
        </span>
        {state !== 'waiting' && (
          <span className="pr-1.5 text-xs text-muted-foreground">
            {state === 'kept' ? 'Kept' : 'Discarded'}
          </span>
        )}
        {state === 'waiting' && open && (
          <span className="flex shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="Discard"
              aria-label={`Discard ${name}`}
              onClick={handleDiscard}
              disabled={off}
            >
              <X aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="Keep"
              aria-label={`Keep ${name}`}
              onClick={handleKeep}
              disabled={off}
            >
              <Check aria-hidden="true" />
            </Button>
          </span>
        )}
      </div>
      {change.settings && <SettingsChanged settings={change.settings} />}
      {state === 'waiting' && refused && (
        <RowQuestion proposal={proposal} id={id} refused={refused} decisions={decisions} />
      )}
    </li>
  )
}

/** Every setting that would change, as it is and as it would be: there is no other place to read them. */
function SettingsChanged({
  settings,
}: {
  settings: NonNullable<AssistantProposedChange['settings']>
}) {
  return (
    <dl className="flex max-h-60 flex-col gap-2 overflow-y-auto px-3 pb-2.5 text-xs [overflow-wrap:anywhere] md:px-2.5">
      {settings.map(({ name, before, after }) => (
        <div key={name}>
          <dt className="font-medium">{name}</dt>
          <dd className="text-muted-foreground">Before: {before ?? 'none'}</dd>
          <dd>After: {after ?? 'none'}</dd>
        </div>
      ))}
    </dl>
  )
}

/** The change's name: a press shows it, where it can be shown. */
function ChangeName({
  proposal,
  change,
}: {
  proposal: AssistantProposal
  change: AssistantProposedChange
}) {
  const { workflowId, chatId, show, whereIs } = useThisChat()
  const className = 'min-w-0 truncate font-medium'
  const press = `${className} rounded text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`
  const shows =
    (change.kind === 'node' || change.kind === 'file') &&
    change.change !== 'removed' &&
    change.state !== 'discarded'

  function handleShow() {
    show?.(change)
  }

  if (shows && show && proposal.workflowId === workflowId) {
    return (
      <button type="button" title="Show it" onClick={handleShow} className={press}>
        {change.name}
      </button>
    )
  }
  const at = shows ? whereIs(proposal.workflowId) : null
  if (!at) return <span className={className}>{change.name}</span>
  const search = new URLSearchParams({
    ...(change.kind === 'node' ? { node: change.ref } : { view: 'ide', file: change.ref }),
    ...(chatId && { chat: chatId }),
  })
  return (
    <ShellLink
      href={`${itemPath(at, { id: proposal.workflowId })}?${search}`}
      title="Show it"
      className={press}
    >
      {change.name}
    </ShellLink>
  )
}

/** What a refused press asks about this change: with what it goes, or whose version stays. */
function RowQuestion({
  proposal,
  id,
  refused,
  decisions,
}: {
  proposal: AssistantProposal
  id: string
  refused: RefusedDecision
  decisions: Decisions
}) {
  const { working } = useThisChat()
  const { how, changes, over, refusal } = refused
  const off = working || decisions.busy

  function handleTogether() {
    if (refusal.problem !== 'needs') return
    const all = [...new Set([...changes, ...refusal.needs.map((need) => need.id)])]
    void decisions.decide(proposal, how, all, over)
  }

  function handleOver() {
    // One it goes with may have been answered so just before.
    void decisions.decide(proposal, 'keep', [id], [...new Set([...over, id])])
  }

  function handleMine() {
    void decisions.decide(proposal, 'discard', [id])
  }

  if (refusal.problem === 'edited' && refusal.edited.includes(id)) {
    return (
      <Question line="You changed this too.">
        <Button type="button" size="xs" variant="outline" onClick={handleOver} disabled={off}>
          Use Steppy’s
        </Button>
        <Button type="button" size="xs" variant="outline" onClick={handleMine} disabled={off}>
          Keep mine
        </Button>
      </Question>
    )
  }
  if (refusal.problem === 'needs' && changes[0] === id) {
    const words = needsWords(how, changes.length, refusal.needs)
    return (
      <Question line={words.line}>
        <Button type="button" size="xs" variant="outline" onClick={handleTogether} disabled={off}>
          {words.button}
        </Button>
      </Question>
    )
  }
  return null
}

function Question({ line, children }: { line: string; children: ReactNode }) {
  return (
    <div role="alert" className="flex flex-col gap-1.5 px-2.5 pb-2.5 text-xs">
      <p className="text-muted-foreground [overflow-wrap:anywhere]">{line}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

/** Keep or discard all that waits, and beside it what else can be done with it. */
export function DecideAll({
  proposals,
  decisions,
  note,
  libraryChanged,
  children,
}: {
  proposals: readonly AssistantProposal[]
  decisions: Decisions
  /** Under the buttons: what the other one does. */
  note?: string
  /** The answer also changed the Library, which has nothing waiting. */
  libraryChanged: boolean
  children?: ReactNode
}) {
  const { working } = useThisChat()
  const alone = proposals.flatMap((proposal) => proposal.changes).length === 1
  const off = working || decisions.busy
  const undecided = proposals.filter((proposal) => waitingOf(proposal).length > 0)

  function handleKeep() {
    void decisions.decideAll(undecided, 'keep')
  }

  function handleDiscard() {
    void decisions.decideAll(undecided, 'discard')
  }

  return (
    <div className="flex flex-col gap-2">
      {decisions.error && (
        <ProblemCard
          title={decisions.error.how === 'keep' ? 'Couldn’t keep this' : 'Couldn’t discard this'}
          line={decisions.error.line}
        />
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="xs" onClick={handleKeep} disabled={off}>
          {alone ? 'Keep' : 'Keep all'}
        </Button>
        <Button type="button" size="xs" variant="outline" onClick={handleDiscard} disabled={off}>
          {alone ? 'Discard' : 'Discard all'}
        </Button>
        {children}
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {libraryChanged && (
        <p className="text-xs text-muted-foreground">Library changes stay when you discard.</p>
      )}
    </div>
  )
}

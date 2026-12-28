import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useApi, useApiReady, useQueries } from '../../contexts/api-client-context'
import { useEditorAccess } from '../../contexts/editor-scope-context'
import { failureLine } from '../../lib/action-toast'
import { MASKED_SECRET_VALUE, splitSecretName } from '../../lib/env-var-parser'
import {
  declaredEnvRows,
  envVarsError,
  groupOf,
  isLeftForLater,
  linkedGlobal,
  maskedRenameError,
  missingValueError,
  parseEnvVars,
  rowsFromDotenv,
  toApiEnvVars,
  withAsked,
  type AskedVariables,
  type DraftEnvRow,
  type EnvGroup,
  type EnvRow,
} from '../../lib/workflows/env-vars'
import { itemPageKeys } from '../../lib/workflows/item-page-cache'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { EmptyEnvVars, EnvRowFields, EnvVarsList } from './env-vars-rows'

interface EnvVarsFormProps {
  workflowId: string
  /** Names to list with what is stored, once per object; those left empty don't hold up a save. */
  asked?: AskedVariables
  onDone: () => void
  onEditedChange: (edited: boolean) => void
  /** In a card of its own: it scrolls inside the card, edge to edge. */
  card?: boolean
  /** False while its card is put away with a draft in it: no secret stays revealed. */
  shown?: boolean
}

const GROUP_ORDER: EnvGroup[] = ['attention', 'secrets', 'variables']

/** A row keeps its id while others come and go, so what it shows (a revealed secret) stays its own. */
type FormRow = DraftEnvRow & { id: number }

function nextId(rows: readonly FormRow[]): number {
  return rows.reduce((highest, row) => Math.max(highest, row.id), -1) + 1
}

/** The variables themselves, with their own Save. Its holder draws the title around it. */
export function EnvVarsForm({
  workflowId,
  asked,
  onDone,
  onEditedChange,
  card = false,
  shown = true,
}: EnvVarsFormProps) {
  const api = useApi()
  const queries = useQueries()
  const ready = useApiReady()
  const queryClient = useQueryClient()
  const access = useEditorAccess()
  const enabled = ready && workflowId !== 'new'
  const detail = useQuery({ ...queries.itemPage.envVars(workflowId), enabled })
  // The draft starts from what is stored, then is the person's. It keeps the
  // list it started from: a read while it is open (a canvas save makes one)
  // must not pass off someone else's change as one the person has seen.
  const [draft, setDraft] = useState<{ rows: FormRow[]; startedFrom: string } | null>(null)
  const stored = draft?.startedFrom ?? detail.data?.envVars ?? ''
  const saved = parseEnvVars(stored)
  // Nothing stored but names declared (an import): start from those, as the
  // old panel did, so saving does not drop them from the next version.
  const base = saved.length > 0 ? saved : declaredEnvRows(detail.data?.declared ?? [])

  const rowsNow: FormRow[] =
    draft?.rows ??
    base.map((row, id) => ({
      ...row,
      id,
      from: saved.length > 0 ? row.name : null,
      group: groupOf(row),
    }))
  // Only as it is first given: a name the person then deletes stays deleted.
  const [listedFor, setListedFor] = useState<string | null>(null)
  const askedNames = asked ? asked.rows.map((row) => row.name).join() : null
  const [valueFirstId, setValueFirstId] = useState<number | null>(null)
  let rows = rowsNow
  if (asked && detail.data && askedNames !== listedFor) {
    rows = withAsked(rowsNow, asked.rows).map((row, i) => ({
      ...row,
      id: rowsNow[i]?.id ?? nextId(rowsNow) + i,
    }))
    setListedFor(askedNames)
    setDraft({ rows, startedFrom: stored })
    setValueFirstId(rows.find(isLeftForLater)?.id ?? null)
  }
  const [addedId, setAddedId] = useState<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const kept = rows.filter((row) => !isLeftForLater(row))
  const later = rows.length - kept.length
  const mistake = envVarsError(rows) ?? maskedRenameError(rows)
  const missing = missingValueError(kept)
  const refusal = mistake ?? missing
  const changed = JSON.stringify(toApiEnvVars(kept)) !== JSON.stringify(toApiEnvVars(saved))
  // A value still to type is not a mistake: its row marks it, and the footer only says why Save waits.
  const error = serverError ?? (changed ? mistake : null)

  const save = useMutation({
    // A failure is also said in the dialog, which stays open for another try.
    meta: {
      toast: { success: 'Environment variables saved', error: 'Couldn’t save the variables' },
    },
    mutationFn: () =>
      api.updateWorkflow(workflowId, {
        envVars: toApiEnvVars(kept),
        // If someone else saved variables since the draft was started, this is refused, not overwritten.
        envVarsBase: stored,
      }),
    onSuccess: async () => {
      // What the canvas validates and writes into the next version, kept in
      // step without a dirty mark or an undo step of its own. Only while the
      // editor holds this workflow: opened from its page, the store may hold
      // another one, and the editor reads the variables afresh when it loads.
      // Loaded here, not imported: the workflow's page has no canvas to carry.
      const { useWorkflowStore } = await import('../../stores/workflow-store')
      if (useWorkflowStore.getState().workflowId === workflowId) {
        const history = useWorkflowStore.temporal.getState()
        history.pause()
        useWorkflowStore.setState({ workflowEnvVars: toEditorRows(kept) })
        history.resume()
      }
      // Told before anything is read again: what asked for them goes on by itself.
      asked?.onSaved(kept.map((row) => splitSecretName(row.name.trim()).name))
      // Marked stale, not refetched now: a refetch rebuilds the canvas from
      // the saved version. The next time the editor loads it, it is fresh.
      void queryClient.invalidateQueries({
        queryKey: ['workflow-full', workflowId],
        refetchType: 'none',
      })
      await queryClient.invalidateQueries({ queryKey: itemPageKeys.envVars(workflowId) })
      onDone()
    },
    onError: (err) => {
      setServerError(failureLine(err, 'Couldn’t save the variables.'))
      // Refused for someone else's change: once this draft is discarded, theirs is what shows.
      void queryClient.invalidateQueries({ queryKey: itemPageKeys.envVars(workflowId) })
    },
  })

  function edit(next: FormRow[]) {
    setServerError(null)
    setNotice(null)
    setDraft({ rows: next, startedFrom: stored })
    const nextKept = next.filter((row) => !isLeftForLater(row))
    onEditedChange(JSON.stringify(toApiEnvVars(nextKept)) !== JSON.stringify(toApiEnvVars(saved)))
  }

  function handleAdd() {
    const id = nextId(rows)
    setAddedId(id)
    edit([...rows, { id, name: '', value: '', from: null, group: 'variables' }])
  }

  function handleImportClick() {
    fileInput.current?.click()
  }

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const {
      rows: added,
      invalid,
      present,
    } = rowsFromDotenv(
      await file.text(),
      rows.map((row) => row.name),
    )
    const firstId = nextId(rows)
    edit([
      ...rows,
      ...added.map((row, i) => ({ ...row, id: firstId + i, from: null, group: groupOf(row) })),
    ])
    const skipped = [
      invalid > 0 && `${invalid} line${invalid === 1 ? '' : 's'} it couldn’t read`,
      present > 0 && `${present} already defined`,
    ].filter(Boolean)
    setNotice(
      `Added ${added.length} variable${added.length === 1 ? '' : 's'}${skipped.length ? `; left out ${skipped.join(' and ')}` : ''}.`,
    )
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!access.canEdit || !changed || refusal || save.isPending) return
    save.mutate()
  }

  const inset = card ? 'px-3' : ''
  if (detail.isPending) {
    return <p className={cn('py-6 text-xs text-muted-foreground', inset)}>Loading…</p>
  }
  if (detail.isError) {
    return (
      <p className={cn('py-6 text-xs text-status-error', inset)}>Couldn’t load the variables.</p>
    )
  }

  // Listed by what each was when it was read, so a row never moves while it is typed in.
  const listed = GROUP_ORDER.flatMap((group) => rows.filter((row) => row.group === group))

  return (
    <form onSubmit={handleSubmit} autoComplete="off" className="flex min-h-0 flex-col">
      {/* The padding leaves room for focus rings, which a scrolling area would clip. */}
      <div
        className={cn('min-h-0 overflow-y-auto', card ? 'px-3 py-2.5' : '-mx-1 max-h-[52vh] p-1')}
      >
        {!access.canEdit && (
          <p className="mb-2 text-xs text-muted-foreground">
            {access.reason ?? 'You can’t edit these.'}
          </p>
        )}
        {rows.length === 0 ? (
          <EmptyEnvVars canEdit={access.canEdit} onAdd={handleAdd} onImport={handleImportClick} />
        ) : (
          <EnvVarsList
            footer={
              access.canEdit && (
                <div className="flex items-center justify-between">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleAdd}
                    className="h-7 gap-2 px-2 text-xs [&_svg]:size-3.5"
                  >
                    <Plus aria-hidden="true" />
                    Add variable
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleImportClick}
                    className="h-7 px-2 text-xs text-muted-foreground"
                  >
                    Import from .env
                  </Button>
                </div>
              )
            }
          >
            {listed.map((row) => (
              <EnvRowFields
                key={row.id}
                row={row}
                shown={shown}
                disabled={!access.canEdit}
                autoFocus={row.id === addedId}
                focusValue={row.id === valueFirstId}
                onChange={(patch) =>
                  edit(rows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)))
                }
                onToggleLink={() =>
                  edit(rows.map((r) => (r.id === row.id ? { ...r, ...toggledLink(r) } : r)))
                }
                onRemove={() => edit(rows.filter((r) => r.id !== row.id))}
              />
            ))}
          </EnvVarsList>
        )}
        {notice && <p className="mt-2 text-2xs text-muted-foreground">{notice}</p>}
      </div>
      <input
        ref={fileInput}
        type="file"
        accept=".env,text/plain"
        aria-label="Import a .env file"
        className="hidden"
        onChange={handleFile}
      />
      {/* A card has its own close button: there, this is only for changes. */}
      {(!card || changed) && (
        <div
          className={cn(
            'flex shrink-0 items-center gap-2 border-t',
            card ? 'border-border/60 py-2 pl-3 pr-2' : 'mt-3 border-border pt-3',
          )}
        >
          <p
            role="status"
            className={cn(
              'min-w-0 flex-1 text-2xs',
              error ? 'text-status-error' : 'text-muted-foreground',
            )}
          >
            {error ?? (changed ? (missing ?? laterNote(later)) : null)}
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={onDone}>
            {card ? 'Discard' : access.canEdit ? 'Cancel' : 'Close'}
          </Button>
          {access.canEdit && (
            <Button type="submit" size="sm" disabled={!changed || !!refusal || save.isPending}>
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
          )}
        </div>
      )}
    </form>
  )
}

/** Said beside Save while some of what was asked for is still empty. */
function laterNote(count: number): string | null {
  if (count === 0) return null
  return `You can add the other ${count === 1 ? 'value' : count} later.`
}

/** The link button: point at the global of this name, or take the pointer away. */
function toggledLink(row: DraftEnvRow): DraftEnvRow {
  if (linkedGlobal(row.value) !== null) return { ...row, value: '' }
  const { name } = splitSecretName(row.name.trim())
  return name ? { ...row, value: `{{global.env.${name}}}` } : row
}

/** The rows the canvas store keeps, as a reload would read them: no blank lines, no secret's value. */
function toEditorRows(rows: readonly DraftEnvRow[]): EnvRow[] {
  return rows
    .filter((row) => row.name.trim() !== '')
    .map(({ name, value }) => ({
      name: name.trim(),
      value: splitSecretName(name.trim()).isSecret ? MASKED_SECRET_VALUE : value,
    }))
}

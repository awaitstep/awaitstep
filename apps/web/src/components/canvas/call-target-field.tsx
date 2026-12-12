import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, RotateCw } from 'lucide-react'
import type { CallTargetSide, ItemCallPicked } from '@awaitstep/ir'
import { Button } from '../ui/button'
import { FieldGroup, FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { SearchableSelect, type SearchableOption } from '../ui/searchable-select'
import { SegmentedChoice } from '../ui/segmented-choice'
import { ShellLink } from '../ui/shell-link'
import { useQueries } from '../../contexts/api-client-context'
import { useEditorScope } from '../../contexts/editor-scope-context'
import { itemPath } from '../../lib/dashboard-paths'
import { itemPageKeys } from '../../lib/workflows/item-page-cache'
import {
  callTargetKind,
  callTargetSide,
  cloudflareNameFields,
  liveSummary,
  optionDetail,
  paramAt,
  pickField,
  pickedId,
  withParam,
  type CloudflareNameField,
} from '../../lib/canvas/call-target'
import { useInstanceStore } from '../../stores/instance-store'
import { useWorkflowStore } from '../../stores/workflow-store'

const SIDES: { value: CallTargetSide; label: string }[] = [
  { value: 'awaitstep', label: 'On AwaitStep' },
  { value: 'cloudflare', label: 'On Cloudflare' },
]

interface CallTargetFieldProps {
  /** The schema's id for the switch: `target`. */
  fieldId: string
  nodeType: string
  data: Record<string, unknown>
  onChange: (fieldId: string, value: unknown) => void
  errors?: Readonly<Record<string, string>>
  readOnly?: boolean
}

/**
 * What a Call Workflow or Call Function node calls (boards 48c–48f): where
 * it is deployed, then a pick of what this workflow may call on AwaitStep,
 * or the names typed on Cloudflare. Where the instance's call rules are
 * strict there is no Cloudflare side to switch to.
 */
export function CallTargetField({
  fieldId,
  nodeType,
  data,
  onChange,
  errors,
  readOnly = false,
}: CallTargetFieldProps) {
  const strict = useInstanceStore((s) => s.strictCalls === true)
  const side = callTargetSide(data)

  function handleSideChange(next: CallTargetSide) {
    onChange(fieldId, next)
  }

  return (
    <>
      {/* A node already on the Cloudflare side keeps the switch, so it can move back. */}
      {(!strict || side === 'cloudflare') && (
        <FieldGroup legend="Deployed on">
          <SegmentedChoice
            label="Deployed on"
            options={SIDES}
            value={side}
            onChange={handleSideChange}
          />
        </FieldGroup>
      )}
      {side === 'awaitstep' ? (
        <AwaitStepPick
          nodeType={nodeType}
          data={data}
          onChange={onChange}
          error={errors?.[pickField(nodeType)]}
          readOnly={readOnly}
        />
      ) : (
        cloudflareNameFields(nodeType).map((field) => (
          <CloudflareName
            key={field.key}
            field={field}
            params={data.params}
            onChange={onChange}
            error={errors?.[`cf.${field.key}`]}
          />
        ))
      )}
    </>
  )
}

function CloudflareName({
  field,
  params,
  onChange,
  error,
}: {
  field: CloudflareNameField
  params: unknown
  onChange: (fieldId: string, value: unknown) => void
  error?: string
}) {
  // The debounced write runs with the latest render's handler, so another name typed meanwhile is kept.
  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    onChange('params', withParam(params, `cf.${field.key}`, event.target.value.trim()))
  }
  return (
    <FormField label={field.label} hint={field.hint} error={error}>
      <Input
        value={paramAt(params, `cf.${field.key}`)}
        onChange={handleChange}
        debounceMs={300}
        placeholder={field.placeholder}
        maxLength={128}
        className="font-mono"
      />
    </FormField>
  )
}

function AwaitStepPick({
  nodeType,
  data,
  onChange,
  error,
  readOnly,
}: {
  nodeType: string
  data: Record<string, unknown>
  onChange: (fieldId: string, value: unknown) => void
  error?: string
  readOnly: boolean
}) {
  const queries = useQueries()
  const queryClient = useQueryClient()
  const scope = useEditorScope()
  const workflowId = useWorkflowStore((s) => s.workflowId)
  const saved = workflowId !== null && workflowId !== 'new'
  const kind = callTargetKind(nodeType)
  const picked = pickedId(nodeType, data)
  const [open, setOpen] = useState(false)
  const noun = kind === 'workflow' ? 'workflow' : 'function'

  // The list is read when the picker opens; the closed picker reads only the one it shows.
  const options = useQuery({
    ...queries.itemPage.callOptions(saved ? workflowId : '', kind),
    enabled: saved && open,
  })
  const pickedOption = useQuery({
    ...queries.itemPage.callPicked(saved ? workflowId : '', kind, picked),
    enabled: saved && picked !== '',
  })
  const shown: ItemCallPicked | null | undefined =
    options.data?.find((option) => option.id === picked) ?? pickedOption.data

  const choices: SearchableOption<string>[] = (options.data ?? []).map((option) => ({
    value: option.id,
    label: option.name,
    detail: optionDetail(option),
  }))

  function handlePick(id: string) {
    onChange(pickField(nodeType), id)
  }

  function handleRefresh() {
    if (!saved) return
    void queryClient.invalidateQueries({ queryKey: itemPageKeys.callOptions(workflowId, kind) })
    if (picked) {
      void queryClient.invalidateQueries({
        queryKey: itemPageKeys.callPicked(workflowId, kind, picked),
      })
      // What it takes may have changed with it: the inputs form reads it again.
      void queryClient.invalidateQueries({
        queryKey: itemPageKeys.callInputs(workflowId, kind, picked),
      })
    }
  }

  const gone = picked !== '' && pickedOption.isSuccess && pickedOption.data === null
  const emptyText = options.isPending
    ? 'Loading…'
    : options.isError
      ? `Couldn’t load the ${noun}s. Try again.`
      : `No ${noun}s to call yet. Share one from another workspace, or make one here.`

  return (
    <div className="flex flex-col gap-2">
      <FormField
        label={kind === 'workflow' ? 'Workflow' : 'Function'}
        hint={saved ? undefined : 'Save first to pick what this calls.'}
        error={
          gone
            ? `What this called isn’t on AwaitStep any more, or isn’t shared here now. Pick again.`
            : error
        }
      >
        <SearchableSelect
          inForm
          label={kind === 'workflow' ? 'Workflow' : 'Function'}
          value={picked}
          valueLabel={shown?.name}
          placeholder={`Pick a ${noun}`}
          onChange={handlePick}
          onOpenChange={setOpen}
          options={choices}
          searchPlaceholder={`Search ${noun}s`}
          emptyText={emptyText}
          className={readOnly || !saved ? 'pointer-events-none opacity-60' : undefined}
        />
      </FormField>
      <div className="flex min-h-7 items-center gap-2 text-xs text-muted-foreground">
        {shown && (
          <>
            <span className="min-w-0 truncate">{liveSummary(shown)}</span>
            {scope && (
              <ShellLink
                href={itemPath({ ...scope, workspace: shown.workspaceSlug }, shown)}
                className="flex shrink-0 items-center gap-1 font-medium text-foreground/80 hover:text-foreground"
              >
                Open
                <ExternalLink className="size-3" aria-hidden="true" />
              </ShellLink>
            )}
          </>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleRefresh}
          disabled={!saved}
          aria-label={`Fetch the ${noun} list again`}
          title={`Fetch the ${noun} list again`}
          className="ml-auto size-7 shrink-0"
        >
          <RotateCw className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}

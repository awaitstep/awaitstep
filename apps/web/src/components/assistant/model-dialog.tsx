import { useId, useState, type SubmitEvent } from 'react'
import type { AssistantModel, AssistantProviderOption } from '@awaitstep/ir'
import {
  useAssistantProviders,
  useRemoveModel,
  useSaveModel,
} from '../../data/dashboard/assistant-settings'
import { failureLine, failureText } from '../../lib/action-toast'
import type { ModelHome } from '../../lib/assistant/model-home'
import { Banner } from '../ui/banner'
import { Button } from '../ui/button'
import { ChipInput } from '../ui/chip-input'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { ModalDialog } from '../ui/modal-dialog'
import { Select } from '../ui/select'
import { Bone, LoadingRegion } from '../ui/skeletons'

interface ModelDialogProps {
  home: ModelHome
  /** The connected model; null connects a first one. */
  model: (AssistantModel & { id?: string }) | null
  /** The providers connected beside it: each can be there once, but for one with its own address. */
  others?: readonly string[]
  submitLabel: string
  /** The models only where they have to be typed: the shortest way to a first answer. */
  short?: boolean
  /** What becomes of the Assistant without this model. */
  onceRemoved?: string
  /** With the new one's id, where there can be several. */
  onSaved?: (id?: string) => void
  onClose: () => void
}

/** Connect a model, or edit the connected one: a provider, a key, one test. */
export function ModelDialog(props: ModelDialogProps) {
  const providers = useAssistantProviders(props.home)
  if (providers.data) return <LoadedModelDialog {...props} providers={providers.data} />
  return (
    <UnreadyModelDialog
      title={titleOf(props)}
      error={providers.error}
      failure="Couldn’t load the providers."
      onClose={props.onClose}
    />
  )
}

interface UnreadyModelDialogProps {
  title: string
  error: Error | null
  failure: string
  onClose: () => void
}

/** The dialog while what it needs loads, or when that didn't. */
export function UnreadyModelDialog({ title, error, failure, onClose }: UnreadyModelDialogProps) {
  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  return (
    <ModalDialog
      open
      size="sm"
      onOpenChange={handleOpenChange}
      title={title}
      actions={
        <Button type="button" variant="outline" onClick={onClose}>
          Close
        </Button>
      }
    >
      {error ? (
        <Banner tone="warn">{failureLine(error, failure)}</Banner>
      ) : (
        <LoadingRegion label="Loading">
          <Bone className="h-10 w-full" />
          <Bone className="h-10 w-full" />
        </LoadingRegion>
      )}
    </ModalDialog>
  )
}

function titleOf({ home, model, others = [] }: ModelDialogProps): string {
  if (model) return home.several ? `Edit ${model.providerName}` : 'Edit the model'
  return others.length > 0 ? 'Connect another provider' : 'Connect a model'
}

/** The list with what was typed or pasted added to it, each name once. */
function withNames(models: string[], text: string): string[] {
  return [...new Set([...models, ...text.split(/[\s,;]+/).filter(Boolean)])]
}

function LoadedModelDialog({
  providers: all,
  ...props
}: ModelDialogProps & { providers: AssistantProviderOption[] }) {
  const {
    home,
    model,
    others = [],
    submitLabel,
    short = false,
    onceRemoved = '',
    onSaved,
    onClose,
  } = props
  const providers = all.filter((p) => p.needsAddress || !others.includes(p.id))
  // Of several, each keeps its provider: another one is connected beside it.
  const fixed = home.several === true && model !== null
  const formId = useId()
  const save = useSaveModel(home)
  const remove = useRemoveModel(home)
  const [providerId, setProviderId] = useState(model?.provider ?? providers[0]!.id)
  const [models, setModels] = useState(model?.models ?? providers[0]!.models)
  const [draft, setDraft] = useState('')
  const [address, setAddress] = useState(model?.address ?? '')
  const [key, setKey] = useState('')
  const [removing, setRemoving] = useState(false)

  const provider = providers.find((p) => p.id === providerId) ?? providers[0]!
  const { needsAddress } = provider
  const asksModels = !short || provider.models.length === 0
  // A key only goes back to where it was typed for.
  const keptKey =
    model !== null &&
    model.hasKey &&
    model.provider === provider.id &&
    (!needsAddress || address.trim().replace(/\/+$/, '') === model.address)

  function handleProvider(id: string) {
    save.reset()
    setProviderId(id)
    setDraft('')
    setModels(
      id === model?.provider ? model.models : (providers.find((p) => p.id === id)?.models ?? []),
    )
  }

  function handleAddModels(text: string) {
    setModels(withNames(models, text))
    setDraft('')
  }

  function handleRemoveModel(name: string) {
    setModels(models.filter((each) => each !== name))
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (save.isPending) return
    save.mutate(
      {
        id: model?.id,
        input: {
          provider: provider.id,
          ...(asksModels && { models: withNames(models, draft) }),
          ...(needsAddress && { address: address.trim() }),
          ...(key.trim() && { key: key.trim() }),
          opened: model?.revision ?? null,
        },
      },
      {
        onSuccess: (saved) => {
          onSaved?.(saved?.id)
          onClose()
        },
      },
    )
  }

  function handleRemove() {
    remove.mutate(
      { opened: model!.revision, id: model!.id },
      { onSuccess: onClose, onError: () => setRemoving(false) },
    )
  }

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  return (
    <>
      <ModalDialog
        open
        size="sm"
        onOpenChange={handleOpenChange}
        title={titleOf(props)}
        footerStart={
          model && (
            <Button
              type="button"
              variant="ghost"
              className="text-status-error"
              onClick={() => setRemoving(true)}
            >
              {fixed ? 'Remove' : 'Remove model'}
            </Button>
          )
        }
        actions={
          <Button type="submit" form={formId} loading={save.isPending}>
            {submitLabel}
          </Button>
        }
      >
        <form id={formId} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {!fixed && (
            <FormField label="Model provider">
              <Select
                value={provider.id}
                onValueChange={handleProvider}
                options={providers.map((p) => ({ value: p.id, label: p.name }))}
              />
            </FormField>
          )}
          {needsAddress && (
            <FormField
              label="Address"
              hint={
                home.privateAddress
                  ? 'Any OpenAI-compatible service this server can reach.'
                  : 'Any OpenAI-compatible service with a public address.'
              }
            >
              <Input
                type="url"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="https://models.example.com/v1"
                autoComplete="off"
              />
            </FormField>
          )}
          <FormField
            label={needsAddress ? 'API key' : `API key from ${provider.name}`}
            optional={needsAddress}
            hint={
              <>
                {keptKey
                  ? 'Leave empty to keep the saved key.'
                  : 'Stored encrypted and never shown again.'}
                {!keptKey && provider.keysUrl && (
                  <>
                    {' '}
                    <a
                      href={provider.keysUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-foreground underline underline-offset-2"
                    >
                      Get a key
                    </a>
                  </>
                )}
              </>
            }
          >
            <Input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              // Not a sign-in: password managers neither fill nor keep it.
              autoComplete="new-password"
              data-1p-ignore
              data-lpignore="true"
            />
          </FormField>
          {asksModels && (
            <FormField label="Models">
              <ChipInput
                values={models}
                draft={draft}
                onDraftChange={setDraft}
                onCommit={handleAddModels}
                onRemove={handleRemoveModel}
                placeholder="Add a model ID"
              />
            </FormField>
          )}
          <p className="text-xs text-muted-foreground">
            {needsAddress
              ? 'Your provider sees messages, code and run results.'
              : `You pay ${provider.name} for use. It sees messages, code and run results.`}
            {home.everyone &&
              ' Every organization can use this model. AwaitStep sets no daily limit, so set a spending limit with your provider.'}
          </p>
          {save.error && (
            <p role="alert" className="text-xs text-status-error">
              {failureText(save.error, 'Couldn’t connect the model.')}
            </p>
          )}
        </form>
      </ModalDialog>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={fixed ? `Remove ${model.providerName}?` : 'Remove the model?'}
        description={`The key is deleted. ${onceRemoved}`.trim()}
        confirmLabel={fixed ? 'Remove' : 'Remove model'}
        loading={remove.isPending}
        onConfirm={handleRemove}
      />
    </>
  )
}

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { itemPageKey } from '../../lib/workflows/item-page-cache'
import { actionToast, LONG_TOAST_MS, failureLine } from '../../lib/action-toast'
import {
  Database,
  HardDrive,
  Archive,
  Radio,
  Brain,
  Search,
  BarChart3,
  Zap,
  Globe,
  Link,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { HANDLER_QUEUE_DIR, PROJECT_HANDLERS_PATH, type ResourceDeclaration } from '@awaitstep/ir'
import { handlerModuleScaffold } from '@awaitstep/codegen'
import {
  deriveQueueName,
  extractCloudflareSource,
  toCFQueueName,
} from '@awaitstep/provider-cloudflare/codegen'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useIrNodes } from '../../hooks/use-ir-nodes'
import {
  ApiError,
  ProjectFileConflictError,
  describeHandlerDeclarations,
  type ApiClient,
} from '../../lib/api-client'
import {
  detectBindingsFromNodes,
  type ClientBinding,
  type ClientBindingType,
} from '@awaitstep/provider-cloudflare/codegen'
import { cn } from '../../lib/utils'
import {
  BINDING_SOURCE_LABELS,
  bindingResourceField,
  bindingRowAction,
  groupBindingsByType,
  resourceMapping,
  savedResourceFor,
  type SavedResource,
  takesResource,
  takesResourceName,
  type BindingSource,
} from './binding-fields'
import { useSwitchView } from '../../hooks/use-switch-view'
import { useApi, useQueries } from '../../contexts/api-client-context'
import { useProviderCapabilities } from '../../hooks/use-provider-capabilities'
import { AddBindingDialog } from './add-binding-dialog'
import { BindingTestDatabase } from './binding-test-database'
import { MapBindingDialog } from './map-binding-dialog'
import { Button } from '../ui/button'
import { CanvasToolButton } from './canvas-tool-button'

const BINDING_META: Record<ClientBindingType, { label: string; icon: typeof Database }> = {
  kv: { label: 'KV', icon: HardDrive },
  d1: { label: 'D1', icon: Database },
  r2: { label: 'R2', icon: Archive },
  queue: { label: 'Queue', icon: Radio },
  ai: { label: 'AI', icon: Brain },
  vectorize: { label: 'Vectorize', icon: Search },
  analytics_engine: { label: 'Analytics', icon: BarChart3 },
  hyperdrive: { label: 'Hyperdrive', icon: Zap },
  browser: { label: 'Browser', icon: Globe },
  service: { label: 'Service', icon: Link },
  workflow: { label: 'Workflow', icon: Link },
}

const BINDING_TYPE_ORDER = Object.keys(BINDING_META)

const PROVIDER_PROFILE_PATH = 'providers/cloudflare.ts'
/** What Set ID / Set name asks for: a namespace ID, a bucket name, … */
function mapFieldLabel(type: ClientBindingType): string | undefined {
  const field = bindingResourceField(type, true)
  return 'label' in field ? field.label : undefined
}

const CLIENT_BINDING_TYPES = new Set<ClientBindingType>(
  Object.keys(BINDING_META) as ClientBindingType[],
)

function isClientBindingType(value: string): value is ClientBindingType {
  return CLIENT_BINDING_TYPES.has(value as ClientBindingType)
}

type BindingRow = ClientBinding & {
  source: BindingSource
  /** Step code also uses it, so removing the declaration leaves the row. */
  usedInCode?: boolean
  /** A bucket, queue, … name (or ID) declared with the binding, on every account. */
  declaredResource?: string
}

/**
 * The queue a binding produces to, as Cloudflare names it: the same
 * normalisation the generated producer binding and the annotation parser
 * apply, so a consumer module's file name matches.
 */
function queueOf(binding: ClientBinding): string {
  return toCFQueueName(deriveQueueName(binding.name))
}

/**
 * Returns true if the trigger code already declares a `@queue function` whose
 * normalised name is `queue`. Plain regex — assumes annotations live at top
 * level (matches our parser's contract).
 */
function hasQueueHandler(triggerCode: string, queue: string): boolean {
  for (const match of triggerCode.matchAll(/@queue\s+function\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (toCFQueueName(match[1]!) === queue) return true
  }
  return false
}

function buildConsumeSnippet(queue: string): string {
  return `

@queue function ${queue.replace(/-/g, '_')}(batch, env, ctx) {
  for (const msg of batch.messages) {
    // process msg.body
    msg.ack()
  }
}`
}

/** The stored annotation file, or null when the project has none. */
async function fetchStoredHandlers(api: ApiClient, workflowId: string) {
  try {
    return await api.getProjectFile(workflowId, PROJECT_HANDLERS_PATH)
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null
    throw err
  }
}

/**
 * Puts the files just written into the version, as a save in Code does. The
 * files stand if this fails: a deploy of the latest version records them.
 */
async function recordFiles(api: ApiClient, workflowId: string) {
  try {
    await api.commitVersion(workflowId)
  } catch {
    // Nothing to say: the consumer is written, and the next deploy records it.
  }
}

/** Converts the workflow's legacy trigger code, or null when it has none. */
async function convertIfLegacy(api: ApiClient, workflowId: string) {
  try {
    return await api.convertHandlers(workflowId)
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null
    throw err
  }
}

export function BindingsPanel({ off = false }: { off?: boolean }) {
  const api = useApi()
  const capabilities = useProviderCapabilities()
  const supportsQueue = capabilities.some((capability) => capability.handlerKinds.includes('queue'))
  const queries = useQueries()
  const expanded = useCanvasLayoutStore((s) => s.openTool === 'bindings')
  const toggleTool = useCanvasLayoutStore((s) => s.toggleTool)
  const [addOpen, setAddOpen] = useState(false)
  const [mapTarget, setMapTarget] = useState<ClientBinding | null>(null)
  // Code only: a drag does not scan every node's code again.
  const irNodes = useIrNodes()
  const triggerCode = useWorkflowStore((s) => s.triggerCode)
  const workflowId = useWorkflowStore((s) => s.workflowId)
  const runtimeResources = useWorkflowStore((s) => s.runtimeResources)
  const upsertRuntimeResource = useWorkflowStore((s) => s.upsertRuntimeResource)
  const removeRuntimeResource = useWorkflowStore((s) => s.removeRuntimeResource)
  const queryClient = useQueryClient()
  const switchView = useSwitchView(workflowId ?? 'new')
  const saved = workflowId !== null && workflowId !== 'new'
  // Consuming writes project files: never on an older version or for a Viewer.
  const readOnly = useWorkflowStore((s) => s.readOnly)
  const canConsume = saved && !readOnly
  // What the provider's own bindings file declares, parsed by the API: an empty list when there is none.
  const { data: profileBindings } = useQuery({
    ...queries.itemPage.profileBindings(saved ? workflowId : ''),
    enabled: saved,
  })
  // Closed, only the count shows, and that is worked out here; the rest is the open list's.
  const { data: onAccount } = useQuery({
    ...queries.itemPage.bindings(saved ? workflowId : ''),
    enabled: saved && (expanded || addOpen),
  })
  const consumedQueues = onAccount?.consumedQueues ?? []
  const connectionId = onAccount?.account?.id ?? null
  const connectionName = onAccount?.account?.name ?? 'this connection'
  const elsewhere = onAccount?.testDatabases?.elsewhere
  const mappings = (onAccount?.resources ?? {}) as Record<string, SavedResource>

  const supportedKinds = useMemo(
    () => new Set(capabilities.flatMap((capability) => capability.bindingKinds)),
    [capabilities],
  )
  const bindings = useMemo(() => {
    const rows = new Map<string, BindingRow>()
    const inCode = (key: string) => {
      const row = rows.get(key)
      return row?.source === 'code' || row?.usedInCode === true
    }
    if (irNodes.length > 0 && supportedKinds.size > 0) {
      for (const binding of detectBindingsFromNodes(
        irNodes.map((irNode) => ({ data: { irNode } })),
      )) {
        if (supportedKinds.has(binding.type)) {
          rows.set(`${binding.type}:${binding.name}`, { ...binding, source: 'code' })
        }
      }
    }
    for (const irNode of irNodes) {
      const code = irNode?.data.code
      if (typeof code !== 'string') continue
      for (const binding of extractCloudflareSource(code).usage) {
        if (!supportedKinds.has(binding.kind)) continue
        rows.set(`${binding.kind}:${binding.name}`, {
          name: binding.name,
          type: binding.kind,
          source: 'code',
        })
      }
    }
    if (triggerCode) {
      for (const binding of extractCloudflareSource(triggerCode).usage) {
        if (!supportedKinds.has(binding.kind)) continue
        rows.set(`${binding.kind}:${binding.name}`, {
          name: binding.name,
          type: binding.kind,
          source: 'code',
        })
      }
    }
    for (const binding of profileBindings ?? []) {
      if (isClientBindingType(binding.kind) && supportedKinds.has(binding.kind)) {
        const key = `${binding.kind}:${binding.name}`
        rows.set(key, {
          name: binding.name,
          type: binding.kind,
          source: 'profile',
          usedInCode: inCode(key),
          ...(binding.resourceName && { declaredResource: binding.resourceName }),
        })
      }
    }
    for (const resource of runtimeResources) {
      if (!isClientBindingType(resource.kind)) continue
      const key = `${resource.kind}:${resource.name}`
      const declaredResource = resource.resourceId ?? resource.resourceName
      rows.set(key, {
        name: resource.name,
        type: resource.kind,
        source: 'workflow',
        usedInCode: inCode(key),
        ...(declaredResource && { declaredResource }),
      })
    }
    // Only the server sees these: a session can't start before they have a database, so they need a row.
    for (const binding of elsewhere ?? []) {
      const key = `${binding.kind}:${binding.name}`
      if (rows.has(key) || !isClientBindingType(binding.kind)) continue
      rows.set(key, { name: binding.name, type: binding.kind, source: 'files' })
    }
    return [...rows.values()]
  }, [elsewhere, irNodes, profileBindings, runtimeResources, supportedKinds, triggerCode])

  // A consumer is a handler module (handlers/queue/<name>.ts) — the file
  // is the declaration. A project still on the annotation model (a stored
  // handlers.ts or the legacy trigger-code setting) is converted first, so
  // its custom fetch handler and schedules survive; appending to the
  // annotation file is only kept for the stored-file case. The canvas does
  // not edit trigger code, so the server's copy is the whole truth and the
  // refetch below re-hydrates the mirror.
  async function handleConsumeClick(binding: ClientBinding) {
    if (!canConsume) return
    const queue = queueOf(binding)
    const notices: string[] = []
    try {
      const stored = await fetchStoredHandlers(api, workflowId)
      let created: string
      if (stored) {
        const next = hasQueueHandler(stored.source, queue)
          ? stored.source
          : stored.source + buildConsumeSnippet(queue)
        if (next !== stored.source) {
          await api.putProjectFile(workflowId, PROJECT_HANDLERS_PATH, next, {
            ifMatch: stored.hash,
          })
        }
        created = PROJECT_HANDLERS_PATH
      } else {
        // Trigger code can live in the setting or inside the current
        // version's IR; the server knows which, and says 404 when there is
        // nothing to convert.
        const conversion = onAccount?.handlerModules ? null : await convertIfLegacy(api, workflowId)
        if (conversion) {
          notices.push('Trigger code converted to handler modules.')
          if (!conversion.deploymentConfigUpdated) {
            const facts = describeHandlerDeclarations(conversion.declarations)
            if (facts.length > 0) {
              notices.push(
                `Declare in the deployment config before deploying: ${facts.join('; ')}.`,
              )
            }
          }
        }
        created = `${HANDLER_QUEUE_DIR}${queue}.ts`
        await api.putProjectFile(
          workflowId,
          created,
          handlerModuleScaffold({ kind: 'queue', queue }),
          { ifNoneMatch: true },
        )
      }
      await recordFiles(api, workflowId)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workflow-full', workflowId] }),
        queryClient.invalidateQueries({ queryKey: ['workflow-source', workflowId] }),
        queryClient.invalidateQueries({ queryKey: itemPageKey(workflowId) }),
      ])
      actionToast.success(`Consumer for ${queue} added in ${created}`, {
        ...(notices.length > 0 && { description: notices.join(' ') }),
        action: {
          label: 'Open in Code',
          onClick: () => {
            void switchView('ide', { file: created })
          },
        },
      })
    } catch (err) {
      // A conversion that already succeeded stands even though the consumer
      // did not: say so, and let the refetch show the new modules.
      if (notices.length > 0) {
        await recordFiles(api, workflowId)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['workflow-full', workflowId] }),
          queryClient.invalidateQueries({ queryKey: ['workflow-source', workflowId] }),
          queryClient.invalidateQueries({ queryKey: itemPageKey(workflowId) }),
        ])
      }
      const reason =
        err instanceof ProjectFileConflictError
          ? `The consumer for ${queue} changed while it was being added. Open Code to see the latest handlers.`
          : failureLine(err, `Couldn’t add the consumer for ${queue}`)
      // What the conversion already did rides as the description, with the
      // long time when there are notices to act on.
      actionToast.error(reason, {
        ...(notices.length > 0 && { description: notices.join(' '), duration: LONG_TOAST_MS }),
      })
    }
  }

  async function handleMapSave(resourceId: string) {
    if (!workflowId || !connectionId || !mapTarget) return
    await writeMapping(mapTarget, resourceId)
    await queryClient.invalidateQueries({ queryKey: itemPageKey(workflowId) })
    actionToast.success(`${mapTarget.name} set on ${connectionName}`)
  }

  // Only this binding is sent: the server merges per name, and resending the
  // cached others could put back a value changed since.
  function writeMapping(binding: ClientBinding, value: string) {
    return api.putDeployConfig(workflowId!, connectionId!, {
      bindings: { [binding.name]: resourceMapping(binding.type, value) },
    })
  }

  // The binding is part of the workflow (saved with it); the id is the
  // connection's own setting and is saved straight away, like Set ID.
  async function handleAdd(resource: ResourceDeclaration, mappedId?: string) {
    upsertRuntimeResource(resource)
    useCanvasLayoutStore.getState().showTool('bindings')
    if (!mappedId || !workflowId || !connectionId) return
    const binding = { name: resource.name, type: resource.kind as ClientBindingType }
    try {
      await writeMapping(binding, mappedId)
      await queryClient.invalidateQueries({ queryKey: itemPageKey(workflowId) })
    } catch (err) {
      actionToast.error(`${resource.name} was added, but its ID couldn’t be saved`, {
        description: failureLine(err, 'Set it from the list.'),
      })
    }
  }

  // Removing is an unsaved edit, so the connection keeps the binding's
  // resource: discarding the edit brings both back. A name that returns as
  // another type does not reuse it (savedResourceFor), and deploy ignores
  // resources for names the workflow no longer uses.
  function handleRemove(binding: ClientBinding) {
    removeRuntimeResource(binding.name, binding.type)
  }

  function handleEditProfile() {
    void switchView('ide', { file: PROVIDER_PROFILE_PATH })
  }

  function handleToggleExpanded() {
    toggleTool('bindings')
  }

  function handleOpenAdd() {
    setAddOpen(true)
  }

  return (
    <div className="relative">
      <CanvasToolButton
        id="bindings"
        icon={<Link />}
        label="Bindings"
        tooltip="Databases, queues and other resources"
        count={bindings.length}
        pressed={expanded}
        off={off}
        onClick={handleToggleExpanded}
      />

      {/* The list floats beside the tool bar, so opening it moves nothing. */}
      {expanded && (
        <div className="absolute right-full top-0 mr-3 w-80 max-w-[calc(100vw-7rem)] overflow-hidden rounded-xl border border-border bg-card/95 shadow-lg backdrop-blur-sm">
          <div className="flex items-center justify-between gap-2 border-b border-border/60 py-2 pl-3 pr-2">
            <span className="flex flex-col gap-0.5">
              <span className="text-xs font-semibold text-foreground">Bindings</span>
              <span className="text-2xs text-muted-foreground">
                Tests emulate KV, D1, R2 and queues.
              </span>
            </span>
            {!readOnly && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleOpenAdd}
                className="h-7 gap-1 px-2 text-xs"
              >
                <Plus className="size-3" aria-hidden="true" />
                Add binding
              </Button>
            )}
          </div>
          {bindings.length === 0 ? (
            <p className="px-3 py-3 text-xs text-muted-foreground">No bindings yet</p>
          ) : (
            <ul className="max-h-80 overflow-y-auto py-1">
              {groupBindingsByType(bindings, BINDING_TYPE_ORDER).map((group) => {
                const meta = BINDING_META[group.type]
                const Icon = meta.icon
                const label =
                  capabilities.find((capability) => capability.bindingKinds.includes(group.type))
                    ?.bindingKindLabels[group.type] ?? meta.label
                return (
                  <li key={group.type}>
                    <div className="flex items-center gap-1.5 px-3 pb-1 pt-2 text-2xs font-medium text-muted-foreground">
                      <Icon aria-hidden="true" className="h-3 w-3" />
                      <span>{label}</span>
                      <span className="tabular-nums text-muted-foreground/60">
                        {group.items.length}
                      </span>
                    </div>
                    <ul>
                      {group.items.map((binding) => {
                        const isQueue = binding.type === 'queue'
                        const queue = isQueue ? queueOf(binding) : null
                        const alreadyConsumed =
                          queue !== null &&
                          (consumedQueues.includes(queue) || hasQueueHandler(triggerCode, queue))
                        const onConnection = savedResourceFor(binding.type, mappings[binding.name])
                        const setValue = onConnection ?? binding.declaredResource
                        const mapped = setValue !== undefined
                        const mappable = takesResource(binding.type)
                        const note = !mappable ? null : !connectionId ? 'Set when you deploy' : null
                        return (
                          <li
                            key={binding.name}
                            className="flex flex-col gap-1 px-3 py-1.5 hover:bg-muted/30"
                          >
                            <div className="flex items-center gap-2">
                              <div className="min-w-0 flex-1 pl-[18px]">
                                <p className="truncate font-mono text-xs text-foreground">
                                  {binding.name}
                                </p>
                                {(BINDING_SOURCE_LABELS[binding.source] || note) && (
                                  <p className="truncate text-2xs text-muted-foreground">
                                    {[BINDING_SOURCE_LABELS[binding.source], note]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                )}
                              </div>
                              {mappable && connectionId && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setMapTarget(binding)}
                                  disabled={readOnly}
                                  title={
                                    mapped
                                      ? `${mapFieldLabel(binding.type)} on ${connectionName}: ${setValue}`
                                      : `Which resource ${binding.name} uses on ${connectionName}`
                                  }
                                  className={cn(
                                    'h-6 shrink-0 gap-1 rounded-full px-2 text-2xs',
                                    mapped
                                      ? 'text-muted-foreground hover:text-foreground'
                                      : 'border-primary-ink/40 text-primary-ink hover:bg-primary-ink/10 hover:text-primary-ink',
                                  )}
                                >
                                  {mapped && (
                                    <span
                                      aria-hidden="true"
                                      className="h-1.5 w-1.5 rounded-full bg-status-success"
                                    />
                                  )}
                                  <span className={cn(mapped && 'max-w-28 truncate font-mono')}>
                                    {mapped
                                      ? setValue
                                      : takesResourceName(binding.type)
                                        ? 'Set name'
                                        : 'Set ID'}
                                  </span>
                                </Button>
                              )}
                              {isQueue &&
                                supportsQueue &&
                                (alreadyConsumed ? (
                                  <span className="shrink-0 text-2xs text-muted-foreground">
                                    Consumed
                                  </span>
                                ) : (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleConsumeClick(binding)}
                                    disabled={!canConsume}
                                    className="h-6 shrink-0 gap-1 rounded-full px-2 text-2xs text-muted-foreground hover:text-foreground"
                                    title={
                                      canConsume
                                        ? `Create ${HANDLER_QUEUE_DIR}${queue}.ts`
                                        : readOnly
                                          ? 'Read-only'
                                          : 'Save the workflow first'
                                    }
                                  >
                                    <Plus className="h-3 w-3" />
                                    Consume
                                  </Button>
                                ))}
                              <BindingRowButton
                                binding={binding}
                                readOnly={readOnly}
                                canOpenCode={saved}
                                onRemove={handleRemove}
                                onEditProfile={handleEditProfile}
                              />
                            </div>
                            {workflowId &&
                              onAccount?.testDatabases?.kinds.includes(binding.type) && (
                                <BindingTestDatabase
                                  workflowId={workflowId}
                                  bindingName={binding.name}
                                  isSet={onAccount.testDatabases.set.includes(binding.name)}
                                  readOnly={readOnly}
                                />
                              )}
                          </li>
                        )
                      })}
                    </ul>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
      <AddBindingDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        existingNames={bindings.map((binding) => binding.name)}
        connectionName={connectionId ? connectionName : null}
        onAdd={handleAdd}
      />
      {mapTarget && (
        <MapBindingDialog
          key={`${mapTarget.name}:${savedResourceFor(mapTarget.type, mappings[mapTarget.name]) ?? ''}`}
          open
          onOpenChange={(open) => {
            if (!open) setMapTarget(null)
          }}
          bindingName={mapTarget.name}
          bindingLabel={BINDING_META[mapTarget.type]?.label ?? mapTarget.type}
          resourceLabel={mapFieldLabel(mapTarget.type)}
          connectionName={connectionName}
          currentValue={savedResourceFor(mapTarget.type, mappings[mapTarget.name]) ?? ''}
          onSave={handleMapSave}
        />
      )}
    </div>
  )
}

interface BindingRowButtonProps {
  binding: BindingRow
  readOnly: boolean
  canOpenCode: boolean
  onRemove: (binding: ClientBinding) => void
  onEditProfile: () => void
}

function BindingRowButton({
  binding,
  readOnly,
  canOpenCode,
  onRemove,
  onEditProfile,
}: BindingRowButtonProps) {
  const action = bindingRowAction(binding.source)
  if (action === 'none') return null
  if (action === 'edit-profile') {
    if (!canOpenCode) return null
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Edit ${binding.name} in ${PROVIDER_PROFILE_PATH}`}
        title={`Edit in ${PROVIDER_PROFILE_PATH}`}
        onClick={onEditProfile}
        className="h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground"
      >
        <Pencil className="h-3 w-3" />
      </Button>
    )
  }
  function handleClick() {
    onRemove(binding)
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={`Remove ${binding.name}`}
      title={
        readOnly
          ? 'Read-only'
          : binding.usedInCode
            ? 'Remove binding (still listed while step code uses it)'
            : 'Remove binding'
      }
      disabled={readOnly}
      onClick={handleClick}
      className="h-6 w-6 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
    >
      <Trash2 className="h-3 w-3" />
    </Button>
  )
}

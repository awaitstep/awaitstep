import { useState } from 'react'
import {
  ALERT_LABEL,
  AUDIT_ALERTS,
  FAILURE_ALERTS,
  INSTANCE_ALERT,
  type AlertChannel,
  type AlertKind,
  type AlertRule,
} from '@awaitstep/ir'
import { useAlertRules, useSaveAlertRule } from '../../../data/dashboard/notification-channels'
import type { ChannelHome } from '../../../lib/channel-home'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { DataTable, type DataColumn } from '../../ui/data-table'
import { SectionHeader } from '../../ui/section-header'
import {
  SegmentedTab,
  SegmentedTabList,
  SegmentedTabPanel,
  SegmentedTabs,
} from '../../ui/segmented-tabs'
import { ListCardSkeleton, LoadingRegion } from '../../ui/skeletons'
import { WorkspaceLoadError } from '../../workspaces/workspace-load-error'
import { AlertRuleDialog } from './alert-rule-dialog'
import { STEP_TITLES } from './parts/channel-kinds'

const isAuditAlert = (kind: AlertKind) =>
  kind === INSTANCE_ALERT || (AUDIT_ALERTS as readonly AlertKind[]).includes(kind)

const GROUPS: { id: string; label: string; has: (kind: AlertKind) => boolean }[] = [
  { id: 'failures', label: 'Failures', has: (kind) => FAILURE_ALERTS.includes(kind) },
  {
    id: 'access',
    label: 'Keys and connections',
    has: (kind) => !FAILURE_ALERTS.includes(kind) && !isAuditAlert(kind),
  },
  { id: 'audit', label: 'Audit log', has: isAuditAlert },
]

function ChannelTags({ channels }: { channels: AlertChannel[] }) {
  return (
    <span className="flex min-w-0 flex-wrap gap-1.5">
      {channels.map((channel) => (
        <Badge key={channel.id} title={channel.name} className="max-w-full gap-0 font-normal">
          <span className="truncate">{channel.name}</span>
          {!channel.enabled && <span className="shrink-0 whitespace-pre">, off</span>}
        </Badge>
      ))}
    </span>
  )
}

/** Where an alert without channels of its own goes. */
function Destination({ goesTo }: { goesTo: AlertRule['goesTo'] }) {
  if (goesTo === 'default') return <Badge className="w-fit font-normal">Instance default</Badge>
  return (
    <span className="text-xs text-muted-foreground">
      {goesTo === 'off' ? 'Sends nothing' : 'No channel'}
    </span>
  )
}

const EDIT_TEXT: Record<AlertRule['goesTo'], string> = {
  own: 'Edit',
  off: 'Edit',
  default: 'Set your own',
  none: 'Set up',
}

interface RuleActionsProps {
  home: ChannelHome
  rule: AlertRule
  onEdit: () => void
}

function RuleActions({ home, rule, onEdit }: RuleActionsProps) {
  const save = useSaveAlertRule(home, rule.kind)
  const text = EDIT_TEXT[rule.goesTo]
  const label = ALERT_LABEL[rule.kind]

  function handleReset() {
    save.mutate({ version: rule.version, steps: [], off: false })
  }

  return (
    <span className="inline-flex justify-end">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={`${text}: ${label}`}
        onClick={onEdit}
      >
        {text}
      </Button>
      {rule.hasDefault && rule.goesTo !== 'default' && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Use default: ${label}`}
          disabled={save.isPending}
          onClick={handleReset}
        >
          Use default
        </Button>
      )}
    </span>
  )
}

interface AlertRulesProps {
  home: ChannelHome
  caption: string
  /** There are no channels: shown only when alerts go somewhere anyway. */
  onlyWithDefaults: boolean
  onAddChannel: () => void
}

/** "What gets sent": each alert, its channels and its backups. */
export function AlertRules({ home, caption, onlyWithDefaults, onAddChannel }: AlertRulesProps) {
  const rules = useAlertRules(home)
  const [editing, setEditing] = useState<AlertKind | null>(null)

  function handleRetry() {
    void rules.refetch()
  }

  function handleClose() {
    setEditing(null)
  }

  function handleAddChannel() {
    setEditing(null)
    onAddChannel()
  }

  const anyDefault = rules.data?.some((rule) => rule.hasDefault) ?? false
  // A first load that failed is said; a later one leaves what is known.
  if (onlyWithDefaults && !anyDefault && !rules.isLoadingError) return null

  function actions(rule: AlertRule) {
    return <RuleActions home={home} rule={rule} onEdit={() => setEditing(rule.kind)} />
  }

  const columns: DataColumn<AlertRule>[] = [
    {
      id: 'alert',
      header: 'When this happens',
      width: '28%',
      cell: (rule) => <span className="text-sm">{ALERT_LABEL[rule.kind]}</span>,
    },
    ...STEP_TITLES.map((header, index) => ({
      id: header,
      header,
      cell: ({ steps, goesTo }: AlertRule) => {
        if (index === 0 && steps.length === 0) return <Destination goesTo={goesTo} />
        return <ChannelTags channels={steps[index] ?? []} />
      },
    })),
    {
      id: 'edit',
      header: '',
      width: anyDefault ? '170px' : '100px',
      align: 'right',
      cell: actions,
    },
  ]

  let body
  if (rules.data) {
    const groups = GROUPS.map((group) => ({
      ...group,
      rules: rules.data.filter((rule) => group.has(rule.kind)),
    }))
    body = (
      <>
        <SegmentedTabs defaultValue="failures" className="hidden flex-col gap-4 md:flex">
          <SegmentedTabList aria-label="Kinds of alert">
            {groups.map((group) => (
              <SegmentedTab key={group.id} value={group.id}>
                {group.label}
                <span className="text-muted-foreground">{group.rules.length}</span>
              </SegmentedTab>
            ))}
          </SegmentedTabList>
          {groups.map((group) => (
            <SegmentedTabPanel key={group.id} value={group.id}>
              <DataTable
                caption={group.label}
                columns={columns}
                rows={group.rules}
                getRowKey={(rule) => rule.kind}
              />
            </SegmentedTabPanel>
          ))}
        </SegmentedTabs>
        <div className="flex flex-col gap-5 md:hidden">
          {groups.map((group) => (
            <section key={group.id} aria-label={group.label} className="flex flex-col gap-2.5">
              <h3 className="text-xs font-medium text-muted-foreground">{group.label}</h3>
              {group.rules.map((rule) => (
                <RuleCard key={rule.kind} rule={rule} action={actions(rule)} />
              ))}
            </section>
          ))}
        </div>
      </>
    )
  } else if (rules.isError) {
    body = (
      <WorkspaceLoadError
        what="alerts"
        error={rules.error}
        onRetry={handleRetry}
        retrying={rules.isFetching}
      />
    )
  } else {
    body = (
      <LoadingRegion label="Loading alerts">
        <ListCardSkeleton rows={2} trailing={2} tile={false} />
      </LoadingRegion>
    )
  }

  return (
    <section aria-labelledby="what-gets-sent" className="flex flex-col gap-4">
      <SectionHeader
        id="what-gets-sent"
        title="What gets sent"
        caption={anyDefault ? 'Instance defaults apply until you set your own.' : caption}
      />
      {body}
      {editing && (
        <AlertRuleDialog
          home={home}
          kind={editing}
          onAddChannel={handleAddChannel}
          onClose={handleClose}
        />
      )}
    </section>
  )
}

/** An alert on a phone: its steps under each other. */
function RuleCard({ rule, action }: { rule: AlertRule; action: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5 rounded border border-border bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium text-foreground">{ALERT_LABEL[rule.kind]}</h4>
        {action}
      </div>
      {rule.steps.length === 0 ? (
        <Destination goesTo={rule.goesTo} />
      ) : (
        rule.steps.map((channels, index) => (
          <div key={STEP_TITLES[index]} className="flex flex-col gap-1.5">
            <span className="text-2xs text-muted-foreground">{STEP_TITLES[index]}</span>
            <ChannelTags channels={channels} />
          </div>
        ))
      )}
    </div>
  )
}

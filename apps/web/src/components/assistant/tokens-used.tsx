import { useState, type ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import {
  ASSISTANT_USAGE_DAYS,
  type AssistantModelUsage,
  type AssistantUsage,
  type AssistantUsageDays,
  type AssistantWorkflowUsage,
} from '@awaitstep/ir'
import { useModelUsage, useWorkflowUsage } from '../../data/dashboard/assistant-settings'
import { exactTokens } from '../../lib/assistant/tokens'
import { Badge } from '../ui/badge'
import { DataTable, type DataColumn } from '../ui/data-table'
import { SectionHeader } from '../ui/section-header'
import {
  SegmentedTab,
  SegmentedTabList,
  SegmentedTabPanel,
  SegmentedTabs,
} from '../ui/segmented-tabs'
import { Select } from '../ui/select'
import { ListCardSkeleton, LoadingRegion } from '../ui/skeletons'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'

const PERIODS = ASSISTANT_USAGE_DAYS.map((days) => ({
  value: String(days),
  label: `Last ${days} days`,
}))

/** What the Assistant used in an organization, by provider or by workflow. */
export function TokensUsed({ org }: { org: string }) {
  const [days, setDays] = useState<AssistantUsageDays>(30)

  function handlePeriod(value: string) {
    setDays(ASSISTANT_USAGE_DAYS.find((each) => String(each) === value) ?? 30)
  }

  return (
    <SegmentedTabs asChild defaultValue="providers">
      <section aria-labelledby="tokens-used" className="flex flex-col gap-4">
        <SectionHeader
          id="tokens-used"
          title="Tokens used"
          action={
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedTabList aria-label="Show by">
                <SegmentedTab value="providers">Providers</SegmentedTab>
                <SegmentedTab value="workflows">Workflows</SegmentedTab>
              </SegmentedTabList>
              <Select
                aria-label="Period"
                value={String(days)}
                onValueChange={handlePeriod}
                options={PERIODS}
                className="w-36"
              />
            </div>
          }
        />
        <SegmentedTabPanel value="providers">
          <ByProvider org={org} days={days} />
        </SegmentedTabPanel>
        <SegmentedTabPanel value="workflows">
          <ByWorkflow org={org} days={days} />
        </SegmentedTabPanel>
      </section>
    </SegmentedTabs>
  )
}

interface UsageProps {
  org: string
  days: AssistantUsageDays
}

function ByProvider({ org, days }: UsageProps) {
  return (
    <UsageTable
      usage={useModelUsage(org, days)}
      caption="Tokens used by provider and model"
      columns={MODEL_COLUMNS}
      getRowKey={modelKey}
    />
  )
}

function ByWorkflow({ org, days }: UsageProps) {
  return (
    <UsageTable
      usage={useWorkflowUsage(org, days)}
      caption="Tokens used by workflow"
      columns={WORKFLOW_COLUMNS}
      getRowKey={workflowKey}
    />
  )
}

interface UsageTableProps<Row> {
  usage: UseQueryResult<AssistantUsage<Row>>
  caption: string
  columns: DataColumn<Row>[]
  getRowKey: (row: Row) => string
}

function UsageTable<Row>({ usage, caption, columns, getRowKey }: UsageTableProps<Row>) {
  function handleRetry() {
    void usage.refetch()
  }

  if (usage.isPending) {
    return (
      <LoadingRegion label="Loading the tokens used">
        <ListCardSkeleton rows={3} trailing={1} tile={false} />
      </LoadingRegion>
    )
  }
  if (!usage.data) {
    return (
      <WorkspaceLoadError
        what="tokens used"
        error={usage.error}
        onRetry={handleRetry}
        retrying={usage.isFetching}
      />
    )
  }
  const { data, more } = usage.data
  return (
    <DataTable
      caption={caption}
      columns={columns}
      rows={data}
      getRowKey={getRowKey}
      empty="No tokens used in this period."
      footer={
        more && (
          <p className="px-5 py-3 text-xs text-muted-foreground">
            Showing the {data.length} with the most tokens.
          </p>
        )
      }
    />
  )
}

type Counts = Pick<AssistantModelUsage, 'input' | 'cached' | 'output'>

function countColumn<Row extends Counts>(
  id: string,
  header: string,
  text: (row: Row) => string,
  className?: string,
): DataColumn<Row> {
  return {
    id,
    header,
    width: '120px',
    align: 'right',
    cell: (row) => <Count className={className}>{text(row)}</Count>,
  }
}

function Count({ className = '', children }: { className?: string; children: ReactNode }) {
  return <span className={`tabular-nums ${className}`}>{children}</span>
}

function totalText({ input, output }: Counts): string {
  return input === null || output === null ? 'Not counted' : exactTokens(input + output)
}

function countColumns<Row extends Counts>(): DataColumn<Row>[] {
  return [
    countColumn('input', 'Input', ({ input }) => exactTokens(input)),
    countColumn(
      'cached',
      'Cached input',
      ({ cached }) => exactTokens(cached),
      'text-muted-foreground',
    ),
    countColumn('output', 'Output', ({ output }) => exactTokens(output)),
    countColumn('total', 'Total', totalText, 'font-medium'),
  ]
}

const MODEL_COLUMNS: DataColumn<AssistantModelUsage>[] = [
  {
    id: 'provider',
    header: 'Provider',
    cell: ({ name, removed, connectionId }) => (
      <span className="flex min-w-0 items-center gap-2 font-medium">
        <span className="truncate">{name}</span>
        {removed && <Badge variant="neutral">Removed</Badge>}
        {connectionId === null && <Badge variant="neutral">Instance</Badge>}
      </span>
    ),
  },
  {
    id: 'model',
    header: 'Model',
    cell: ({ model }) => <span className="block truncate text-muted-foreground">{model}</span>,
  },
  ...countColumns<AssistantModelUsage>(),
]

const WORKFLOW_COLUMNS: DataColumn<AssistantWorkflowUsage>[] = [
  {
    id: 'workflow',
    header: 'Workflow',
    cell: (row) => <span className="block truncate font-medium">{workflowName(row)}</span>,
  },
  {
    id: 'project',
    header: 'Project',
    cell: ({ project }) => <span className="block truncate text-muted-foreground">{project}</span>,
  },
  ...countColumns<AssistantWorkflowUsage>(),
]

function workflowName({ workflowId, name }: AssistantWorkflowUsage): string {
  if (workflowId === null) return 'No workflow'
  return name ?? 'Deleted workflow'
}

function modelKey({ connectionId, provider, model }: AssistantModelUsage): string {
  return `${connectionId ?? ''}/${provider}/${model}`
}

function workflowKey({ workflowId }: AssistantWorkflowUsage): string {
  return workflowId ?? ''
}

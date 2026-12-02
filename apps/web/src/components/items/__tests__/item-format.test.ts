import { describe, expect, it } from 'vitest'
import type { WorkspaceItem } from '../../../types/dashboard/items'
import { lastRunLabel, runOutcomes, statusLabel } from '../item-format'

const NOW = new Date('2026-10-27T12:00:00Z')
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString()

function item(overrides: Partial<WorkspaceItem> = {}): WorkspaceItem {
  return {
    id: 'i',
    name: 'Lead enrichment',
    kind: 'workflow',
    description: null,
    status: 'deployed',
    version: 12,
    recentRuns: [],
    lastRun: null,
    shared: false,
    ...overrides,
  }
}

describe('item labels, in the boards’ words', () => {
  it('reads "Deployed · v12" or "Draft"', () => {
    expect(statusLabel(item())).toBe('Deployed · v12')
    expect(statusLabel(item({ status: 'draft', version: null }))).toBe('Draft')
  })

  it('reads the last run as "Failed 5m ago", "Succeeded 22m ago" or "Never run"', () => {
    const failed = item({ lastRun: { result: 'failed', at: minutesAgo(5) } })
    expect(lastRunLabel(failed, NOW)).toBe('Failed 5m ago')
    expect(lastRunLabel(item({ lastRun: { result: 'succeeded', at: minutesAgo(22) } }), NOW)).toBe(
      'Succeeded 22m ago',
    )
    expect(lastRunLabel(item(), NOW)).toBe('Never run')
  })

  it('draws only finished runs in the history bars', () => {
    expect(runOutcomes(item({ recentRuns: ['succeeded', 'running', 'failed'] }))).toEqual([
      'ok',
      'fail',
    ])
  })
})

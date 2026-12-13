import { describe, expect, it } from 'vitest'
import type { WorkspaceItemListRow } from '@awaitstep/ir'
import type { ApiWorkspaceRun } from '../../../../lib/dashboard-api'
import { runResult } from '../../../../components/runs/run-format'
import { toFailingItem, toRunPage, toWorkspaceItem, toWorkspaceRun } from '../runs'

const run = (over: Partial<ApiWorkspaceRun> = {}): ApiWorkspaceRun => ({
  id: 'r-1',
  workflowId: 'wf-1',
  versionId: 'v-1',
  versionNumber: 1,
  connectionId: null,
  instanceId: 'i-1',
  status: 'complete',
  output: null,
  error: null,
  createdAt: '2026-10-28T07:00:00.000Z',
  updatedAt: '2026-10-28T07:00:04.200Z',
  workflowName: 'Lead enrichment',
  kind: 'workflow',
  ...over,
})

describe('runResult', () => {
  it.each([
    ['complete', 'succeeded'],
    ['errored', 'failed'],
    ['terminated', 'terminated'],
    ['paused', 'paused'],
    ['queued', 'running'],
    ['running', 'running'],
    ['waiting', 'running'],
    ['unknown', 'running'],
  ])('shows a run %s as %s', (status, result) => {
    expect(runResult(status)).toBe(result)
  })
})

describe('toWorkspaceRun', () => {
  it('takes the duration from the row’s clocks, only once it has finished', () => {
    expect(toWorkspaceRun(run(), { name: 'A', kind: 'workflow' })).toMatchObject({
      result: 'succeeded',
      durationMs: 4200,
      trigger: null,
      failure: null,
      waitingOn: null,
      httpStatus: null,
    })
    expect(
      toWorkspaceRun(run({ status: 'running' }), { name: 'A', kind: 'script' }).durationMs,
    ).toBeNull()
  })

  it('carries the error as the failure, with no step', () => {
    const failed = toWorkspaceRun(run({ status: 'errored', error: 'Timeout' }), {
      name: 'A',
      kind: 'workflow',
    })
    expect(failed.failure).toEqual({ step: null, message: 'Timeout' })
  })

  it('gives a terminated run no failure: it was stopped, not failed', () => {
    expect(
      toWorkspaceRun(run({ status: 'terminated' }), { name: 'A', kind: 'workflow' }).failure,
    ).toBeNull()
  })
})

describe('toRunPage / toFailingItem', () => {
  it('keeps the page’s counts and cursor and names the workflow on each row', () => {
    const page = toRunPage({
      data: [run()],
      nextCursor: 'c',
      counts: { all: 1, succeeded: 1, failed: 0, running: 0 },
    })
    expect(page.nextCursor).toBe('c')
    expect(page.counts.all).toBe(1)
    expect(page.data[0]).toMatchObject({ workflowName: 'Lead enrichment', kind: 'workflow' })

    const failing = toFailingItem({
      workflow: { id: 'wf-1', name: 'A', kind: 'workflow' },
      project: { slug: 'p', name: 'P' },
      workspace: { slug: 'w', name: 'W', colour: 'blue' },
      run: run({ status: 'errored', error: 'Boom' }),
    })
    expect(failing).toMatchObject({
      item: { id: 'wf-1', name: 'A', kind: 'workflow' },
      project: { slug: 'p' },
      workspace: { slug: 'w', name: 'W' },
      run: { result: 'failed', failure: { message: 'Boom' } },
    })
  })
})

describe('toWorkspaceItem', () => {
  const row = (over: Partial<WorkspaceItemListRow> = {}): WorkspaceItemListRow => ({
    id: 'wf-1',
    name: 'Lead enrichment',
    description: null,
    deployed: true,
    version: 2,
    lastRunAt: '2026-10-28T07:00:00.000Z',
    recentRuns: ['errored', 'complete', 'complete'],
    shared: false,
    ...over,
  })

  it('draws the bars from the finished runs, oldest first, with the newest result beside them', () => {
    expect(toWorkspaceItem(row(), 'workflow')).toMatchObject({
      status: 'deployed',
      version: 2,
      kind: 'workflow',
      recentRuns: ['succeeded', 'succeeded', 'failed'],
      lastRun: { result: 'failed', at: '2026-10-28T07:00:00.000Z' },
      shared: false,
    })
  })

  it('is a draft with no runs when nothing has happened yet', () => {
    const draft = row({ deployed: false, version: null, lastRunAt: null, recentRuns: [] })
    expect(toWorkspaceItem(draft, 'script')).toMatchObject({
      status: 'draft',
      version: null,
      kind: 'script',
      recentRuns: [],
      lastRun: null,
    })
  })
})

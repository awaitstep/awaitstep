import { describe, expect, it } from 'vitest'
import type { WorkspaceRun } from '../../../types/dashboard/runs'
import {
  attentionDetail,
  attentionTitle,
  sharedOutLabel,
  type AttentionItem,
} from '../overview-summary'

const FAILED_RUN: WorkspaceRun = {
  id: 'run_8f2c',
  workflowId: 'lead',
  createdAt: new Date().toISOString(),
  workflowName: 'Lead enrichment',
  kind: 'workflow',
  result: 'failed',
  trigger: 'webhook',
  durationMs: 4200,
  waitingOn: null,
  httpStatus: null,
  failure: { step: 'Fetch company', message: 'CRM returned 429' },
}

const ENTRY: AttentionItem = {
  item: { id: 'lead', name: 'Lead enrichment', kind: 'workflow' },
  run: FAILED_RUN,
  failures: 3,
  total: 10,
}

describe('Needs attention', () => {
  it('names the step and the reason, in the board’s words', () => {
    expect(attentionTitle(ENTRY)).toBe('Lead enrichment failed at “Fetch company”')
    expect(attentionDetail(ENTRY)).toBe('3 of the last 10 runs failed · CRM returned 429')
  })

  it('still reads without the failed run’s details', () => {
    const entry = { ...ENTRY, run: null }
    expect(attentionTitle(entry)).toBe('Lead enrichment failed')
    expect(attentionDetail(entry)).toBe('3 of the last 10 runs failed')
  })
})

describe('Shared', () => {
  it('names who calls what', () => {
    expect(sharedOutLabel({ name: 'Lead enrichment', usedBy: [{ name: 'IT' }] })).toBe(
      'Lead enrichment · used by IT',
    )
    expect(sharedOutLabel({ name: 'Quote follow-up' })).toBe('Quote follow-up')
  })
})

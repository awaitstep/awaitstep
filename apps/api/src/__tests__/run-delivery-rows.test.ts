import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StepManifest } from '@awaitstep/codegen'
import { deliveryRecord } from '../lib/run-delivery-rows.js'
import { createStepManifestCache } from '../lib/step-manifest-cache.js'
import { mockDb, resetStore, TEST_ORG_ID } from './helpers.js'
import { deliveredStep, runDelivery } from './fixtures/run-delivery.js'

const NOW = Date.parse('2026-12-05T12:00:00.000Z')
const CLAIMS = {
  organizationId: TEST_ORG_ID,
  workflowId: 'wf-1',
  connectionId: 'conn-1',
  versionId: 'v-1',
  versionNumber: 4,
  key: 'key-1',
}
const MANIFEST = { steps: [{ stepName: 'Fetch order', nodeId: 'node-fetch' }] } as StepManifest

describe('a delivery as the rows it is stored in', () => {
  it('is the run of the claims it was signed under, whatever it says of itself', () => {
    const record = deliveryRecord(
      CLAIMS,
      runDelivery(NOW, { workflow: 'another', runId: 'order-42', status: 'errored', endedBy: 'platform', endedAt: NOW - 500, error: { name: 'E', message: 'm' }, output: '{"a":1}', runRev: 6 }), // prettier-ignore
      undefined,
      NOW,
    )
    expect(record).toMatchObject({
      ...CLAIMS,
      instanceId: 'order-42',
      at: '2026-12-05T12:00:00.000Z',
      generation: NOW - 5_000,
      instanceAt: NOW - 6_000,
      runRev: 6,
      rev: 3,
      statusAt: NOW - 5_000,
      heardAt: NOW - 1_000,
      status: 'errored',
      endedBy: 'platform',
      startedAt: '2026-12-05T11:59:55.000Z',
      endedAt: '2026-12-05T11:59:59.500Z',
      output: '{"a":1}',
      error: '{"name":"E","message":"m"}',
      steps: [],
    })
  })

  const rowOf = (step: Parameters<typeof deliveredStep>[2], name = 'Fetch order') =>
    deliveryRecord(CLAIMS, runDelivery(NOW, { steps: [deliveredStep(name, NOW, step)] }), MANIFEST, NOW).steps[0]! // prettier-ignore

  it('names a step’s node from the version’s manifest, and its place among its name’s uses from 1', () => {
    expect(rowOf({ index: 2, rev: 9 })).toMatchObject({ stepName: 'Fetch order', nodeId: 'node-fetch', kind: 'do', stepIndex: 3, rev: 9, startedAt: '2026-12-05T11:59:56.000Z', endedAt: '2026-12-05T11:59:57.000Z' }) // prettier-ignore
    expect(rowOf({}, 'no such step').nodeId).toBeNull()
  })

  it.each([
    [{ kind: 'do', status: 'retrying', attempt: 3 }, { kind: 'do', status: 'running', attemptCount: 3 }], // prettier-ignore
    [{ kind: 'do', status: 'unknown', endedAt: null }, { kind: 'do', status: 'running', endedAt: null }], // prettier-ignore
    [{ kind: 'event', status: 'unknown', endedAt: null }, { kind: 'waitForEvent', status: 'waiting' }], // prettier-ignore
    [{ kind: 'sleep', status: 'waiting', endedAt: null, waitUntil: NOW + 60_000 }, { kind: 'sleep', status: 'waiting', waitUntil: '2026-12-05T12:01:00.000Z' }], // prettier-ignore
    [{ kind: 'do', status: 'errored', error: { name: 'E', message: 'm' } }, { status: 'errored', error: '{"name":"E","message":"m"}' }], // prettier-ignore
    [{ attempt: 0 }, { attemptCount: 1 }],
    // An inline node: its own kind, how often it ran, and running (not waiting) when its end is not known.
    [{ kind: 'inline', status: 'complete', attempt: 2 }, { kind: 'inline', status: 'complete', attemptCount: 2, attempts: null }], // prettier-ignore
    [{ kind: 'inline', status: 'unknown', endedAt: null }, { kind: 'inline', status: 'running' }], // prettier-ignore
  ] as const)('stores %j as %j', (step, row) => {
    expect(rowOf(step)).toMatchObject(row)
  })

  it('flags an output that was cut, which is one that no longer parses', () => {
    expect(rowOf({ output: '{"a":[1,2]}' })).toMatchObject({ output: '{"a":[1,2]}', outputTruncated: false }) // prettier-ignore
    expect(rowOf({ output: '{"a":[1,' })).toMatchObject({ output: '{"a":[1,', outputTruncated: true }) // prettier-ignore
    expect(rowOf({ output: null })).toMatchObject({ output: null, outputTruncated: false })
  })

  // Only a step's last tries are kept, so each carries which try it is: the list may begin past the first.
  it('keeps a step’s tries as the run page reads them, each with its number', () => {
    const tries = [
      {
        n: 11,
        startedAt: NOW - 9_000,
        endedAt: NOW - 8_000,
        error: { name: 'E', message: 'first' },
      },
      { n: 12, startedAt: NOW - 7_000, endedAt: null, error: null },
    ]
    expect(JSON.parse(rowOf({ attempts: tries }).attempts!)).toEqual([
      { number: 11, start: '2026-12-05T11:59:51.000Z', end: '2026-12-05T11:59:52.000Z', error: { name: 'E', message: 'first' } }, // prettier-ignore
      { number: 12, start: '2026-12-05T11:59:53.000Z' },
    ])
    expect(rowOf({ attempts: [] }).attempts).toBeNull()
  })

  // What a run keeps is bounded here, whatever its tracker sends: steps by what the platform allows a run.
  it('holds a run to its limits of steps, names, outputs and errors', () => {
    expect(deliveryRecord(CLAIMS, runDelivery(NOW), undefined, NOW)).toMatchObject({
      stepsLimit: 50_000,
      namesLimit: 4 * 1024 * 1024,
      outputsLimit: 1024 * 1024,
      detailsLimit: 4 * 1024 * 1024,
    })
  })

  it('has no start for a run whose code its tracker has not seen begin', () => {
    const record = deliveryRecord(CLAIMS, runDelivery(NOW, { startedAt: 0 }), undefined, NOW)
    expect(record.startedAt).toBeNull()
  })
})

describe('the step manifest a version went out with', () => {
  beforeEach(() => {
    resetStore()
    vi.restoreAllMocks()
  })

  it('is read once for a version, however many deliveries need it', async () => {
    const read = vi.spyOn(mockDb, 'getDeployedSnapshot').mockResolvedValue(JSON.stringify({ stepManifest: MANIFEST })) // prettier-ignore
    const manifestOf = createStepManifestCache()
    expect(await manifestOf(mockDb, CLAIMS, NOW)).toEqual(MANIFEST)
    expect(await manifestOf(mockDb, CLAIMS, NOW + 3_600_000)).toEqual(MANIFEST)
    expect(read).toHaveBeenCalledTimes(1)
    await manifestOf(mockDb, { ...CLAIMS, versionId: 'v-2' }, NOW)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('is looked for again a minute on when a version has none yet', async () => {
    const read = vi.spyOn(mockDb, 'getDeployedSnapshot').mockResolvedValue(null)
    const manifestOf = createStepManifestCache()
    expect(await manifestOf(mockDb, CLAIMS, NOW)).toBeUndefined()
    await manifestOf(mockDb, CLAIMS, NOW + 59_000)
    expect(read).toHaveBeenCalledTimes(1)
    read.mockResolvedValue(JSON.stringify({ stepManifest: MANIFEST }))
    expect(await manifestOf(mockDb, CLAIMS, NOW + 61_000)).toEqual(MANIFEST)
  })
})

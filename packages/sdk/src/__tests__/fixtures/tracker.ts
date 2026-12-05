// A tracker over memory, and a journal whose events are kept: the clock, the platform's answers and the
// app's acks are all the test's.
import { expect } from 'vitest'
import {
  applyAck,
  applyEvents,
  applyHistory,
  applyProbe,
  applySendFailure,
  buildDelivery,
  nudge,
  RunJournal,
  startHistory,
  TRACKER_DEFAULTS,
  wantsHistory,
  type JournalEvent,
  type JournalOptions,
  type PlatformRecord,
  type RunIdentity,
  type RunSink,
  type RunState,
  type StepRow,
  type TrackerConfig,
  type TrackerStore,
  type WorkflowHost,
} from '../../index.js'

/** `message` says what went wrong when `cond` does not hold. */
export const want = (cond: boolean, message: string) => expect(cond, message).toBe(true)

export function memory(): TrackerStore & { rows: Map<string, StepRow> } {
  const rows = new Map<string, StepRow>()
  return {
    rows,
    step: (key) => rows.get(key),
    saveStep: (row) => void rows.set(row.key, row),
    openSteps: () => [...rows.values()].filter((s) => s.ended_at === null),
    changedSince: (rev) =>
      [...rows.values()].filter((s) => s.rev > rev).sort((a, b) => a.rev - b.rev),
    stepsWithError: (error) => [...rows.values()].filter((s) => s.error === error),
    clearOutputs: (upto, over) => {
      for (const s of rows.values())
        if (s.rev <= upto && (s.output?.length ?? 0) > over) rows.set(s.key, { ...s, output: null })
    },
    clear: () => rows.clear(),
  }
}

export const CFG: TrackerConfig = { ...TRACKER_DEFAULTS, jitter: 0 }
export const ID: RunIdentity = { workflow: 'sample', runId: 'r', createdAt: 1000 }
export const step = { name: 's', kind: 'do' as const, index: 0 }
export const KEY = 'do:0:s'

export function tracker(cfg = CFG) {
  const store = memory()
  let run: RunState | undefined
  return {
    store,
    get run() {
      return run!
    },
    events(events: JournalEvent[], now: number, id = ID) {
      run = applyEvents(run, store, id, events, now, cfg, () => 0)
    },
    /** `askedAt`: when the platform was asked, if the answer took a while. */
    probe(probe: Parameters<typeof applyProbe>[2], now: number, askedAt = now) {
      applyProbe(run!, store, probe, now, cfg, () => 0, askedAt)
    },
    delivery: () => buildDelivery(run!, store, cfg),
    /** `sent`: the delivery the ack answers. */
    ack(
      rev: number,
      now: number,
      sent: { rev: number; runRev: number } = { rev, runRev: run!.runRev },
    ) {
      applyAck(run!, store, rev, sent, now, cfg, () => 0)
    },
    nudge(now: number) {
      return nudge(run!, now, cfg)
    },
    wantsHistory: () => wantsHistory(run!, store),
    startHistory: () => startHistory(run!),
    /**
     * A reading of the platform's record as the tracker makes one: counted, then applied. The whole record
     * unless `more` says where it stopped. `begun`: it was counted already, and the test did what came between.
     */
    history(
      record: PlatformRecord | null,
      now: number,
      part: { cursor: number; done?: boolean } = { cursor: 1_000 },
      begun = false,
    ) {
      if (!begun && !startHistory(run!)) return
      applyHistory(
        run!,
        store,
        record && { record, cursor: part.cursor, done: part.done ?? true },
        now,
      )
    },
    fail(f: Parameters<typeof applySendFailure>[1], now: number) {
      applySendFailure(run!, f, now, cfg, () => 0)
    },
  }
}

export function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs]
  return xs.flatMap((x, i) =>
    permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]),
  )
}

/** A journal whose calls to the sink are kept, one group per call, instead of sent. */
export function capture(run: RunIdentity = ID, options: Partial<JournalOptions> = {}) {
  const groups: JournalEvent[][] = []
  const sink: RunSink = {
    async emit(_run, events) {
      groups.push(events)
    },
  }
  return { journal: new RunJournal(sink, run, () => {}, options), groups }
}

export const tick = () => new Promise((r) => setTimeout(r, 5))
/** Long enough for an event the journal is holding back to have gone. */
export const held = () => new Promise((r) => setTimeout(r, 90))

export const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/** A host that does what it is asked at once and keeps nothing. */
export const passthrough: WorkflowHost = {
  do: async (_name, _config, fn) => fn({ attempt: 1 }),
  sleep: async () => {},
  sleepUntil: async () => {},
  waitForEvent: async () => undefined as never,
  startWorkflow: async () => ({ id: 'i' }) as never,
  workflowStatus: async () => ({ status: 'running' }) as never,
  getInstance: async () => null,
  callScript: async () => undefined,
}

/** The step after `events`, applied in every order: one result if the merge does not depend on the order. */
export function everyOrder(events: JournalEvent[], key: string): string[] {
  const results = new Set<string>()
  for (const order of permutations(events.map((_, i) => i))) {
    const t = tracker()
    for (const i of order) t.events([events[i]!], 100_000)
    const r = t.store.rows.get(key)
    results.add(`${r?.status}/${r?.attempt}/${r?.started_at}/${r?.ended_at}/${r?.wait_until}`)
  }
  return [...results]
}

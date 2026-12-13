// The journal: what a run says about itself as it goes. It sends typed events to a sink without the run
// waiting for them, and nothing in it is specific to a provider.
import type { StepConfig } from '../runtime.js'
import { expectedMs } from './expected-ms.js'
import { JOURNAL_DEFAULTS, type JournalOptions } from './journal-options.js'
import {
  ERROR_MESSAGE_CHARS,
  ERROR_NAME_CHARS,
  MAX_STEPS,
  OUTPUT_CHARS,
  cutText,
  safeText,
  STEP_KEYS_CHARS,
  stepKey,
  stepName,
  valueText,
  type ErrorInfo,
  type JournalEvent,
  type RunIdentity,
  type RunSink,
  type StepKind,
  type StepRef,
} from './wire.js'

/** The longest a run's end waits for this run's earlier events to land, so the tracker has the steps first. */
const FLUSH_MS = 5_000
/** The longest the run itself waits for its end to reach the tracker. */
const END_MS = 2_000
/** How long an event that is no news on a replay is kept back, so that a replay's events travel in one call. */
const HOLD_MS = 50
/**
 * How long an inline node's mark, or a durable step's start, waits for the next event to take it along.
 * Inline code is not a step: the platform makes no call for it, so its marks cost a call to the tracker only
 * when nothing else is said for this long (a node that takes its time), and a loop of them costs one call
 * for each such stretch. A step's start travels with its end when the step is over within it, so a quick
 * step is one call to the tracker, not two.
 */
export const RIDE_MS = 1_000

/** Whether `p` settles, either way, within `ms`. Leaves no timer set behind it. */
export function settlesWithin(p: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms)
    const settled = () => {
      clearTimeout(timer)
      resolve(true)
    }
    p.then(settled, settled)
  })
}

const text = (value: unknown) => (value === undefined ? null : valueText(value, OUTPUT_CHARS))

/** An error as it is kept. Never throws, whatever was thrown (an object with no `toString`, a getter that throws). */
export function errorInfo(err: unknown): ErrorInfo {
  try {
    const e =
      err instanceof Error
        ? { name: String(err.name), message: String(err.message) }
        : { name: 'Error', message: String(err) }
    return {
      name: safeText(cutText(e.name, ERROR_NAME_CHARS)),
      message: safeText(cutText(e.message, ERROR_MESSAGE_CHARS)),
    }
  } catch {
    return { name: 'Error', message: 'an error that could not be read' }
  }
}

/** How a step's attempt came out: its output, or its error and whether the step is over with it. */
export type AttemptResult = { output: unknown } | { error: unknown; final: boolean }

/** One run's journal. Every method is safe to call from the run's code: none throws, none is waited for. */
export class RunJournal {
  /** Every step the run reached, in order (rebuilt on replay: cached steps still pass through here). */
  readonly executed: string[] = []
  private readonly uses = new Map<string, number>()
  private readonly pending = new Set<Promise<unknown>>()
  private buffer: JournalEvent[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Resolves when the batch being held has been sent. */
  private held: Promise<void> | undefined
  /** When the batch being held goes. */
  private heldUntil = 0
  private heldResolve: (() => void) | undefined
  readonly options: JournalOptions
  /** Calls made to the sink, and how many failed. */
  sent = 0
  failed = 0
  /** Events not sent because the run had used up its calls. */
  dropped = 0

  /** The run, and when this run of its code began. */
  readonly run: RunIdentity

  constructor(
    private readonly sink: RunSink,
    run: RunIdentity,
    /** Keeps the run's isolate alive until a send has landed (`ctx.waitUntil`). */
    private readonly waitUntil: (p: Promise<unknown>) => void,
    options: Partial<JournalOptions> = {},
  ) {
    // A setting given as undefined is one not given: a default never goes missing.
    const given = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined))
    this.options = { ...JOURNAL_DEFAULTS, ...given }
    this.run = { ...run, codeAt: Date.now() }
  }

  /** The step's place in the run: its name and kind, and which use of them this is. */
  ref(given: string, kind: StepKind): StepRef {
    // The name as it is kept, before its uses are counted: two long names cut to the same text are then the
    // first and second use of it, not one step.
    const name = stepName(given)
    const k = `${kind}:${name}`
    const index = this.uses.get(k) ?? 0
    this.uses.set(k, index + 1)
    const ref = { name, kind, index }
    this.executed.push(stepKey(ref))
    return ref
  }

  private send(events: JournalEvent[]): Promise<void> {
    // Out of calls: only the end still goes. The steps it names that never reported are the tracker's to find.
    const spent = !this.sink.unmetered && this.sent >= this.options.maxCalls
    if (spent && !events.some((e) => e.t === 'run-end')) {
      this.dropped += events.length
      return Promise.resolve()
    }
    this.sent++
    const p = (async () => {
      await this.sink.emit(this.run, events)
    })().catch(() => {
      this.failed++
    })
    this.pending.add(p)
    void p.finally(() => this.pending.delete(p))
    this.keepAlive(p)
    return p
  }

  /** Sends go out from timers as well as from the run's own calls, so this guards itself. */
  private keepAlive(p: Promise<unknown>): void {
    try {
      this.waitUntil(p)
    } catch {
      this.failed++
    }
  }

  private flushBuffer(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    const held = this.heldResolve
    this.held = this.heldResolve = undefined
    if (!this.buffer.length) {
      held?.()
      return Promise.resolve()
    }
    const events = this.buffer
    this.buffer = []
    const p = this.send(events)
    if (held) void p.then(held)
    return p
  }

  /**
   * Sends an event without waiting. `now` skips the batching hold. `hold` keeps it back a moment even with no
   * batching, for the next event to take along. Resolves once it has landed or failed.
   */
  private emit(
    event: JournalEvent,
    when: 'now' | 'batch' | 'hold' | 'ride' = 'batch',
  ): Promise<void> {
    this.buffer.push(event)
    const { batchMs } = this.options
    const own = when === 'ride' ? RIDE_MS : when === 'hold' ? HOLD_MS : 0
    const holdMs = Math.max(batchMs, own)
    if (when === 'now' || holdMs <= 0) return this.flushBuffer()
    // One timer per batch: the first event starts it, later ones ride along. One that may be held less long
    // than the batch still has to wait brings the batch forward.
    const dueAt = Date.now() + holdMs
    if (this.held && dueAt >= this.heldUntil) return this.held
    if (this.timer) clearTimeout(this.timer)
    this.heldUntil = dueAt
    this.timer = setTimeout(() => void this.flushBuffer(), holdMs)
    this.held ??= new Promise<void>((resolve) => {
      this.heldResolve = resolve
    })
    return this.held
  }

  private due(at: number, withinMs: number): number {
    return at + withinMs + this.options.graceMs
  }

  /**
   * Every call the run's code makes into the journal goes through here: whatever goes wrong inside, nothing is
   * thrown back. A run never fails, and a step is never retried, because its journal could not be kept.
   */
  private guarded<T>(fn: () => T): T | undefined {
    try {
      const out = fn()
      if (out instanceof Promise) return out.catch(() => undefined) as T
      return out
    } catch {
      this.failed++
      return undefined
    }
  }

  runStarted(): void {
    this.guarded(() => {
      // Every time the body starts, however old the instance: a replay's is one more event the tracker passes
      // over, and it is the only sign of a restart, which keeps the creation time of the run before it.
      const at = Date.now()
      void this.emit({ t: 'run-start', at, expectBy: at + this.options.graceMs }, 'hold')
    })
  }

  stepStarted(ref: StepRef, attempt: number, config: StepConfig | undefined): void {
    this.guarded(() => {
      const at = Date.now()
      const expectBy = this.due(at, expectedMs(config?.timeout, this.options.stepTimeoutMs))
      // Held for its end to take along. Safe to hold: a start is lost only when the code is stopped inside
      // the step, and the platform then runs the step again, which says so here. A sink whose calls cost
      // nothing (a test session's) is told at once.
      const when = this.sink.unmetered ? 'batch' : 'ride'
      void this.emit({ t: 'step-start', ...ref, attempt, at, expectBy }, when)
    })
  }

  /** `when`: `hold` for an end that is most likely not news, so that it need not travel alone. */
  stepEnded(
    ref: StepRef,
    attempt: number,
    result: AttemptResult,
    config: StepConfig | undefined,
    when: 'batch' | 'hold' = 'batch',
  ): void {
    this.guarded(() => {
      const at = Date.now()
      const ok = 'output' in result
      const status = ok ? 'complete' : result.final ? 'errored' : 'retrying'
      const retry = config?.retries ?? this.options.retry
      const base = expectedMs(retry.delay, expectedMs(this.options.retry.delay, 0))
      const delay =
        retry.backoff === 'constant'
          ? base
          : retry.backoff === 'linear'
            ? base * attempt
            : base * 2 ** (attempt - 1)
      void this.emit(
        {
          t: 'step-end',
          ...ref,
          attempt,
          status,
          output: ok ? text(result.output) : undefined,
          error: ok ? undefined : errorInfo(result.error),
          at,
          // After a retry the next attempt is due after its delay; otherwise the next event should follow at once.
          expectBy: status === 'retrying' ? this.due(at, delay) : at + this.options.graceMs,
        },
        when,
      )
    })
  }

  waiting(ref: StepRef, until: number): void {
    this.guarded(() => {
      const at = Date.now()
      // Not held back: a platform may stop the run's code soon after a wait begins.
      void this.emit(
        { t: 'wait-start', ...ref, until, at, expectBy: until + this.options.graceMs },
        'now',
      )
    })
  }

  /**
   * `failed`: the wait ended without what it waited for (an event that never came). `replayed`: it was over
   * before this run of the code began, so the tracker most likely has it and it need not travel alone.
   */
  waitEnded(ref: StepRef, output?: unknown, failed?: { error: unknown }, replayed = false): void {
    this.guarded(() => {
      const at = Date.now()
      void this.emit(
        {
          t: 'wait-end',
          ...ref,
          output: text(output),
          error: failed ? errorInfo(failed.error) : undefined,
          at,
          expectBy: at + this.options.graceMs,
        },
        replayed ? 'hold' : 'batch',
      )
    })
  }

  /**
   * An inline node or a block began, ended or threw. It waits for the next event to take it along
   * ({@link RIDE_MS}). `ref`: the place `ref(name, 'inline' | 'block')` gave when it began.
   */
  marked(ref: StepRef, what: 'start' | 'end' | 'failed', error?: unknown): void {
    this.guarded(() => {
      const at = Date.now()
      void this.emit(
        {
          t: 'mark',
          ...ref,
          what,
          error: what === 'failed' ? errorInfo(error) : undefined,
          at,
          // Nothing bounds how long inline code takes; a step's own limit is as good a guess as there is.
          expectBy:
            what === 'start' ? this.due(at, this.options.stepTimeoutMs) : at + this.options.graceMs,
        },
        'ride',
      )
    })
  }

  /**
   * The run's end. Lets this run's sends still on their way land first (up to FLUSH_MS), so the tracker has
   * the last steps before it has the end, then waits a bounded time for the end itself to land.
   */
  async ended(outcome: { output: unknown } | { error: unknown }): Promise<void> {
    await this.guarded(() => this.end(outcome))
  }

  private async end(outcome: { output: unknown } | { error: unknown }): Promise<void> {
    const at = Date.now()
    const p = (async () => {
      void this.flushBuffer()
      await settlesWithin(Promise.allSettled([...this.pending]), FLUSH_MS)
      const keys = [...this.executed]
      // A list the tracker would cut is not sent: the tracker then finds the steps from the platform's record.
      const listed = keys.length <= MAX_STEPS && JSON.stringify(keys).length <= STEP_KEYS_CHARS
      const ok = 'output' in outcome
      await this.emit(
        {
          t: 'run-end',
          status: ok ? 'complete' : 'errored',
          output: ok ? text(outcome.output) : undefined,
          error: ok ? undefined : errorInfo(outcome.error),
          at,
          stepKeys: listed ? keys : undefined,
        },
        'now',
      )
    })()
    const landed = p.catch(() => undefined)
    this.keepAlive(landed)
    await settlesWithin(landed, END_MS)
  }
}

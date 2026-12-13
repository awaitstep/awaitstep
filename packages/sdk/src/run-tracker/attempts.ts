// A step's tries, as the tracker keeps them: the last few, each with when it began and ended and what it
// failed with. Kept beside the step's own fields, which say only how many there were and how the last went.
import { cleanError } from './clean-event.js'
import {
  MAX_ATTEMPT,
  ATTEMPT_ERROR_CHARS,
  ATTEMPTS_KEPT,
  safeText,
  whole,
  type ErrorInfo,
  type StepTry,
} from './wire.js'

/** A try's error, shorter than a step's own: there may be ten of them in one row. */
function attemptError(error: ErrorInfo | null | undefined): ErrorInfo | null {
  if (!error) return null
  return { name: error.name, message: safeText(error.message.slice(0, ATTEMPT_ERROR_CHARS)) }
}

const earliest = (a: number | null, b: number | null | undefined) =>
  a === null ? (b ?? null) : b === null || b === undefined ? a : Math.min(a, b)

/** Two accounts of the same try as one: the earliest start and the earliest end stand, in whatever order. */
function merged(a: StepTry, b: StepTry): StepTry {
  const endedAt = earliest(a.endedAt, b.endedAt)
  // The error is the one said with the end that stands.
  const fromB = b.endedAt !== null && (a.endedAt === null || b.endedAt < a.endedAt)
  return {
    n: a.n,
    startedAt: earliest(a.startedAt, b.startedAt),
    endedAt,
    error: endedAt === null ? null : fromB ? b.error : a.error,
  }
}

/** Two lists of tries as one, in order, the last `ATTEMPTS_KEPT` of them. */
export function mergeAttempts(a: StepTry[], b: StepTry[]): StepTry[] {
  const byNumber = new Map<number, StepTry>()
  for (const attempt of [...a, ...b]) {
    const held = byNumber.get(attempt.n)
    byNumber.set(attempt.n, held ? merged(held, attempt) : attempt)
  }
  return [...byNumber.values()].sort((x, y) => x.n - y.n).slice(-ATTEMPTS_KEPT)
}

export const parseAttempts = (kept: string | null): StepTry[] =>
  kept ? (JSON.parse(kept) as StepTry[]) : []

/** The kept tries after one more is said to have begun or ended. The same text for the same tries. */
export function attemptsAfter(
  kept: string | null,
  said: { n: number; startedAt?: number; endedAt?: number; error?: ErrorInfo | null },
): string {
  const one: StepTry = {
    n: said.n,
    startedAt: said.startedAt ?? null,
    endedAt: said.endedAt ?? null,
    error: said.endedAt === undefined ? null : attemptError(said.error),
  }
  return JSON.stringify(mergeAttempts(parseAttempts(kept), [one]))
}

/** Tries from outside the tracker (the platform's record) as it keeps them; what is no try is left out. */
export function cleanAttempts(given: unknown, now: number): StepTry[] {
  if (!Array.isArray(given)) return []
  const tries: StepTry[] = []
  for (const g of given.slice(-ATTEMPTS_KEPT * 4) as unknown[]) {
    if (!g || typeof g !== 'object') continue
    const a = g as Record<string, unknown>
    const n = whole(a.n, MAX_ATTEMPT)
    if (n === null || n < 1 || n !== a.n) continue
    const endedAt = whole(a.endedAt, now)
    tries.push({
      n,
      startedAt: whole(a.startedAt, now),
      endedAt,
      error: endedAt === null ? null : attemptError(cleanError(a.error)),
    })
  }
  return mergeAttempts([], tries)
}

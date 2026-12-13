import type { ProcessLogEntry } from '@awaitstep/codegen'
import { MAX_NAME } from './step-records.js'

// What a scheduled fire in a test session gave back. The session's entry
// prints one marked line per run; the runner shows it in Output as a block
// like a trigger's answer, under the schedule's name.
//
// The marker keeps honest output from being read as a report, not a boundary:
// the session's code runs where the token is written (the test entry, and on
// Sandbox the process list), so code set on it can print a report of its own.
// That only ever reaches its own owner's Output and Instance picker.

/** The prefix of a schedule report line, unique to one session (`token`). */
export function scheduleMarker(token: string): string {
  return `\u001eawaitstep-schedule:${token} `
}

/** Whether a line is one of this session's schedule reports. */
export function isScheduleLine(line: string, marker: string): boolean {
  return line.includes(marker)
}

interface ScheduleReport {
  schedule: string
  ok: boolean
  output?: string
  cut?: boolean
  error?: { name?: string; message?: string }
}

function reportOf(value: unknown): ScheduleReport | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (typeof record['schedule'] !== 'string' || typeof record['ok'] !== 'boolean') return null
  return record as unknown as ScheduleReport
}

/** One line of a name: a schedule is shown as the heading of its block. */
function nameOf(schedule: string): string {
  return schedule.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)
}

/** What Output shows for a report of this session's that can't be read: never the line, which holds the marker. */
export const UNREADABLE_SCHEDULE_REPORT: Pick<ProcessLogEntry, 'stream' | 'text'> = {
  stream: 'stderr',
  text: 'A schedule’s report could not be read',
}

/**
 * The Output entry a schedule report line stands for: `Schedule <name>` over
 * what the run returned, or `Schedule <name> failed` over its error. Null for
 * a line that is not a well-formed report.
 */
export function scheduleReportEntry(
  line: string,
  marker: string,
): Pick<ProcessLogEntry, 'stream' | 'text'> | null {
  const at = line.indexOf(marker)
  if (at === -1) return null
  let report: ScheduleReport | null
  try {
    report = reportOf(JSON.parse(line.slice(at + marker.length)))
  } catch {
    return null
  }
  if (!report) return null
  const name = nameOf(report.schedule)
  if (!report.ok) {
    const error = report.error
    const detail = error
      ? [error.name, error.message].filter((part) => typeof part === 'string' && part).join(': ')
      : ''
    const heading = `Schedule ${name} failed`
    return { stream: 'stderr', text: detail ? `${heading}\n${detail}` : heading }
  }
  const output = typeof report.output === 'string' ? report.output : ''
  const body = output && report.cut ? `${output}…` : output
  return { stream: 'stdout', text: body ? `Schedule ${name}\n${body}` : `Schedule ${name}` }
}

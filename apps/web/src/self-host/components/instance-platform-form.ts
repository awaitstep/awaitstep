import type { DeployLogging } from '@awaitstep/ir'
import type { ApiInstancePlatform } from '@awaitstep/ir/self-host'

// The Platform settings tab's Cloudflare form as plain data: the five logging
// switches, in page order, and what changed.

export type LoggingSwitch = keyof DeployLogging

/** The switches in page order, each with what it turns on. */
export const LOGGING_SWITCHES: readonly LoggingSwitch[] = [
  'logs',
  'keepLogs',
  'invocationLogs',
  'traces',
  'keepTraces',
]

export const LOGGING_COPY: Record<LoggingSwitch, { label: string; description: string }> = {
  logs: { label: 'Logs', description: 'Console output and uncaught errors.' },
  keepLogs: {
    label: 'Keep logs',
    description:
      'Searchable in the Cloudflare dashboard for 7 days. Cloudflare charges for what it keeps.',
  },
  invocationLogs: { label: 'Invocation events', description: 'One event per request.' },
  traces: { label: 'Traces', description: 'What each invocation did, span by span.' },
  keepTraces: {
    label: 'Keep traces',
    description: 'Searchable in the Cloudflare dashboard. Cloudflare charges for what it keeps.',
  },
}

/** Why a switch can't be changed here, or undefined when it can. */
export function loggingLocked(logging: DeployLogging, name: LoggingSwitch): string | undefined {
  if (!logging.logs && (name === 'keepLogs' || name === 'invocationLogs')) return 'Logs are off.'
  if (!logging.traces && name === 'keepTraces') return 'Traces are off.'
  return undefined
}

/** The switches to save, or null when they are what is saved already. */
export function loggingChange(
  saved: ApiInstancePlatform,
  logging: DeployLogging,
): DeployLogging | null {
  return LOGGING_SWITCHES.every((name) => saved.cloudflare.logging[name] === logging[name])
    ? null
    : logging
}

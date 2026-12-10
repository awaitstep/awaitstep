// What a deployed Worker records, in the switches a person sets: logs and
// traces, whether each is kept in the Cloudflare dashboard, and invocation
// logs (one event per request). Shared by the providers that deploy Workers,
// the instance setting that changes the default, and the dashboard.

export interface DeployLogging {
  /** Console output and uncaught errors. */
  logs: boolean
  /** What each invocation did, as traces. */
  traces: boolean
  /** Keep logs in the Cloudflare dashboard, where Cloudflare bills for them. */
  keepLogs: boolean
  /** Keep traces there too. */
  keepTraces: boolean
  /** One event per request. */
  invocationLogs: boolean
}

/**
 * The built-in default for a Worker deployed to someone's account: on, but
 * not kept. Cloudflare charges for the logs and traces it keeps, so a
 * workflow that says nothing records them where it is easiest to stop.
 */
export const DEFAULT_DEPLOY_LOGGING: DeployLogging = {
  logs: true,
  traces: true,
  keepLogs: false,
  keepTraces: false,
  invocationLogs: true,
}

/** Whether the switches are the built-in default, which an install then follows as it changes. */
export function isDefaultDeployLogging(logging: DeployLogging): boolean {
  return (Object.keys(DEFAULT_DEPLOY_LOGGING) as (keyof DeployLogging)[]).every(
    (name) => logging[name] === DEFAULT_DEPLOY_LOGGING[name],
  )
}

/** The switches as one line for an audit entry, e.g. "Logs on, kept off · Invocation events on · …". */
export function describeDeployLogging(logging: DeployLogging): string {
  const onOff = (value: boolean) => (value ? 'on' : 'off')
  return [
    `Logs ${onOff(logging.logs)}, kept ${onOff(logging.keepLogs)}`,
    `Traces ${onOff(logging.traces)}, kept ${onOff(logging.keepTraces)}`,
    `Invocation events ${onOff(logging.invocationLogs)}`,
  ].join(' · ')
}

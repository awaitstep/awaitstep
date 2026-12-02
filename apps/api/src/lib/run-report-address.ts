import { RUN_REPORTS_PATH, type RunReports } from './run-reports.js'

const LOCAL_SUFFIX = /(^|\.)(localhost|local|internal|test|lan|home\.arpa)$/
const PRIVATE_V4 =
  /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./

/** Whether a deployed Worker, out on the internet, can't reach this host. */
function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('[')) return /^\[(::1?\]|::ffff:|f[cd]|fe[89ab])/.test(host)
  if (PRIVATE_V4.test(host)) return true
  return LOCAL_SUFFIX.test(host) || !host.includes('.')
}

/**
 * Where this install's deploys report their runs. `override` is taken as it is
 * (a tunnel, say), if its token wouldn't cross the internet unencrypted; without one it is the configured public URL, when a
 * deployed Worker could reach that. Undefined: nothing reports, and runs are
 * read on their own.
 */
export function runReportsAt(
  addresses: { override: string | undefined; publicUrl: string | undefined },
  secret: string,
): RunReports | undefined {
  const { override, publicUrl } = addresses
  if (override) {
    const url = parsed(override)
    if (!url || (url.protocol !== 'https:' && !isLocalHost(url.hostname))) {
      throw new Error('RUN_REPORT_URL must be an https URL without a user or password')
    }
    return { url: endpoint(url), secret }
  }
  const url = publicUrl ? parsed(publicUrl) : null
  if (!url || url.protocol !== 'https:' || isLocalHost(url.hostname)) return undefined
  return { url: endpoint(url), secret }
}

function parsed(value: string): URL | null {
  const url = URL.canParse(value) ? new URL(value) : null
  return url && /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null
}

function endpoint(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${RUN_REPORTS_PATH}`
}

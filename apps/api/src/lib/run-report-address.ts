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
 * Where this install's deploys report their runs: `override` when set (a tunnel, say), else the configured
 * public URL. An address a deployed Worker can't reach, or one that is not encrypted, is still the address,
 * with a mark each deploy turns into a warning: an install on such an address worked before runs reported
 * themselves, and its deploys still go out. Undefined only with no address at all: nothing reports.
 */
export function runReportsAt(
  addresses: { override: string | undefined; publicUrl: string | undefined },
  secret: string,
): RunReports | undefined {
  const { override, publicUrl } = addresses
  const url = parsed(override || publicUrl || '')
  if (override && !url) {
    throw new Error('RUN_REPORT_URL must be an http or https URL without a user or password')
  }
  if (!url) return undefined
  if (isLocalHost(url.hostname)) return { url: endpoint(url), secret, unreachable: true }
  // A local address is not marked unencrypted: nothing sent to it crosses the internet.
  if (url.protocol !== 'https:') return { url: endpoint(url), secret, unencrypted: true }
  return { url: endpoint(url), secret }
}

export const REPORTS_UNREACHABLE =
  'Cloudflare can’t reach this app’s address, so runs stay Queued here. Set RUN_REPORT_URL to a public address (a tunnel works) and deploy again.'
export const REPORTS_UNENCRYPTED =
  'Run reports travel unencrypted, with what each run was given and gave back. Use an https address.'

/** What a deploy says of where its runs will report, when that is worth a warning. */
export function reportWarnings(reports: RunReports): string[] {
  if (reports.unreachable) return [REPORTS_UNREACHABLE]
  return reports.unencrypted ? [REPORTS_UNENCRYPTED] : []
}

function parsed(value: string): URL | null {
  const url = URL.canParse(value) ? new URL(value) : null
  return url && /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null
}

function endpoint(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${RUN_REPORTS_PATH}`
}

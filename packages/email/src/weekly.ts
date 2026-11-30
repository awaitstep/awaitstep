import { WEEKLY_HTML } from './templates/__generated__/weekly.js'
import { fill, rendered, type RenderedEmail } from './render.js'
import {
  attentionList,
  busiestList,
  count,
  statsRow,
  type AttentionItem,
  type BusyItem,
} from './weekly-fragments.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "24–30 Oct", "28 Oct – 3 Nov" across two months, "28 Dec 2026 – 3 Jan 2027" across two years. UTC. */
export function weekRange(fromIso: string, toIso: string): string {
  const from = new Date(fromIso)
  const to = new Date(toIso)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return ''
  const day = (d: Date, year: boolean) =>
    `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`
  if (from.getUTCFullYear() !== to.getUTCFullYear()) return `${day(from, true)} – ${day(to, true)}`
  return from.getUTCMonth() === to.getUTCMonth()
    ? `${from.getUTCDate()}–${day(to, false)}`
    : `${day(from, false)} – ${day(to, false)}`
}

function signed(n: number, unit = ''): string {
  return `${n > 0 ? '+' : '−'}${Math.abs(n)}${unit}`
}

/** The share of runs that passed, to one decimal; a week with a failure never reads 100%. */
function passRate(runs: number, failed: number): number | null {
  if (runs <= 0) return null
  const rate = Math.round(((runs - failed) / runs) * 1000) / 10
  return failed > 0 ? Math.min(rate, 99.9) : rate
}

/** T8 — the week's runs in an organization, counted over what the reader can open. */
export async function renderWeeklyEmail(props: {
  /** The Runs page. */
  url: string
  orgName: string
  /** The first and last day of the week. */
  from: string
  until: string
  runs: number
  failed: number
  /** The week before, for the changes under each figure; left out when there is none. */
  previous?: { runs: number; failed: number }
  /** The workflows that failed, worst first. */
  attention?: AttentionItem[]
  /** The workflows that ran most, busiest first. */
  busiest?: BusyItem[]
  to?: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const runs = Math.max(0, props.runs)
  const failed = Math.min(runs, Math.max(0, props.failed))
  const passed = passRate(runs, failed)
  const before = props.previous
  const beforePassed = before ? passRate(before.runs, Math.min(before.runs, before.failed)) : null
  const runsChange =
    before && before.runs > 0 ? Math.round(((runs - before.runs) / before.runs) * 100) : 0
  const passedChange =
    passed !== null && beforePassed !== null ? Math.round((passed - beforePassed) * 10) / 10 : 0
  const failedChange = before ? failed - before.failed : 0
  const stats = [
    {
      label: 'Runs',
      value: count(runs),
      delta: runsChange ? `${signed(runsChange, '%')} vs last week` : undefined,
      better: runsChange > 0,
    },
    {
      label: 'Passed',
      value: passed === null ? '–' : `${passed}%`,
      delta: passedChange
        ? `${signed(passedChange)} ${Math.abs(passedChange) === 1 ? 'pt' : 'pts'}`
        : undefined,
      better: passedChange > 0,
    },
    {
      label: 'Failed',
      value: count(failed),
      delta: failedChange ? `${signed(failedChange)} vs last week` : undefined,
      better: failedChange < 0,
    },
  ]
  const html = fill(WEEKLY_HTML, {
    __RUNS_URL__: props.url,
    __HEADLINE__: `Your week in ${props.orgName}`,
    __RANGE_LABEL__: weekRange(props.from, props.until),
    __STATS_HTML__: statsRow(stats),
    __LISTS_HTML__: attentionList(props.attention ?? []) + busiestList(props.busiest ?? []),
    __PREVIEW_LINE__: `${count(runs)} ${runs === 1 ? 'run' : 'runs'}, ${count(failed)} failed.`,
    __FOOTER_NOTE__: '',
    __APP_NAME__: props.appName ?? 'AwaitStep',
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, `Your week in ${props.orgName}`)
}

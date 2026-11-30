import { esc } from './fragments.js'
import { FONT, LIGHT, SIZE, styleAttr } from './theme.js'

export interface WeeklyStat {
  label: string
  value: string
  /** "+12% vs last week"; left out when there is no week to compare with. */
  delta?: string
  /** The change is for the better, so it is written in green. */
  better?: boolean
}

export interface AttentionItem {
  workflowName: string
  /** "Sales · fails at Fetch company". */
  detail?: string
  failed: number
}

export interface BusyItem {
  workflowName: string
  runs: number
}

/** "1,284". */
export function count(n: number): string {
  return Math.round(n).toLocaleString('en-US')
}

/** The week's figures side by side, between two rules. */
export function statsRow(stats: WeeklyStat[]): string {
  const quiet = (margin: string, tone: 'faint' | 'ok' = 'faint') =>
    `class="ae-${tone}" style="${styleAttr({ margin, fontSize: `${SIZE.foot}px`, lineHeight: '1.4', color: LIGHT[tone] })}"`
  const cells = stats
    .map(
      (stat) =>
        `<td style="padding:22px 12px 22px 0;vertical-align:top">` +
        `<p ${quiet('0 0 7px')}>${esc(stat.label)}</p>` +
        `<p class="ae-text" style="${styleAttr({ margin: 0, fontSize: '27px', lineHeight: '1', fontWeight: 600, letterSpacing: '-0.02em', color: LIGHT.text })}">${esc(stat.value)}</p>` +
        (stat.delta
          ? `<p ${quiet('7px 0 0', stat.better ? 'ok' : 'faint')}>${esc(stat.delta)}</p>`
          : '') +
        `</td>`,
    )
    .join('')
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="ae-line" ` +
    `style="${styleAttr({ tableLayout: 'fixed', borderCollapse: 'collapse', borderTop: `1px solid ${LIGHT.line}`, borderBottom: `1px solid ${LIGHT.line}`, margin: '0 0 6px', fontFamily: FONT })}">` +
    `<tbody><tr>${cells}</tr></tbody></table>`
  )
}

function section(title: string, rows: string): string {
  const label = styleAttr({
    margin: '36px 0 2px',
    fontSize: '12px',
    lineHeight: '1.5',
    fontWeight: 600,
    letterSpacing: '0.07em',
    textTransform: 'uppercase',
    color: LIGHT.faint,
  })
  return (
    `<h2 class="ae-faint" style="${label}">${esc(title)}</h2>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${styleAttr({ borderCollapse: 'collapse', fontFamily: FONT })}"><tbody>${rows}</tbody></table>`
  )
}

const cell = { padding: '14px 0', borderBottom: `1px solid ${LIGHT.line}`, verticalAlign: 'middle' }

/** The workflows that failed this week, worst first as given; empty when there are none. */
export function attentionList(items: AttentionItem[]): string {
  if (items.length === 0) return ''
  const rows = items
    .map(
      (item) =>
        `<tr><td class="ae-line" style="${styleAttr({ ...cell, wordBreak: 'break-word' })}">` +
        `<p class="ae-text" style="${styleAttr({ margin: 0, fontSize: '15px', lineHeight: '1.4', fontWeight: 600, color: LIGHT.text })}">${esc(item.workflowName)}</p>` +
        (item.detail
          ? `<p class="ae-faint" style="${styleAttr({ margin: '3px 0 0', fontSize: `${SIZE.label}px`, lineHeight: '1.4', color: LIGHT.faint })}">${esc(item.detail)}</p>`
          : '') +
        `</td><td class="ae-danger ae-line" align="right" style="${styleAttr({ ...cell, paddingLeft: '16px', whiteSpace: 'nowrap', fontSize: `${SIZE.small}px`, fontWeight: 600, color: LIGHT.danger })}">${count(item.failed)} failed</td></tr>`,
    )
    .join('')
  return section('Needs attention', rows)
}

/** The workflows that ran most, each with a bar against the busiest; empty when there are none. */
export function busiestList(items: BusyItem[]): string {
  if (items.length === 0) return ''
  const most = Math.max(...items.map((item) => item.runs), 1)
  const rows = items
    .map((item) => {
      const share = Math.max(2, Math.min(100, Math.round((item.runs / most) * 100)))
      const pill = { borderRadius: '999px', fontSize: '0', lineHeight: '4px' }
      const track = styleAttr({ ...pill, width: '84px', backgroundColor: LIGHT.line })
      const bar = styleAttr({ ...pill, height: '4px', backgroundColor: LIGHT.ok, opacity: '0.75' })
      // Cells, not divs: Outlook sizes a cell from its attributes and ignores a div's.
      const meter =
        `<table role="presentation" aria-hidden="true" width="84" cellpadding="0" cellspacing="0" bgcolor="${LIGHT.line}" class="ae-line-bg" style="${track}"><tbody><tr>` +
        `<td width="${share}%" height="4" bgcolor="${LIGHT.ok}" class="ae-ok-bg" style="${bar};mso-line-height-rule:exactly">&nbsp;</td>` +
        (share < 100 ? `<td style="font-size:0;line-height:4px">&nbsp;</td>` : '') +
        `</tr></tbody></table>`
      return (
        `<tr><td class="ae-text ae-line" style="${styleAttr({ ...cell, fontSize: '15px', lineHeight: '1.4', color: LIGHT.text, wordBreak: 'break-word' })}">${esc(item.workflowName)}</td>` +
        `<td class="ae-line" style="${styleAttr({ ...cell, width: '84px', paddingLeft: '16px' })}">${meter}</td>` +
        `<td class="ae-text ae-line" align="right" style="${styleAttr({ ...cell, width: '1%', paddingLeft: '12px', whiteSpace: 'nowrap', fontSize: `${SIZE.small}px`, color: LIGHT.text })}">${count(item.runs)}</td></tr>`
      )
    })
    .join('')
  return section('Busiest workflows', rows)
}

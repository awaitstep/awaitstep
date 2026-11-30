import { FONT, LIGHT, MONO, SIZE, styleAttr } from './theme.js'

// Controls (CR/LF included), zero-width and direction characters: never in a name a mail shows.
export const UNSAFE_TEXT =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g

/** Typed text on one line: line breaks and tabs become a space, other controls and direction overrides go. */
export function inline(s: string): string {
  return s.replace(/[\r\n\t]+/g, ' ').replace(UNSAFE_TEXT, '')
}

/** A link target a mail may carry: http(s) only, anything else becomes `#`. */
export function safeHref(href: string): string {
  return /^https?:\/\//i.test(inline(href).trim()) ? inline(href).trim() : '#'
}

/** Free text from a client (device, place, sign-in method) cut to a length that can't carry a message. */
export function short(s: string, max = 60): string {
  const one = inline(s).trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

const ERROR_MAX = 240

/** What a run threw: links taken out (an outside caller may have written it) and cut short. */
export function errorText(s: string): string {
  return short(s.slice(0, 4_000).replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/\S+/gi, '[link]'), ERROR_MAX)
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Typed text made safe to place in markup: unsafe characters dropped, then escaped. */
export function esc(s: string): string {
  return escapeHtml(inline(s))
}

export interface DetailRow {
  label: string
  value: string
  /** Quieter text after the value: "in Project 101", "read only". */
  sub?: string
  mono?: boolean
}

const cell = { padding: '5px 0', lineHeight: '1.5', verticalAlign: 'top' }

/** The label/value lines, unruled; empty when there is nothing to show. `place` says which side of the action they sit on. */
export function detailRows(rows: DetailRow[], place: 'below' | 'above' = 'below'): string {
  if (rows.length === 0) return ''
  const body = rows
    .map((row) => {
      const value = row.mono
        ? `<span style="${styleAttr({ fontFamily: MONO, fontSize: `${SIZE.label}px` })}">${esc(row.value)}</span>`
        : esc(row.value)
      const sub = row.sub
        ? ` <span class="ae-faint" style="color:${LIGHT.faint}">${esc(row.sub)}</span>`
        : ''
      return (
        `<tr>` +
        `<td class="ae-faint" style="${styleAttr({ ...cell, width: '118px', paddingRight: '20px', fontSize: `${SIZE.label}px`, color: LIGHT.faint })}">${esc(row.label)}</td>` +
        `<td class="ae-text" style="${styleAttr({ ...cell, fontSize: `${SIZE.value}px`, color: LIGHT.text, wordBreak: 'break-word' })}">${value}${sub}</td>` +
        `</tr>`
      )
    })
    .join('')
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ` +
    `style="${styleAttr({ borderCollapse: 'collapse', margin: place === 'above' ? '0 0 30px' : '26px 0 0', fontFamily: FONT })}">` +
    `<tbody>${body}</tbody></table>`
  )
}

/** A dot and a short state above the headline: "Failing", "Expires 3 Nov". */
export function status(tone: 'danger' | 'ok' | 'faint', text: string): string {
  const dot = styleAttr({
    display: 'inline-block',
    width: '7px',
    height: '7px',
    borderRadius: '999px',
    backgroundColor: 'currentColor',
    marginRight: '7px',
    verticalAlign: '1px',
  })
  return (
    `<p class="ae-${tone}" style="${styleAttr({ margin: '0 0 14px', fontSize: `${SIZE.small}px`, lineHeight: '1.5', fontWeight: 600, letterSpacing: '0.01em', color: LIGHT[tone] })}">` +
    `<span style="${dot}"></span>${esc(text)}</p>`
  )
}

/** Most runs a strip draws. */
export const RUN_STRIP_MAX = 8

/** One bar per recent run, oldest first: `true` passed, `false` failed. Empty when there are no runs. */
export function runStrip(results: boolean[]): string {
  const runs = results.slice(-RUN_STRIP_MAX)
  if (runs.length === 0) return ''
  const words = runs.map((ok) => (ok ? 'passed' : 'failed')).join(', ')
  // Cells, not divs: Outlook sizes a cell from its attributes and ignores a div's height.
  const bars = runs
    .map((ok, i) => {
      const color = ok ? LIGHT.ok : LIGHT.danger
      const bar = styleAttr({
        height: '7px',
        borderRadius: '999px',
        fontSize: '0',
        lineHeight: '7px',
        backgroundColor: color,
        opacity: ok ? '0.45' : '1',
      })
      const gap =
        i === runs.length - 1
          ? ''
          : `<td width="4" style="width:4px;font-size:0;line-height:0">&nbsp;</td>`
      return `<td height="7" bgcolor="${color}" class="ae-${ok ? 'ok' : 'danger'}-bg" style="${bar};mso-line-height-rule:exactly">&nbsp;</td>${gap}`
    })
    .join('')
  const caption = styleAttr({ fontSize: `${SIZE.foot}px`, lineHeight: '1.5', color: LIGHT.faint })
  const span = runs.length === 1 ? 'run' : `${runs.length} runs`
  return (
    `<table role="img" aria-label="The last ${span}, oldest first: ${words}" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 10px"><tbody><tr>${bars}</tr></tbody></table>` +
    // The caption labels the bars, which the text version doesn't have.
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${styleAttr({ margin: '0 0 30px', fontFamily: FONT })}"><tbody><tr>` +
    `<td class="ae-faint" style="${caption}"><div aria-hidden="true">Last ${span}</div></td>` +
    `<td class="ae-faint" align="right" style="${caption}"><div aria-hidden="true">Now</div></td>` +
    `</tr></tbody></table>`
  )
}

/** "AM" for "Ama Mensah": the first letters of the first and last word, at most two. */
export function initials(name: string): string {
  const words = inline(name)
    .trim()
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
  const first = (word: string | undefined) =>
    Array.from(word ?? '').find((c) => /[\p{L}\p{N}]/u.test(c)) ?? ''
  const pair = words.length > 1 ? first(words[0]) + first(words[words.length - 1]) : first(words[0])
  return pair.toUpperCase()
}

/** A disc with a person's initials and a line beside it: "Ama Mensah invited you to join". `lineHtml` is built from escaped parts. */
export function personLine(name: string, lineHtml: string): string {
  const disc = styleAttr({
    width: '34px',
    height: '34px',
    borderRadius: '999px',
    backgroundColor: LIGHT.rail,
    color: LIGHT.muted,
    fontSize: '12px',
    fontWeight: 600,
    lineHeight: '34px',
    textAlign: 'center',
  })
  const letters = initials(name)
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" style="${styleAttr({ margin: '0 0 20px', fontFamily: FONT })}"><tbody><tr>` +
    (letters
      ? `<td style="width:34px;padding-right:11px;vertical-align:middle"><div aria-hidden="true" class="ae-rail ae-muted" style="${disc}">${esc(letters)}</div></td>`
      : '') +
    `<td class="ae-muted" style="${styleAttr({ verticalAlign: 'middle', fontSize: `${SIZE.value}px`, lineHeight: '1.45', color: LIGHT.muted, wordBreak: 'break-word' })}">${lineHtml}</td>` +
    `</tr></tbody></table>`
  )
}

/** A named value inside a sentence, in the strong text color. */
export function strong(s: string): string {
  return `<span class="ae-text" style="font-weight:600;color:${LIGHT.text}">${esc(s)}</span>`
}

/** The asker's own words, as a paragraph of their own. */
export function paragraph(s: string): string {
  return `<p class="ae-muted" style="${styleAttr({ margin: '0 0 24px', fontSize: '15px', lineHeight: '1.65', color: LIGHT.muted })}">${esc(s)}</p>`
}

export function link(href: string, text: string): string {
  return `<a class="ae-link" href="${esc(safeHref(href))}" style="color:${LIGHT.link};font-weight:500;text-decoration:underline">${esc(text)}</a>`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "3 Nov", or "3 Nov 2027" when it is not this year. UTC, so a server in any zone writes the same day. */
export function formatDay(iso: string, now: Date = new Date()): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
  return d.getUTCFullYear() === now.getUTCFullYear() ? day : `${day} ${d.getUTCFullYear()}`
}

/** "31 Oct 2026, 18:47 CET" in `timeZone` (UTC when omitted or unknown). */
export function formatWhen(iso: string, timeZone = 'UTC'): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const parts = (zone: string) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      day: 'numeric',
      month: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
    }).formatToParts(d)
  let p: Intl.DateTimeFormatPart[]
  try {
    p = parts(timeZone)
  } catch {
    p = parts('UTC')
  }
  const get = (type: string) => p.find((x) => x.type === type)?.value ?? ''
  return `${get('day')} ${MONTHS[Number(get('month')) - 1]} ${get('year')}, ${get('hour')}:${get('minute')} ${get('timeZoneName')}`
}

/** "00:00 UTC" for the hour a key stops working. */
export function formatClock(iso: string): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
}

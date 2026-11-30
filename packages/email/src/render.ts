import { UNSAFE_TEXT, escapeHtml, inline, safeHref } from './fragments.js'

/** Where links point when the caller names no web origin. */
const DEFAULT_APP_URL = 'https://awaitstep.dev'

/** Longest a typed value may run in a subject line. */
const SUBJECT_TEXT_MAX = 200

/**
 * Text someone typed, fit for a subject line: no controls or direction
 * overrides (a CR/LF or RLO from a name never reaches a header), capped.
 */
export function subjectText(text: string): string {
  return text.replace(UNSAFE_TEXT, '').slice(0, SUBJECT_TEXT_MAX)
}

/**
 * The template with each `__TOKEN__` replaced by its value, cleaned of
 * controls and direction overrides and HTML-escaped, in
 * one pass: a value is never read again, so a name holding `__APP_URL__`
 * stays as typed, and a replacement given as a function is taken literally
 * (a string one would read `$&`, `` $` `` and `$'` in a name as patterns).
 * A token ending `_HTML__` takes markup the renderer built from escaped
 * parts (`detailRows`, `esc`) and is placed as it is.
 */
export function fill(template: string, values: Record<string, string>): string {
  const all: Record<string, string> = { __YEAR__: String(new Date().getFullYear()), ...values }
  // Without a web origin the logo and settings links fall back to the public site rather than a relative path.
  if ('__APP_URL__' in all)
    all['__APP_URL__'] = all['__APP_URL__']!.replace(/\/+$/, '') || DEFAULT_APP_URL
  return template.replace(/__[A-Z_]+__/g, (token) => {
    if (!Object.prototype.hasOwnProperty.call(all, token)) return token
    const value = all[token]!
    if (token.endsWith('_HTML__')) return value
    return escapeHtml(token.endsWith('_URL__') ? safeHref(value) : inline(value))
  })
}

function htmlToPlainText(html: string): string {
  return (
    html
      .replace(/<(style|title)[\s\S]*?<\/\1>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<div[^>]*display:\s*none[^>]*>[\s\S]*?<\/div><\/div>/gi, '')
      // Decoration a reader of plain text has no use for: initials in a disc, the bars of a chart.
      .replace(/<div[^>]*aria-hidden="true"[^>]*>(?:[^<]|<div[^>]*>[^<]*<\/div>)*<\/div>/gi, '')
      .replace(/<table[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/table>/gi, '')
      .replace(
        /<a\s[^>]*href="([^"#][^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
        (_m, href: string, label: string) =>
          label.replace(/<[^>]+>/g, '') === href ? label : `${label} (${href}) `,
      )
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/t[dh]>/gi, ' ')
      .replace(/<\/(a|span)>(?=<)/gi, '</$1> ')
      .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#(?:39|x27);/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )
}

/** What every render returns: the two bodies and the subject the board shows. */
export interface RenderedEmail {
  html: string
  text: string
  subject: string
}

export function rendered(rawHtml: string, subject: string): RenderedEmail {
  // A paragraph left empty by an optional line (a note with nothing to say) takes no space.
  const html = rawHtml.replace(/<p\b[^>]*><\/p>/g, '')
  return { html, text: htmlToPlainText(html), subject: subjectText(subject) }
}

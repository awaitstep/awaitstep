import type { ReleaseHighlight, ReleaseSection } from '@awaitstep/ir'

/** Text is plain: neither the sheet nor the site renders Markdown, beyond the forms below. */
const MARKDOWN = /\*\*|`|\]\(|^#{1,6}\s/
const ITEM = /^-\s+(.*)$/
/** A launch point's bold opening: `**Passkeys.** Sign in with…`. */
const LEAD = /^\*\*([^*\s][^*]*)\*\*\s+(\S.*)$/
const SECTION = /^###\s+(.*)$/
/** Any Markdown heading line; only `### Improvements` / `### Fixes` are allowed, and only after the paragraph. */
const HEADING = /^#{1,6}(\s|$)/
/** A list marker that is not `- text`: `-b`, a bare `-`, `* a`, `1. a`. */
const BAD_ITEM = /^(-(\S|$)|[*+]\s|\d+\.\s)/
const SECTION_HEADINGS: readonly ReleaseSection['heading'][] = ['Improvements', 'Fixes']

/** Enough to say what a launch brings; more belongs in the docs. */
export const MAX_HIGHLIGHTS = 6
/** A fixes list longer than this is a sign the note holds noise. */
export const MAX_SECTION_ITEMS = 10

/** A body as written, before its kind's rules are applied. */
export interface ParsedBody {
  summary: string
  /** `- ` lines before any `###` heading. */
  items: ReleaseHighlight[]
  sections: ReleaseSection[]
}

type Fail = (reason: string) => never

function plain(text: string, fail: Fail): string {
  if (MARKDOWN.test(text))
    fail('body is plain text: no Markdown, apart from a launch point’s **bold lead**')
  return text
}

function readItem(line: string, fail: Fail): ReleaseHighlight {
  const lead = LEAD.exec(line)
  if (!lead && line.startsWith('**'))
    fail('a bold lead is written "**Lead.** text": the full stop inside the **, then the text')
  if (!lead) return { text: plain(line, fail) }
  return { lead: plain(lead[1]!.trim(), fail), text: plain(lead[2]!.trim(), fail) }
}

/**
 * The body: one plain paragraph; then, after a blank line, `- ` points, or
 * `### Improvements` / `### Fixes` headings each over its `- ` points. A point
 * may wrap onto the lines below it.
 */
export function readBody(body: string, fail: Fail): ParsedBody {
  if (!body) return fail('body is required')
  const [paragraph = '', ...rest] = body.split(/\r?\n\s*\r?\n/)
  const first = paragraph.split(/\r?\n/).map((line) => line.trim())
  if (first.some((line) => ITEM.test(line) || SECTION.test(line)))
    return fail('start the body with a paragraph; lists follow after a blank line')
  if (first.some((line) => HEADING.test(line))) return fail('the paragraph has no headings')
  const summary = plain(first.join(' '), fail)

  const raw: string[] = []
  const sections: { heading: ReleaseSection['heading']; raw: string[] }[] = []
  let list = raw
  for (const block of rest) {
    // A line wraps the point before it only within one block: after a blank
    // line, text that is not a new point or heading is a stray paragraph.
    let wraps = false
    for (const line of block.split(/\r?\n/).map((l) => l.trim())) {
      if (!line) continue
      const heading = SECTION.exec(line)?.[1]?.trim()
      if (heading !== undefined) {
        if (!(SECTION_HEADINGS as readonly string[]).includes(heading))
          return fail(`heading "${heading}" is not one of ${SECTION_HEADINGS.join(', ')}`)
        if (sections.some((s) => s.heading === heading)) return fail(`"${heading}" appears twice`)
        const section = { heading: heading as ReleaseSection['heading'], raw: [] as string[] }
        sections.push(section)
        list = section.raw
        wraps = false
        continue
      }
      if (HEADING.test(line))
        return fail(`"${line}" is not a heading here; use "### Improvements" or "### Fixes"`)
      const item = ITEM.exec(line)?.[1]?.trim()
      if (item) {
        list.push(item)
        wraps = true
      } else if (BAD_ITEM.test(line)) return fail(`"${line}" is not a "- " point`)
      else if (wraps) list[list.length - 1] += ` ${line}`
      else return fail(`"${line}" is not a "- " point`)
    }
  }
  for (const section of sections)
    if (section.raw.length === 0) return fail(`"${section.heading}" has no points`)
  return {
    summary,
    items: raw.map((line) => readItem(line, fail)),
    sections: sections.map((s) => ({
      heading: s.heading,
      items: s.raw.map((line) => plain(line, fail)),
    })),
  }
}

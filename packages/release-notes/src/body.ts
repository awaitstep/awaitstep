import type { ReleaseHighlight } from '@awaitstep/ir'

/** Text is plain: neither the sheet nor the site renders Markdown, beyond the forms below. */
const MARKDOWN = /\*\*|`|\]\(|^#{1,6}\s/
const ITEM = /^-\s+(.*)$/
/** A launch point's bold opening: `**Passkeys.** Sign in with…`. */
const LEAD = /^\*\*([^*\s][^*]*)\*\*\s+(\S.*)$/
/** Any Markdown heading line: a note has none. */
const HEADING = /^#{1,6}(\s|$)/
/** The old fixes note's lists, refused with a pointer to what replaced them. */
const FIXES_HEADING = /^#{1,6}\s+(Improvements|Fixes)\s*$/
/** A list marker that is not `- text`: `-b`, a bare `-`, `* a`, `1. a`. */
const BAD_ITEM = /^(-(\S|$)|[*+]\s|\d+\.\s)/

/** Enough to say what a launch brings; more belongs in the docs. */
export const MAX_HIGHLIGHTS = 4

/** A body as written, before its kind's rules are applied. */
export interface ParsedBody {
  summary: string
  /** The `- ` lines after the paragraph. */
  items: ReleaseHighlight[]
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
 * The body: one plain paragraph; then, after a blank line, `- ` points. A
 * point may wrap onto the lines below it.
 */
export function readBody(body: string, fail: Fail): ParsedBody {
  if (!body) return fail('body is required')
  const [paragraph = '', ...rest] = body.split(/\r?\n\s*\r?\n/)
  const first = paragraph.split(/\r?\n/).map((line) => line.trim())
  if (first.some((line) => ITEM.test(line)))
    return fail('start the body with a paragraph; points follow after a blank line')
  if (first.some((line) => HEADING.test(line))) return fail('the paragraph has no headings')
  const summary = plain(first.join(' '), fail)

  const raw: string[] = []
  for (const block of rest) {
    // A line wraps the point before it only within one block: after a blank
    // line, text that is not a new point is a stray paragraph.
    let wraps = false
    for (const line of block.split(/\r?\n/).map((l) => l.trim())) {
      if (!line) continue
      if (FIXES_HEADING.test(line))
        return fail(
          `"${line}": the fixes note and its lists are gone; a critical fix is a note of its own`,
        )
      if (HEADING.test(line)) return fail(`"${line}" is not allowed: a note has no headings`)
      const item = ITEM.exec(line)?.[1]?.trim()
      if (item) {
        raw.push(item)
        wraps = true
      } else if (BAD_ITEM.test(line)) return fail(`"${line}" is not a "- " point`)
      else if (wraps) raw[raw.length - 1] += ` ${line}`
      else return fail(`"${line}" is not a "- " point`)
    }
  }
  return { summary, items: raw.map((line) => readItem(line, fail)) }
}

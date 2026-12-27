/**
 * Lays a guide's rendered Markdown out as the page's rows. Every `##` heading starts a part: its
 * heading sits on the left ("Step 3" above it when the heading is numbered "3. …"), its content on
 * the right. Inside a part, code blocks get a name bar, quotes become notes, tables get labels for
 * the phone layout, and a landscape screenshot 1200px or wider runs across both columns.
 *
 * The Markdown is plain: steps are `## 1. Title`, a note is a quote that starts with a bold lead
 * (a warning starts with "Careful"), and an HTML comment `<!-- code: Old Worker -->` just before a
 * code block names it in place of its language's name.
 */
import type { Size } from './webp-size'

export interface GuideStep {
  id: string
  title: string
}

export interface GuideLayout {
  html: string
  /** The numbered parts, in order, for the Steps list and the step count. */
  steps: GuideStep[]
}

/** The name bar's label per code block language. */
const CODE_LABELS: Record<string, string> = {
  text: 'Paste into Claude Code',
  bash: 'Terminal',
  sh: 'Terminal',
  ts: 'workflow.ts',
  json: 'Payload',
}

/** A landscape picture at least this many pixels wide runs across both columns. */
const WIDE_PICTURE = 1200

const VOID_TAGS = new Set(['img', 'br', 'hr', 'input', 'source'])

/** Splits HTML into its top-level elements, comments and text runs. */
export function topLevelBlocks(html: string): string[] {
  const blocks: string[] = []
  let at = 0
  while (at < html.length) {
    if (/\s/.test(html[at]!)) {
      at++
      continue
    }
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at)
      const stop = end === -1 ? html.length : end + 3
      blocks.push(html.slice(at, stop))
      at = stop
      continue
    }
    const open = /^<([a-zA-Z][\w-]*)/.exec(html.slice(at))
    if (!open) {
      const next = html.indexOf('<', at + 1)
      const stop = next === -1 ? html.length : next
      blocks.push(html.slice(at, stop))
      at = stop
      continue
    }
    const name = open[1]!.toLowerCase()
    const tagEnd = html.indexOf('>', at)
    if (VOID_TAGS.has(name) || html[tagEnd - 1] === '/') {
      blocks.push(html.slice(at, tagEnd + 1))
      at = tagEnd + 1
      continue
    }
    const tags = new RegExp(`<(/?)${name}(?=[\\s>/])`, 'gi')
    tags.lastIndex = tagEnd + 1
    let depth = 1
    let stop = html.length
    for (let m = tags.exec(html); m; m = tags.exec(html)) {
      depth += m[1] ? -1 : 1
      if (depth === 0) {
        stop = html.indexOf('>', m.index) + 1
        break
      }
    }
    blocks.push(html.slice(at, stop))
    at = stop
  }
  return blocks
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const tagName = (block: string) => /^<([a-zA-Z][\w-]*)/.exec(block)?.[1]?.toLowerCase()

const stripTags = (html: string) => html.replace(/<[^>]+>/g, '')

function codeBlock(pre: string, name: string | undefined): string {
  const language = /data-language="([^"]*)"/.exec(pre)?.[1] ?? ''
  const label = name ?? CODE_LABELS[language] ?? language
  const prompt = language === 'text' && !name ? ' gd__code--prompt' : ''
  const kind = language ? ` gd__code--${language.replace(/[^\w-]/g, '')}` : ''
  return (
    `<div class="gd__code${kind}${prompt}"><div class="gd__bar"><span>${escapeHtml(label)}</span></div>` +
    `${pre}</div>`
  )
}

function note(quote: string): string {
  const careful = /^<blockquote>\s*<p>\s*<strong>\s*Careful/i.test(quote)
  return quote
    .replace(/^<blockquote>/, `<aside class="gd__note${careful ? ' gd__note--careful' : ''}">`)
    .replace(/<\/blockquote>$/, '</aside>')
}

function table(html: string): string {
  const headers = [...html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) =>
    escapeHtml(stripTags(m[1]!).trim()),
  )
  const labelled = html.replace(/<tr>([\s\S]*?)<\/tr>/g, (row, cells: string) => {
    let column = 0
    // A function, so a `$&` or `$$` in a cell is kept as text, not read as a replacement pattern.
    const withLabels = cells.replace(
      /<td(?=[\s>])/g,
      () => `<td data-label="${headers[column++] ?? ''}"`,
    )
    return row.replace(cells, () => withLabels)
  })
  return `<div class="gd__table">${labelled}</div>`
}

/** A paragraph holding only a picture (linked or not), as `{ src, alt }`, else null. */
function pictureOf(block: string): { src: string; alt: string } | null {
  const only = /^<p>\s*(?:<a [^>]*>)?\s*(<img [^>]*>)\s*(?:<\/a>)?\s*<\/p>$/.exec(block)
  if (!only) return null
  const img = only[1]!
  const src = /src="([^"]*)"/.exec(img)?.[1]
  if (!src) return null
  return { src, alt: /alt="([^"]*)"/.exec(img)?.[1] ?? '' }
}

function figure(src: string, alt: string, size: Size | null): { html: string; wide: boolean } {
  const wide = !!size && size.width >= WIDE_PICTURE && size.width > size.height
  // A small picture shows at half its pixel size: the screenshots are taken at twice the scale.
  const shown = size && !wide ? { width: size.width / 2, height: size.height / 2 } : size
  // The size caps the picture's link as a style too, so only the picture is a link: with only the attributes, a lazy picture takes no
  // space until it loads, and the page jumps under a reader who followed a link to a step. A tall
  // one is capped at 57rem high through its width, so it keeps its shape.
  const ratio = shown ? (shown.width / shown.height).toFixed(4) : ''
  const cap =
    shown && !wide ? ` style="max-width: min(${Math.round(shown.width)}px, ${ratio} * 57rem)"` : ''
  const dims = shown
    ? ` width="${Math.round(shown.width)}" height="${Math.round(shown.height)}"`
    : ''
  return {
    wide,
    html:
      `<figure class="gd__shot${wide ? ' gd__shot--wide' : ''}"><a href="${src}"${cap}>` +
      `<img src="${src}" alt="${alt}"${dims} loading="lazy" decoding="async"></a></figure>`,
  }
}

interface Part {
  /** The heading's id, on the section: the heading is sticky, so a jump to it would land low. */
  id: string
  side: string
  /** Content in order: runs of main column HTML, with wide pictures between them. */
  pieces: { wide: boolean; html: string }[]
}

function partHtml(part: Part): string {
  const rows = part.pieces
    .map((piece) => (piece.wide ? piece.html : `<div class="gd__main">${piece.html}</div>`))
    .join('')
  return (
    `<section class="section gd__part"${part.id ? ` id="${part.id}"` : ''}><div class="container"><div class="gd__row">` +
    `<div class="gd__side">${part.side}</div>${rows}</div></div></section>`
  )
}

/** Lays out a guide's rendered HTML; `sizeOf` gives a picture's pixel size by its src. */
export function layoutGuide(html: string, sizeOf: (src: string) => Size | null): GuideLayout {
  const steps: GuideStep[] = []
  const parts: Part[] = []
  let current: Part = { id: '', side: '', pieces: [] }
  let codeName: string | undefined

  const addMain = (content: string) => {
    const last = current.pieces.at(-1)
    if (last && !last.wide) last.html += content
    else current.pieces.push({ wide: false, html: content })
  }

  for (const block of topLevelBlocks(html)) {
    const name = tagName(block)
    const comment = /^<!--\s*code:\s*([\s\S]*?)\s*-->$/.exec(block)
    if (comment) {
      codeName = comment[1]
      continue
    }
    // Other comments (notes to the writers) stay out of the page.
    if (block.startsWith('<!--')) continue
    if (name === 'h2') {
      if (current.side || current.pieces.length) parts.push(current)
      const id = /id="([^"]*)"/.exec(block)?.[1] ?? ''
      const text = block.replace(/^<h2[^>]*>/, '').replace(/<\/h2>$/, '')
      const numbered = /^(\d+)\.\s+([\s\S]*)$/.exec(text)
      const heading = numbered ? numbered[2]! : text
      if (numbered) steps.push({ id, title: stripTags(heading) })
      const side =
        (numbered ? `<span class="gd__num">Step ${numbered[1]}</span>` : '') + `<h2>${heading}</h2>`
      current = { id, side, pieces: [] }
      continue
    }
    if (name === 'pre') addMain(codeBlock(block, codeName))
    else if (name === 'blockquote') addMain(note(block))
    else if (name === 'table') addMain(table(block))
    else {
      const picture = name === 'p' ? pictureOf(block) : null
      if (picture) {
        const shot = figure(picture.src, picture.alt, sizeOf(picture.src))
        if (shot.wide) current.pieces.push(shot)
        else addMain(shot.html)
      } else if (name === 'ul' || name === 'ol') {
        // The lists draw their own markers, so Safari needs the role to still read them as lists.
        addMain(block.replace(/^<(ul|ol)/, '<$1 role="list"'))
      } else addMain(block)
    }
    codeName = undefined
  }
  if (current.side || current.pieces.length) parts.push(current)

  return { html: parts.map(partHtml).join(''), steps }
}

/** A piece of a line: plain, bold or code. */
export interface AnswerSpan {
  text: string
  mark?: 'bold' | 'code'
}

export type AnswerBlock =
  | { type: 'text'; spans: AnswerSpan[] }
  | { type: 'list'; ordered: boolean; items: AnswerSpan[][] }
  | { type: 'code'; text: string }

const FENCE = /^\s*```/
const BULLET = /^\s*[-*•]\s+(.*)$/
const NUMBER = /^\s*\d+[.)]\s+(.*)$/
const HEADING = /^#{1,6}\s+(.*)$/

function spansOf(text: string): AnswerSpan[] {
  const spans: AnswerSpan[] = []
  let at = 0
  for (const match of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g)) {
    if (match.index > at) spans.push({ text: text.slice(at, match.index) })
    spans.push(
      match[1] !== undefined ? { text: match[1], mark: 'code' } : { text: match[2]!, mark: 'bold' },
    )
    at = match.index + match[0].length
  }
  if (at < text.length) spans.push({ text: text.slice(at) })
  return spans
}

/**
 * A model's answer as the few shapes the chat draws: paragraphs, lists, code,
 * bold. Links and pictures stay as the characters they are written with: what
 * the model read may have put them there.
 */
export function answerBlocks(answer: string): AnswerBlock[] {
  const blocks: AnswerBlock[] = []
  const lines = answer.split('\n')
  let paragraph: string[] = []

  function endParagraph() {
    if (paragraph.length > 0) blocks.push({ type: 'text', spans: spansOf(paragraph.join('\n')) })
    paragraph = []
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    if (FENCE.test(line)) {
      endParagraph()
      const code: string[] = []
      for (i += 1; i < lines.length && !FENCE.test(lines[i]!); i += 1) code.push(lines[i]!)
      blocks.push({ type: 'code', text: code.join('\n') })
      continue
    }
    const bullet = BULLET.exec(line)
    const item = bullet ?? NUMBER.exec(line)
    if (item) {
      endParagraph()
      const last = blocks.at(-1)
      const ordered = bullet === null
      const spans = spansOf(item[1]!)
      if (last?.type === 'list' && last.ordered === ordered) last.items.push(spans)
      else blocks.push({ type: 'list', ordered, items: [spans] })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      endParagraph()
      blocks.push({ type: 'text', spans: [{ text: heading[1]!, mark: 'bold' }] })
    } else if (line.trim() === '') endParagraph()
    else paragraph.push(line)
  }
  endParagraph()
  return blocks
}

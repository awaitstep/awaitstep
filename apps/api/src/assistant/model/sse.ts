import { ModelError } from './types.js'

/** What one answer may take of this server: the address may be anyone's. */
export interface StreamLimits {
  /** How long it may stay silent, in ms. */
  silent: number
  /** How long it may take in all, in ms. */
  total: number
  /** The most characters of one line. */
  line: number
  /** The most characters in all. */
  answer: number
}

const LIMITS: StreamLimits = {
  silent: 120_000,
  total: 20 * 60_000,
  line: 4_000_000,
  answer: 16_000_000,
}

/** The `data:` of each server-sent event, as text, until the stream ends. */
export async function* eventData(
  body: ReadableStream<Uint8Array>,
  limits: Partial<StreamLimits> = {},
): AsyncGenerator<string> {
  const max = { ...LIMITS, ...limits }
  const until = Date.now() + max.total
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const split = lineSplitter(max.line)
  let data: string[] = []
  let read = 0
  try {
    for (;;) {
      const { done, value } = await within(
        reader.read().catch((error: unknown) => {
          throw new ModelError('cut', error instanceof Error ? error.message : String(error))
        }),
        Math.min(max.silent, Math.max(0, until - Date.now())),
      )
      const text = done ? decoder.decode() : decoder.decode(value, { stream: true })
      read += text.length
      if (read > max.answer) throw new ModelError('cut', `longer than ${max.answer} characters`)
      for (const line of done ? [...split(text), ...split('\n')] : split(text)) {
        if (line === '') {
          if (data.length > 0) yield data.join('\n')
          data = []
        } else if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''))
        }
      }
      if (done) {
        if (data.length > 0) yield data.join('\n')
        return
      }
    }
  } finally {
    // Whoever stopped reading: the provider need not write the rest.
    await reader.cancel().catch(() => {})
  }
}

/**
 * The whole lines each piece of text brings to their end. Only the new piece
 * is searched: a long line in many pieces would be searched again with each.
 */
function lineSplitter(max: number): (text: string) => string[] {
  let begun: string[] = []
  let length = 0
  /** The last piece ended in a carriage return: a line feed next belongs to it. */
  let returned = false
  return (text) => {
    if (text === '') return []
    const fresh = returned && text.startsWith('\n') ? text.slice(1) : text
    returned = text.endsWith('\r')
    const pieces = fresh.split(/\r\n|\n|\r/)
    const lines: string[] = []
    pieces.forEach((piece, i) => {
      begun.push(piece)
      length += piece.length
      if (length > max) throw new ModelError('cut', `a line longer than ${max} characters`)
      if (i === pieces.length - 1) return
      lines.push(begun.join(''))
      begun = []
      length = 0
    })
    return lines
  }
}

async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const silence = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ModelError('cut', `nothing within ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([work, silence])
  } finally {
    clearTimeout(timer)
  }
}

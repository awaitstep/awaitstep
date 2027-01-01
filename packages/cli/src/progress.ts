/**
 * The one line that shows a command is still working: a spinner and what it is
 * doing now. It is drawn only on a terminal, on the error stream, so that what
 * a command prints stays the same when it is piped or kept in a file.
 */

export const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const

/** Names come from the instance: control characters in them never reach the terminal. */
// eslint-disable-next-line no-control-regex -- removing control characters is the point
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
export const plain = (line: string) => line.replace(CONTROL, '')

/** What a command is doing now; the entry point puts it into words. */
export type Step =
  | { doing: 'reading' }
  | { doing: 'listing'; path: string }
  | { doing: 'pulling' | 'pushing' | 'checking'; dir: string; at: number; of?: number }

/** What is shown beside the spinner: words, and the folder they are about. */
export interface ProgressText {
  before: string
  /** Cut from its start when the window is narrow: the end names the workflow. */
  path?: string
  after?: string
}

/** One drawn line, cut so that it never wraps: a wrapped line can't be drawn over. */
export function progressLine(
  frame: string,
  text: ProgressText,
  columns: number,
  colour: boolean,
): string {
  const clean = (part = '') => [...plain(part).replace(/\n/g, ' ')]
  const room = Math.max(columns - 3, 1)
  const [before, path, after] = [clean(text.before), clean(text.path), clean(text.after)]
  const over = before.length + path.length + after.length - room
  const kept = over > 0 && path.length > over + 1 ? ['…', ...path.slice(over + 1)] : path
  const all = [...before, ...kept, ...after]
  const cut = all.length > room ? [...all.slice(0, Math.max(room - 1, 0)), '…'] : all
  return `${colour ? `\u001b[36m${frame}\u001b[0m` : frame} ${cut.join('')}`
}

export interface Progress {
  /** Shows this as what is being done now. */
  show(text: ProgressText): void
  /** Removes the line, before anything else is printed. */
  done(): void
}

export const NO_PROGRESS: Progress = { show() {}, done() {} }

interface Terminal {
  write(text: string): unknown
  columns?: number
}

const CLEAR = '\r\u001b[2K'

export function startProgress(terminal: Terminal, colour: boolean): Progress {
  let text: ProgressText = { before: '' }
  let frame = 0
  let timer: ReturnType<typeof setInterval> | undefined
  const draw = () => {
    const line = progressLine(FRAMES[frame % FRAMES.length]!, text, terminal.columns ?? 80, colour)
    terminal.write(`${CLEAR}${line}`)
  }
  return {
    show(next) {
      text = next
      draw()
      timer ??= setInterval(() => {
        frame += 1
        draw()
      }, 80)
      // The spinner never keeps the command alive on its own.
      timer.unref?.()
    },
    done() {
      if (!timer) return
      clearInterval(timer)
      timer = undefined
      terminal.write(CLEAR)
    },
  }
}

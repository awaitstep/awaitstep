import {
  ASSISTANT_CODE_MAX,
  ASSISTANT_PIECES_MAX,
  type AssistantCodeLines,
  type AssistantCodePiece,
} from '@awaitstep/ir'

/** What a piece of code is called: "Load order, lines 4 to 7", or only the file. */
export function pieceLabel({ name, lines }: AssistantCodeLines): string {
  if (!lines) return name
  return lines.from === lines.to
    ? `${name}, line ${lines.from}`
    : `${name}, lines ${lines.from} to ${lines.to}`
}

export function isSamePiece(a: AssistantCodeLines, b: AssistantCodeLines): boolean {
  return a.path === b.path && a.lines?.from === b.lines?.from && a.lines?.to === b.lines?.to
}

/** With one more: the same lines again take the place of what they were, and the oldest goes when it is full. */
export function withPiece(
  pieces: readonly AssistantCodePiece[],
  piece: AssistantCodePiece,
): AssistantCodePiece[] {
  return [...pieces.filter((other) => !isSamePiece(other, piece)), piece].slice(
    -ASSISTANT_PIECES_MAX,
  )
}

/** As they are sent: past what a message can carry only the line numbers go, and Steppy reads the file. */
export function sendable(pieces: readonly AssistantCodePiece[]): AssistantCodePiece[] {
  let left = ASSISTANT_CODE_MAX
  return pieces.map(({ text, ...piece }) => {
    if (text === undefined || text.length > left) return piece
    left -= text.length
    return { ...piece, text }
  })
}

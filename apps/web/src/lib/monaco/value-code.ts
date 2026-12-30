/** Ends the model path of an editor whose text is one value (a request body), not statements. */
export const VALUE_CODE_SUFFIX = '.value.ts'

/** What stands before the text in {@link objectValueSource}: positions in it are this much further. */
export const VALUE_CODE_OFFSET = 1

// A comment ends at its first `*/` only, so many comments in a row are read once, not in every split.
const OPENS_WITH_BRACE = /^(?:\s|\/\/[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*\{/

/**
 * A value that starts with `{`, written so TypeScript reads an object: at the
 * start of a file the same text is a block, and every quoted key an error.
 * Null for any other text, which reads the same either way. A `{{…}}` stands
 * for a value, so it is put in brackets of the same width.
 */
export function objectValueSource(text: string): string | null {
  if (!OPENS_WITH_BRACE.test(text)) return null
  // The closing bracket is on its own line: the text may end in a comment.
  return `(${text.replace(/\{\{([^{}]*)\}\}/g, '(($1))')}\n)`
}

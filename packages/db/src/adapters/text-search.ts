import { sql, type SQL } from 'drizzle-orm'
import type { Dialect } from './json-array.js'

// D1 allows expressions 100 deep, and each folded letter nests one `replace`.
const FOLDED_LETTERS = 40

/**
 * Whether `text` contains `search`, whatever the case. SQLite's `lower` knows
 * only A–Z, so the search's own accented letters are folded one by one. Not
 * `like`: D1 refuses a pattern over 50 bytes.
 */
export function containsText(dialect: Dialect, text: SQL | unknown, search: string): SQL {
  // Letter by letter, as the text is folded: no letter is lowered by its place in the word.
  const needle = Array.from(search, (char) => char.toLowerCase()).join('')
  let folded = sql`lower(${text})`
  for (const { upper, lower } of accented(needle)) {
    folded = sql`replace(${folded}, ${sql.raw(`'${upper}'`)}, ${sql.raw(`'${lower}'`)})`
  }
  return dialect === 'pg'
    ? sql`strpos(${folded}, ${needle}) > 0`
    : sql`instr(${folded}, ${needle}) > 0`
}

/** Whether `text` begins with `prefix`, case and all. */
export function startsWith(text: SQL | unknown, prefix: string): SQL {
  return sql`substr(${text}, 1, ${sql.raw(String([...prefix].length))}) = ${prefix}`
}

/** The search's letters beyond ASCII that have another case. Letters only, so they are safe to spell out. */
function accented(needle: string): { upper: string; lower: string }[] {
  const letters = new Set(needle.match(/\p{Ll}/gu) ?? [])
  return [...letters]
    .filter((lower) => lower > '\x7f')
    .map((lower) => ({ lower, upper: lower.toUpperCase() }))
    .filter(({ lower, upper }) => upper !== lower && /^\p{Lu}$/u.test(upper))
    .slice(0, FOLDED_LETTERS)
}

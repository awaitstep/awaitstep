/**
 * An ISO 8601 / RFC 3339 date-time with a time zone: `YYYY-MM-DD`, `T` (or a
 * space), `HH:mm`, optional seconds and fraction, then `Z` or `±HH:mm` /
 * `±HHmm`. The canvas writes `Date.toISOString()`, which always matches.
 */
const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/

/** What a Sleep Until node's timestamp has to be, said once for every check that refuses it. */
export const SLEEP_UNTIL_TIMESTAMP_RULE =
  'needs a fixed date and time with a time zone, like 2026-01-01T09:00:00Z'

/**
 * Whether `value` is a date a Sleep Until node can run with: an ISO 8601
 * date-time with a time zone, on a real calendar day. Generated code passes
 * the text to `new Date(...)` as written, so anything else (an expression, a
 * date with no time zone, 31 February) would sleep until the wrong time or an
 * Invalid Date.
 */
export function isSleepUntilTimestamp(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const match = ISO_DATE_TIME.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  // setUTCFullYear, not Date.UTC: Date.UTC reads years 0–99 as 1900–1999.
  const calendar = new Date(0)
  calendar.setUTCFullYear(year, month - 1, day)
  return calendar.getUTCMonth() === month - 1 && calendar.getUTCDate() === day
}

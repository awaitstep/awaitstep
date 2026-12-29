const SHORT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

/** "18.4k", for where the exact number is a press away. */
export function shortTokens(count: number): string {
  return SHORT.format(count).replace('K', 'k')
}

/** "18,400"; nothing when it was not counted. */
export function exactTokens(count: number | null): string {
  return count === null ? '' : count.toLocaleString('en-US')
}

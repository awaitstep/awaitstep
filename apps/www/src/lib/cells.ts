/**
 * How a ruled panel lays out `count` cells: the number of columns (at most `max`), and how many
 * columns the last cell spans so the last row fills the panel with no empty slot.
 */
export function cellGrid(count: number, max = 3): { columns: number; lastSpan: number } {
  const columns = count <= 1 ? 1 : count === 2 || count === 4 || max === 2 ? 2 : 3
  const rest = count % columns
  return { columns, lastSpan: rest === 0 ? 1 : columns - rest + 1 }
}

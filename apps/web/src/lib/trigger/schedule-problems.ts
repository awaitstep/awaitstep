import type { ValidationError } from '@awaitstep/ir'

const ROW = /^trigger\.schedules\.(\d+)(\.params(?:\.|$))?/

/**
 * Splits a trigger's schedule problems by where they show: params problems on
 * their own row (without the "Schedule N:" the row already says), the rest
 * under the list, less the cron problems a row already shows (`rowShowsCron`).
 */
export function scheduleProblems(
  problems: readonly ValidationError[],
  rowCount: number,
  rowShowsCron: (index: number) => boolean,
): { paramProblems: string[][]; listed: ValidationError[] } {
  const paramProblems: string[][] = Array.from({ length: rowCount }, () => [])
  const listed: ValidationError[] = []
  for (const problem of problems) {
    const match = ROW.exec(problem.path)
    const index = match ? Number(match[1]) : -1
    const row = paramProblems[index]
    if (match?.[2] && row) {
      const text = problem.message.replace(/^Schedule \d+: (its )?/, '')
      const shown = text.charAt(0).toUpperCase() + text.slice(1)
      if (!row.includes(shown)) row.push(shown)
      continue
    }
    if (row && problem.path === `trigger.schedules.${index}` && rowShowsCron(index)) continue
    listed.push(problem)
  }
  return { paramProblems, listed }
}

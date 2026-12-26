import type { ChannelProblem } from '@awaitstep/ir'
import { errorFieldOf } from '../../../../data/dashboard/errors'
import { failureLine } from '../../../../lib/action-toast'

/** A refused save as the form's own problems: under its field, or `form` when it names none. */
export function refusalProblem(error: unknown, general: string): ChannelProblem[] {
  if (!error) return []
  const field = errorFieldOf(error)?.replace(/^fields\./, '') ?? 'form'
  return [{ field, message: failureLine(error, general) }]
}

export function problemAt(problems: readonly ChannelProblem[], field: string): string | undefined {
  return problems.find((problem) => problem.field === field)?.message
}

import type { DecideHow } from './proposals'

const AND = new Intl.ListFormat('en', { type: 'conjunction' })

/** Steppy's changes are what a test runs while they wait: not what is saved. */
export const TESTS_PROPOSAL = 'Tests Steppy’s changes, not the saved workflow.'

/** "This needs Email support too.", and one button for all of them. */
export function needsWords(
  how: DecideHow,
  picked: number,
  needs: readonly { name: string }[],
): { line: string; button: string } {
  const names = AND.format(needs.map(({ name }) => name))
  const count = picked + needs.length
  const all = count === 2 ? 'both' : `all ${count}`
  if (how === 'keep') {
    return {
      line: `${picked === 1 ? 'This needs' : 'These need'} ${names} too.`,
      button: `Keep ${all}`,
    }
  }
  return {
    line: `${names} ${needs.length === 1 ? 'needs' : 'need'} ${picked === 1 ? 'this' : 'these'} too.`,
    button: `Discard ${all}`,
  }
}

import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { RunStepsCard } from '../run-steps-card'

const empty = (runStatus: string, behind: boolean) =>
  render(
    <RunStepsCard
      entries={[]}
      spanMs={0}
      loaded
      behind={behind}
      runStatus={runStatus}
      selectedId={undefined}
      onSelect={() => {}}
      focus={undefined}
    />,
  )

describe('a run’s steps card with no steps', () => {
  it.each([
    ['running', false, 'No steps yet. They appear as Cloudflare reports them.'],
    ['complete', true, 'Reading the steps from Cloudflare…'],
    ['errored', false, 'No steps were recorded.'],
  ])('for a %s run (steps still to be read: %s) says %s', (status, behind, text) => {
    empty(status, behind)
    expect(screen.getByText(text)).toBeTruthy()
  })
})

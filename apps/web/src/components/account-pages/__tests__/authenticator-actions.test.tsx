import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createTestQueryClient } from '../../../__tests__/fake-api/render-with-dashboard-api'
import type { AuthenticatorFlow } from '../../second-step/use-authenticator-flow'
import { AuthenticatorActions } from '../authenticator-actions'

const CODES = ['aaaaa-bbbbb', 'ccccc-ddddd']

// The app just turned on: what is left is keeping the codes.
const flow: AuthenticatorFlow = {
  setup: { totpURI: 'otpauth://totp/AwaitStep:a?secret=ABCD', recoveryCodes: CODES },
  starting: false,
  on: true,
  code: '',
  changeCode: vi.fn(),
  canSubmit: false,
  submitting: false,
  codeError: undefined,
  submit: vi.fn(),
  saved: false,
  setSaved: vi.fn(),
  begin: (onStarted) => onStarted?.(),
}

vi.mock('../../second-step/use-authenticator-flow', () => ({
  useAuthenticatorFlow: () => flow,
}))

function ui(on: boolean) {
  return (
    <QueryClientProvider client={createTestQueryClient()}>
      <AuthenticatorActions on={on} />
    </QueryClientProvider>
  )
}

describe('turning the authenticator app on from Account', () => {
  it('keeps the recovery codes on screen when the account starts saying it is on', () => {
    const client = createTestQueryClient()
    const wrap = (on: boolean) => (
      <QueryClientProvider client={client}>
        <AuthenticatorActions on={on} />
      </QueryClientProvider>
    )
    const view = render(wrap(false))
    act(() => screen.getByRole('button', { name: 'Turn on' }).click())
    expect(screen.getByText('aaaaa-bbbbb')).toBeInTheDocument()

    // The account refetches as soon as the code is right.
    view.rerender(wrap(true))
    expect(screen.getByText('aaaaa-bbbbb')).toBeInTheDocument()
    expect(screen.getByText('ccccc-ddddd')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  })

  it('offers Turn on only while it is off', () => {
    const view = render(ui(true))
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeInTheDocument()
    view.unmount()
  })
})

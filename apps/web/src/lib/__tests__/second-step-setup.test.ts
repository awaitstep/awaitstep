import { describe, expect, it } from 'vitest'
import { SECOND_STEP_SETUP_REQUIRED } from '@awaitstep/ir'
import { secondStepSetupHref } from '../second-step-setup'

const refusal = { error: 'Add a second step', code: SECOND_STEP_SETUP_REQUIRED }

describe('secondStepSetupHref', () => {
  it('sends a refused person to the Security step, remembering their page', () => {
    expect(secondStepSetupHref(refusal, { pathname: '/acme/projects', search: '?tab=1' })).toBe(
      '/welcome?step=security&next=%2Facme%2Fprojects%3Ftab%3D1',
    )
  })

  it.each([
    ['another refusal', { error: 'No', code: 'CONFIRM_REQUIRED' }, '/acme'],
    ['no body', null, '/acme'],
    ['already on the welcome screens', refusal, '/welcome'],
  ])('goes nowhere for %s', (_name, body, pathname) => {
    expect(secondStepSetupHref(body, { pathname, search: '' })).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import type { ItemDeployInFlight } from '@awaitstep/ir'
import { deployViewDecision } from '../deploy-page-model'

function inFlight(over: Partial<ItemDeployInFlight> = {}): ItemDeployInFlight {
  return {
    deploymentId: 'd-run',
    status: 'deploying',
    version: 13,
    accountName: 'Production',
    startedByName: 'Ama Mensah',
    startedAt: '2026-11-01T00:00:00.000Z',
    ...over,
  }
}

describe('deployViewDecision', () => {
  it('shows the summary when nothing is running', () => {
    expect(
      deployViewDecision({ streamState: 'idle', streamDeploymentId: null, inFlight: null }),
    ).toEqual({ card: 'summary', running: null })
    expect(
      deployViewDecision({ streamState: 'idle', streamDeploymentId: null, inFlight: undefined }),
    ).toEqual({ card: 'summary', running: null })
  })

  it('keeps this tab’s own deploy on the progress card, whatever the read says', () => {
    // While the stream drives a deploy, its card stays, even if the read names it.
    expect(
      deployViewDecision({
        streamState: 'deploying',
        streamDeploymentId: 'd-own',
        inFlight: inFlight({ deploymentId: 'd-own' }),
      }),
    ).toEqual({ card: 'progress', running: null })
    expect(
      deployViewDecision({
        streamState: 'success',
        streamDeploymentId: 'd-own',
        inFlight: null,
      }),
    ).toEqual({ card: 'progress', running: null })
  })

  it('shows the running card for a deploy running elsewhere, blocking Deploy', () => {
    const running = inFlight({ deploymentId: 'd-other' })
    expect(
      deployViewDecision({ streamState: 'idle', streamDeploymentId: null, inFlight: running }),
    ).toEqual({ card: 'running', running })
  })

  it('does not treat a running deploy matching this tab’s id as another’s', () => {
    const running = inFlight({ deploymentId: 'd-own' })
    expect(
      deployViewDecision({ streamState: 'idle', streamDeploymentId: 'd-own', inFlight: running }),
    ).toEqual({ card: 'summary', running: null })
  })
})

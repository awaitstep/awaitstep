import { describe, expect, it, vi } from 'vitest'
import { NO_SIGN_IN_METHODS, readInstance, readSignInInstance } from '../instance-features'

const methods = { github: true, google: false, emailLink: true }

function answering(status: number, body: unknown) {
  return async () => new Response(JSON.stringify(body), { status })
}

const NOTHING = { features: [], disabled: [], ext: {} }

describe('readInstance', () => {
  it('returns the extension ids and switched-off features the instance lists', async () => {
    const body = { features: ['a', 'b-2'], disabled: ['playground', 'connections.ui'] }
    expect(await readInstance(answering(200, body))).toEqual({
      features: ['a', 'b-2'],
      disabled: ['playground', 'connections.ui'],
      ext: {},
    })
  })

  it('treats an error answer, a failed request or a malformed body as nothing', async () => {
    expect(await readInstance(answering(500, { features: ['a'] }))).toEqual(NOTHING)
    expect(await readInstance(answering(404, { error: 'Not found' }))).toEqual(NOTHING)
    expect(await readInstance(answering(200, { features: 'a', disabled: 'playground' }))).toEqual(
      NOTHING,
    )
    expect(await readInstance(answering(200, null))).toEqual(NOTHING)
    expect(
      await readInstance(async () => {
        throw new TypeError('fetch failed')
      }),
    ).toEqual(NOTHING)
    expect(await readInstance(async () => new Response('<html>', { status: 200 }))).toEqual(NOTHING)
  })

  it('reads an older API without `disabled` as nothing switched off', async () => {
    expect(await readInstance(answering(200, { features: ['a'] }))).toEqual({
      features: ['a'],
      disabled: [],
      ext: {},
    })
  })

  it('drops entries that are not extension ids or known switches', async () => {
    const body = {
      features: ['ok', 7, '../x', 'Upper', '', 'fine-too'],
      disabled: ['playground', 'help', 3, 'connections.apiTokens'],
    }
    expect(await readInstance(answering(200, body))).toEqual({
      features: ['ok', 'fine-too'],
      disabled: ['playground', 'connections.apiTokens'],
      ext: {},
    })
  })

  it('takes what an extensions package states, and asks nothing', async () => {
    const fetch = vi.fn(answering(200, { features: ['x'] }))
    const stated = { features: ['cloud'], disabled: ['playground', 'nope'], signInMethods: methods }
    expect(await readInstance(fetch, stated)).toEqual({
      features: ['cloud'],
      disabled: ['playground'],
      ext: {},
      signInMethods: methods,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps only the facts of the extensions it lists, and only web addresses', async () => {
    const body = {
      features: ['a'],
      disabled: [],
      registryUrl: 'https://nodes.example.com',
      runUrl: 'javascript:alert(1)',
      ext: { a: { signups: 'open' }, b: { secret: true } },
    }
    expect(await readInstance(answering(200, body))).toEqual({
      features: ['a'],
      disabled: [],
      registryUrl: 'https://nodes.example.com',
      ext: { a: { signups: 'open' } },
    })
  })
})

describe('readSignInInstance', () => {
  it('offers the ways in the API states', async () => {
    const instance = await readSignInInstance(
      answering(200, { features: [], disabled: [], signInMethods: methods }),
      undefined,
    )
    expect(instance.signInMethods).toEqual(methods)
  })

  it('never asks the API for a package that states its instance, even with methods it cannot read', async () => {
    const fetch = vi.fn(answering(200, { features: [], disabled: [], signInMethods: methods }))
    const stated = { features: ['cloud'], signInMethods: 'all' as unknown as typeof methods }
    const instance = await readSignInInstance(fetch, stated)
    expect(instance.signInMethods).toEqual(NO_SIGN_IN_METHODS)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('asks nothing when the package states them too', async () => {
    const fetch = vi.fn(answering(500, {}))
    const instance = await readSignInInstance(fetch, { features: [], signInMethods: methods })
    expect(instance.signInMethods).toEqual(methods)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['an older API that states none', answering(200, { features: [], disabled: [] })],
    ['an API that fails', answering(500, {})],
  ])('offers no way in for %s, rather than guessing', async (_, fetch) => {
    expect((await readSignInInstance(fetch, undefined)).signInMethods).toEqual(NO_SIGN_IN_METHODS)
  })

  it('reads only true as on, whatever else the body says', async () => {
    const body = { features: [], signInMethods: { github: 'yes', google: 1, emailLink: true } }
    expect((await readSignInInstance(answering(200, body), undefined)).signInMethods).toEqual({
      github: false,
      google: false,
      emailLink: true,
    })
  })
})

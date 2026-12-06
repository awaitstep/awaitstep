import { describe, expect, it, vi } from 'vitest'
import ts from 'typescript'
import { HttpError, httpReplyError, type PlatformHost } from '@awaitstep/sdk'
import { cloudflarePlatformHelper } from '../../codegen/runtime-module.js'

// The platform adapter a deployed bundle calls other artifacts through. It is
// emitted as source, so it is compiled here and called as the bundle calls it,
// with the runtime's own reply error, over a service binding that answers
// what the test says.

function platformOver(reply: () => Response) {
  const js = ts
    .transpileModule(cloudflarePlatformHelper('undefined'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    })
    .outputText.replace(/^export /gm, '')
  const make = new Function(
    'NonRetryableError',
    'httpReplyError',
    `${js}\nreturn createAwaitstepPlatform`,
  )(Error, httpReplyError) as (env: unknown) => PlatformHost
  const fetch = vi.fn(async (_url: string, _init: { method: string; body?: string }) => reply())
  return { platform: make({ PRICING_SVC: { fetch } }), fetch }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('a call to another function, through its service binding', () => {
  it('fails with the function’s status and what it said when it answers an error', async () => {
    // What a function's default handler answers when its graph throws.
    const { platform } = platformOver(() => json({ message: 'no such order' }, 500))
    const failure = await platform.callScript({ script: 'pricing-svc' }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(HttpError)
    expect(failure).toMatchObject({ status: 500, body: '{"message":"no such order"}' })
    expect((failure as Error).message).toBe(
      'Function "pricing-svc" answered 500: {"message":"no such order"}',
    )
  })

  it.each([
    ['a refusal the function chose', 422],
    ['a redirect, which a binding hands back', 302],
  ])('fails on %s', async (_name, status) => {
    const { platform } = platformOver(() => new Response('nope', { status }))
    await expect(platform.callScript({ script: 'pricing-svc' })).rejects.toMatchObject({ status })
  })

  // A reply that is not an error is read as it always was: JSON when it
  // parses, whatever type the function gave it, and its text otherwise.
  it.each<[string, () => Response, unknown]>([
    ['parses a JSON reply', () => json({ total: 12 }), { total: 12 }],
    ['parses JSON a handler sent without saying so', () => new Response('{"total":12}'), { total: 12 }], // prettier-ignore
    ['keeps a text reply as text', () => new Response('twelve'), 'twelve'],
    ['reads an empty reply as empty text', () => new Response(null, { status: 200 }), ''],
  ])('%s', async (_name, reply, value) => {
    const { platform } = platformOver(reply)
    expect(await platform.callScript({ script: 'pricing-svc' })).toEqual(value)
  })

  it('sends the method, URL, headers and body it was given', async () => {
    const { platform, fetch } = platformOver(() => json({}))
    await platform.callScript({
      script: 'pricing-svc',
      method: 'PUT',
      url: 'https://pricing/quote',
      headers: { 'x-trace': '1' },
      body: { sku: 'a' },
    })
    expect(fetch).toHaveBeenCalledWith('https://pricing/quote', {
      method: 'PUT',
      headers: { 'x-trace': '1' },
      body: '{"sku":"a"}',
    })
  })
})

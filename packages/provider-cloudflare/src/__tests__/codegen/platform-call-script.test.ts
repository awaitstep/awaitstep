import { describe, expect, it, vi } from 'vitest'
import ts from 'typescript'
import { HttpError, httpReplyError, type PlatformHost } from '@awaitstep/sdk'
import { cloudflarePlatformHelper } from '../../codegen/runtime-module.js'

// The platform adapter a deployed bundle calls other artifacts through. It is
// emitted as source, so it is compiled here and called as the bundle calls it,
// with the runtime's own reply error, over a service binding that answers
// what the test says.

class NonRetryable extends Error {}

/** The platform as the entry of a workflow makes it for one run. */
function platformOfRun(instanceId: string | undefined) {
  const js = ts
    .transpileModule(cloudflarePlatformHelper('undefined'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    })
    .outputText.replace(/^export /gm, '')
  const make = new Function(
    'NonRetryableError',
    'httpReplyError',
    `${js}\nreturn createAwaitstepPlatform`,
  )(NonRetryable, httpReplyError) as (env: unknown, instanceId?: string) => PlatformHost
  const create = vi.fn(async (options: { id: string }) => ({ id: options.id }))
  return { platform: make({ ORDERS_WORKFLOW: { create } }, instanceId), create }
}

// A workflow that calls itself through another (A calls B, B calls A) would start runs without end:
// nothing on the provider's side stops it.
describe('a chain of workflows starting one another', () => {
  const orders = { workflow: 'orders', exportName: 'OrdersWorkflow' }

  it.each([
    ['a run nothing called', 'order-42', 1],
    ['a run with no id to go by', undefined, 1],
    ['a run a workflow started', '0b6c_depth1', 2],
    ['the deepest run that may still call', '0b6c_depth4', 5],
    // An id someone chose that only looks like a depth is not one.
    ['a run named like a depth in the middle', 'batch_depth9_eu', 1],
  ])('names the run started by %s with how deep it is', async (_name, from, depth) => {
    const { platform, create } = platformOfRun(from)
    const { instanceId } = await platform.startWorkflow(orders)
    expect(instanceId).toMatch(new RegExp(`^[0-9a-f-]{36}_depth${depth}$`))
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('refuses to start another from a run five calls deep, and does not retry', async () => {
    const { platform, create } = platformOfRun('0b6c_depth5')
    const refusal = await platform.startWorkflow(orders).catch((e: unknown) => e)
    expect(refusal).toBeInstanceOf(NonRetryable)
    expect((refusal as Error).message).toBe(
      'Workflow "orders" was not started: this run is already 5 calls deep. A workflow in the chain is calling itself, directly or through another.',
    )
    expect(create).not.toHaveBeenCalled()
  })
})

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
      headers: { 'x-trace': '1', 'x-awaitstep-call-depth': '1' },
      body: '{"sku":"a"}',
    })
  })
})

// A function has no run id to say how deep it is. Without its caller's word, a workflow that calls a
// function that starts the workflow again counted from one every time, and the chain never ended.
describe('a chain that goes through a function', () => {
  /** The platform module as one Worker loads it: the handlers' wrapper and the platform maker. */
  function worker() {
    const js = ts
      .transpileModule(cloudflarePlatformHelper('undefined'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      })
      .outputText.replace(/^export /gm, '')
    return new Function(
      'NonRetryableError',
      'httpReplyError',
      `${js}\nreturn { createAwaitstepPlatform, awaitstepCalled }`,
    )(NonRetryable, httpReplyError) as {
      createAwaitstepPlatform: (env: unknown, instanceId?: string) => PlatformHost
      awaitstepCalled: <H>(handlers: H) => H
    }
  }

  /** A function whose handler starts the workflow, called as `callScript` calls it; the id it started. */
  async function startedByFunctionCalledFrom(callerId: string | undefined, headers?: HeadersInit) {
    const caller = worker()
    const fn = worker()
    const create = vi.fn(async (options: { id: string }) => ({ id: options.id }))
    const functionEnv = { ORDERS_WORKFLOW: { create } }
    const handlers = fn.awaitstepCalled({
      async fetch(_request: Request, env: unknown) {
        const started = await fn
          .createAwaitstepPlatform(env)
          .startWorkflow({ workflow: 'orders', exportName: 'OrdersWorkflow' })
          .catch((e: unknown) => ({ instanceId: `refused: ${e instanceof NonRetryable}` }))
        return json(started)
      },
    })
    const binding = {
      fetch: (url: string, init: RequestInit) =>
        handlers.fetch(new Request(url, headers ? { ...init, headers } : init), functionEnv),
    }
    const reply = await caller
      .createAwaitstepPlatform({ PRICING_SVC: binding }, callerId)
      .callScript({ script: 'pricing-svc' })
    return (reply as { instanceId: string }).instanceId
  }

  it.each([
    ['a first run', 'order-42', 2],
    ['a run two calls deep', '0b6c_depth2', 4],
  ])('counts what the function starts from %s on', async (_from, callerId, depth) => {
    expect(await startedByFunctionCalledFrom(callerId)).toMatch(new RegExp(`_depth${depth}$`))
  })

  it('stops the chain at the function when its caller is already as deep as a chain goes', async () => {
    expect(await startedByFunctionCalledFrom('0b6c_depth4')).toBe('refused: true')
  })

  it.each([
    ['no depth (called from outside)', {}],
    ['one that is not a number', { 'x-awaitstep-call-depth': 'deep' }],
  ])('counts from one when the call says %s', async (_what, headers) => {
    expect(await startedByFunctionCalledFrom('0b6c_depth3', headers)).toMatch(/_depth1$/)
  })
})

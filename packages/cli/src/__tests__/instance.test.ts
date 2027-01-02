import { describe, expect, it } from 'vitest'
import { httpInstance } from '../instance.js'
import type { Fetch } from '../sign-in.js'

/** Answers by path, as the instance does, and records what it was asked. */
function instanceAnswering(routes: Record<string, { status?: number; body: unknown }>) {
  const asked: { url: string; authorization: string | null; body: unknown }[] = []
  const fetch: Fetch = async (url, init) => {
    const headers = new Headers(init?.headers)
    asked.push({
      url,
      authorization: headers.get('authorization'),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    })
    const path = url.replace('https://flows.example.com/api', '')
    const route = routes[path] ?? { status: 404, body: { error: 'Not found' } }
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200 })
  }
  const instance = httpInstance({
    instance: 'https://flows.example.com',
    fetch,
    accessToken: async () => 't1',
  })
  return { instance, asked }
}

describe('instance over HTTP', () => {
  it('reads workspaces from the list’s data, with the sign-in’s token', async () => {
    const { instance, asked } = instanceAnswering({
      '/workspaces?projectId=p%2F1': {
        body: { data: [{ id: 'w1', name: 'Default', slug: 'default' }] },
      },
    })
    expect(await instance.workspaces('p/1')).toEqual([
      { id: 'w1', name: 'Default', slug: 'default' },
    ])
    expect(asked[0]?.authorization).toBe('Bearer t1')
  })

  it('follows every page of a workspace’s workflows', async () => {
    const { instance } = instanceAnswering({
      '/workflows?projectId=p1&workspaceId=w1&limit=100': {
        body: { data: [{ id: 'a' }], nextCursor: 'c 1' },
      },
      '/workflows?projectId=p1&workspaceId=w1&limit=100&cursor=c%201': {
        body: { data: [{ id: 'b' }], nextCursor: null },
      },
    })
    expect((await instance.workflows('p1', 'w1')).map((row) => row.id)).toEqual(['a', 'b'])
  })

  it.each([
    [
      409,
      { error: 'This workflow changed since it was loaded', currentGraphHash: 'h9' },
      { kind: 'moved-on', currentGraphHash: 'h9' },
    ],
    [
      400,
      { error: 'Invalid IR', details: [{ nodeId: 'charge', message: 'bad' }] },
      { kind: 'refused', status: 400, details: [{ nodeId: 'charge', message: 'bad' }] },
    ],
    [
      403,
      { error: 'Access key lacks permission: workflows:write' },
      { kind: 'refused', message: 'Access key lacks permission: workflows:write' },
    ],
    [201, { graphHash: 'h2' }, { kind: 'saved', graphHash: 'h2' }],
  ])('reads a %i answer to a push', async (status, body, outcome) => {
    const { instance, asked } = instanceAnswering({ '/workflows/wf1/versions': { status, body } })
    const ir = { nodes: [], edges: [] } as never
    expect(await instance.push('wf1', ir, 'h1')).toMatchObject(outcome)
    expect(asked[0]?.body).toEqual({ ir, baseGraphHash: 'h1' })
  })

  it('names the project on a workflow’s own calls when the sign-in reaches several', async () => {
    const asked: string[] = []
    const instance = httpInstance({
      instance: 'https://flows.example.com',
      accessToken: async () => 't1',
      fetch: async (url) => {
        asked.push(url.replace('https://flows.example.com/api', ''))
        return new Response(JSON.stringify({ files: [], version: null, data: [], places: [] }))
      },
    }).within('p 1')
    await instance.project('wf1')
    await instance.file('wf1', 'lib/x.ts').catch(() => null)
    await instance.reach()
    expect(asked).toEqual([
      '/workflows/wf1/project?projectId=p%201',
      '/workflows/wf1/files/lib/x.ts?projectId=p%201',
      '/key/reach',
    ])
  })

  it('waits as long as a rate limit says, then asks again', async () => {
    const waits: number[] = []
    let asked = 0
    const instance = httpInstance({
      instance: 'https://flows.example.com',
      accessToken: async () => 't1',
      wait: async (ms) => void waits.push(ms),
      fetch: async () =>
        ++asked < 3
          ? new Response('{"error":"Too many requests"}', {
              status: 429,
              headers: { 'retry-after': '7' },
            })
          : new Response(JSON.stringify({ level: 'project', places: [] })),
    })
    expect(await instance.reach()).toEqual({ level: 'project', places: [] })
    expect(waits).toEqual([7000, 7000])
  })

  it('reads a workflow with no saved version as empty', async () => {
    const { instance } = instanceAnswering({
      '/workflows/wf1/full': {
        body: { workflow: { name: 'New' }, version: null, graphHash: null },
      },
    })
    expect(await instance.pull('wf1')).toEqual({ name: 'New', ir: null, graphHash: null })
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import gitlab from '../../../nodes/gitlab/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

const run = (template: unknown, env: Record<string, string>) => (config: Record<string, unknown>) =>
  (template as Template)({ config, env })

/** Answers the node's one request with `body` and these headers, and records what was sent. */
function mockFetchWithHeaders(headers: Record<string, string>, body: unknown) {
  const fetchMock = vi
    .fn()
    .mockImplementation(async () => new Response(JSON.stringify(body), { headers }))
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock as ReturnType<typeof mockFetch>
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('GitLab', () => {
  const ask = run(gitlab, { GITLAB_TOKEN: 'glpat-gitlab-token' })

  it('opens an issue in a project named by its path', async () => {
    const fetchMock = mockFetch(
      {
        id: 9,
        iid: 3,
        title: 'Bug',
        state: 'opened',
        web_url: 'https://gitlab.com/acme/app/-/issues/3',
        labels: ['bug'],
      },
      201,
    )
    const output = await ask({
      action: 'Create Issue',
      project: '/acme/app/',
      title: 'Bug',
      description: 'It broke',
      labels: ['bug', 'urgent'],
      dueDate: '2026-01-31',
      confidential: true,
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://gitlab.com/api/v4/projects/acme%2Fapp/issues')
    expect(request.headers['PRIVATE-TOKEN']).toBe('glpat-gitlab-token')
    expect(request.body).toEqual({
      title: 'Bug',
      description: 'It broke',
      labels: 'bug,urgent',
      due_date: '2026-01-31',
      confidential: true,
    })
    expect(output).toMatchObject({
      id: 9,
      iid: 3,
      title: 'Bug',
      state: 'opened',
      url: 'https://gitlab.com/acme/app/-/issues/3',
      mergeRequests: [],
      count: 0,
      data: { labels: ['bug'] },
    })
  })

  it('comments on an issue', async () => {
    const fetchMock = mockFetch({ id: 77, body: 'Fixed' }, 201)
    const output = await ask({
      action: 'Comment On Issue',
      project: 42,
      issueIid: '3',
      body: 'Fixed',
    })
    const request = sent(fetchMock)
    expect(request.url).toBe('https://gitlab.com/api/v4/projects/42/issues/3/notes')
    expect(request.body).toEqual({ body: 'Fixed' })
    expect(output).toMatchObject({ id: 77, iid: 3, data: { body: 'Fixed' } })
  })

  it('lists merge requests without their long text, and names the next page', async () => {
    const fetchMock = mockFetchWithHeaders({ 'x-next-page': '3' }, [
      {
        id: 1,
        iid: 5,
        title: 'Add login',
        description: 'x'.repeat(5000),
        state: 'opened',
        web_url: 'https://gitlab.com/acme/app/-/merge_requests/5',
        source_branch: 'login',
        target_branch: 'main',
        author: { username: 'ada' },
        draft: true,
        labels: ['feature'],
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-02T00:00:00Z',
      },
    ])
    const output = await ask({
      action: 'List Merge Requests',
      project: 'acme/app',
      targetBranch: 'main',
      perPage: 5,
    })

    const request = sent(fetchMock)
    expect(request.method).toBe('GET')
    expect(request.url).toBe(
      'https://gitlab.com/api/v4/projects/acme%2Fapp/merge_requests?state=opened&per_page=5&page=1&target_branch=main',
    )
    expect(output).toMatchObject({
      count: 1,
      nextPage: 3,
      mergeRequests: [
        {
          id: 1,
          iid: 5,
          title: 'Add login',
          state: 'opened',
          url: 'https://gitlab.com/acme/app/-/merge_requests/5',
          sourceBranch: 'login',
          targetBranch: 'main',
          author: 'ada',
          draft: true,
          labels: ['feature'],
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-02T00:00:00Z',
        },
      ],
    })
  })

  it('says there is no next page on the last one', async () => {
    mockFetchWithHeaders({ 'x-next-page': '' }, [])
    expect(await ask({ action: 'List Merge Requests', project: 'acme/app' })).toMatchObject({
      nextPage: null,
      count: 0,
    })
  })

  it('starts a pipeline with its variables on your own GitLab', async () => {
    const fetchMock = mockFetch(
      {
        id: 100,
        iid: 8,
        status: 'pending',
        ref: 'main',
        sha: 'abc',
        web_url: 'https://git.example.com/p/8',
      },
      201,
    )
    const output = await run(gitlab, {
      GITLAB_TOKEN: 'glpat-gitlab-token',
      GITLAB_URL: 'https://git.example.com/gitlab/',
    })({
      action: 'Start Pipeline',
      project: 'acme/app',
      ref: 'main',
      variables: '{"DEPLOY_ENV":"staging","COUNT":3}',
    })
    const request = sent(fetchMock)
    expect(request.url).toBe('https://git.example.com/gitlab/api/v4/projects/acme%2Fapp/pipeline')
    expect(request.body).toEqual({
      ref: 'main',
      variables: [
        { key: 'DEPLOY_ENV', value: 'staging' },
        { key: 'COUNT', value: '3' },
      ],
    })
    expect(output).toMatchObject({
      id: 100,
      iid: 8,
      state: 'pending',
      ref: 'main',
      sha: 'abc',
      url: 'https://git.example.com/p/8',
    })
  })

  it.each(['..', 'acme/../other', 'acme/app?x=1', 'acme/app#x', 'acme//app'])(
    'refuses the project %s, which would change the address',
    async (project) => {
      const fetchMock = mockFetch({})
      await expect(ask({ action: 'Create Issue', project, title: 'Bug' })).rejects.toThrow(
        'GitLab: Project must be',
      )
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it.each([
    'http://git.example.com',
    'https://user:pass@git.example.com',
    'https://git.example.com/?x=1',
    'git',
  ])('refuses the GitLab address %s: the token is sent there', async (address) => {
    const fetchMock = mockFetch({})
    await expect(
      run(gitlab, { GITLAB_TOKEN: 'glpat-gitlab-token', GITLAB_URL: address })({
        action: 'Create Issue',
        project: 'a/b',
        title: 'Bug',
      }),
    ).rejects.toThrow('GITLAB_URL must be')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses more merge requests per page than GitLab gives', async () => {
    const fetchMock = mockFetch([])
    await expect(
      ask({ action: 'List Merge Requests', project: 'a/b', perPage: 1000 }),
    ).rejects.toThrow('Per page must be a whole number from 1 to 100')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import clickup from '../../../nodes/clickup/1.0.0/template.js'
import pipedrive from '../../../nodes/pipedrive/1.0.0/template.js'
import { mockFetch, sent, type Template } from './stub-fetch.js'

const run = (template: unknown, env: Record<string, string>) => (config: Record<string, unknown>) =>
  (template as Template)({ config, env })

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('ClickUp', () => {
  const ask = run(clickup, { CLICKUP_API_TOKEN: 'pk_clickup_token' })
  const task = {
    id: '86a1',
    name: 'Ship it',
    status: { status: 'to do' },
    url: 'https://app.clickup.com/t/86a1',
    team_id: '9',
  }

  it('creates a task in a list, with the token sent bare', async () => {
    const fetchMock = mockFetch(task)
    const output = await ask({
      action: 'Create Task',
      listId: '901234567',
      name: 'Ship it',
      description: 'Soon',
      status: 'to do',
      priority: 2,
      dueDate: '2026-01-31',
      assignees: '[183, "184"]',
      tags: 'launch',
    })

    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.clickup.com/api/v2/list/901234567/task')
    expect(request.headers.Authorization).toBe('pk_clickup_token')
    expect(request.body).toEqual({
      name: 'Ship it',
      description: 'Soon',
      status: 'to do',
      priority: 2,
      due_date: 1769817600000,
      due_date_time: false,
      assignees: [183, 184],
      tags: ['launch'],
    })
    expect(output).toEqual({
      id: '86a1',
      name: 'Ship it',
      status: 'to do',
      url: 'https://app.clickup.com/t/86a1',
      data: { status: { status: 'to do' }, team_id: '9' },
    })
  })

  it('changes a task, adding and removing people', async () => {
    const fetchMock = mockFetch(task)
    await ask({
      action: 'Update Task',
      taskId: '86a1',
      status: 'done',
      assignees: [1],
      removeAssignees: [2],
    })
    const request = sent(fetchMock)
    expect(request.method).toBe('PUT')
    expect(request.url).toBe('https://api.clickup.com/api/v2/task/86a1')
    expect(request.body).toEqual({ status: 'done', assignees: { add: [1], rem: [2] } })
  })

  it.each([
    ['a date and a time', '2026-01-31T15:00:00Z', { due_date: 1769871600000, due_date_time: true }],
    ['a time in milliseconds', 1769871600000, { due_date: 1769871600000 }],
  ])('sends a due date given as %s', async (_name, dueDate, expected) => {
    const fetchMock = mockFetch(task)
    await ask({ action: 'Update Task', taskId: '86a1', dueDate })
    expect(sent(fetchMock).body).toEqual(expected)
  })

  it('reads a task', async () => {
    const fetchMock = mockFetch(task)
    const output = await ask({ action: 'Get Task', taskId: '86a1' })
    expect(sent(fetchMock).method).toBe('GET')
    expect(output).toMatchObject({ id: '86a1', status: 'to do' })
  })

  it.each([
    [
      'an update that changes nothing',
      { action: 'Update Task', taskId: '86a1' },
      'fill in at least one thing to change',
    ],
    [
      'a task id that would change the address',
      { action: 'Get Task', taskId: '86a1/../../team' },
      'Task is not a valid id',
    ],
    [
      'a list id that is not a number',
      { action: 'Create Task', listId: 'abc', name: 'x' },
      'List is not a valid id',
    ],
    ['a task with no name', { action: 'Create Task', listId: '1' }, 'Name is required'],
    [
      'a due date written as bare digits, which would land in 1970',
      { action: 'Update Task', taskId: '86a1', dueDate: '20260131' },
      'Due date must be',
    ],
    [
      'an assignee that is not a user id',
      { action: 'Create Task', listId: '1', name: 'x', assignees: '[null]' },
      'Assignees must be a list',
    ],
    [
      'a priority that is not a number',
      { action: 'Create Task', listId: '1', name: 'x', priority: true },
      'Priority must be a whole number from 1 to 4',
    ],
    [
      'a priority ClickUp does not have',
      { action: 'Create Task', listId: '1', name: 'x', priority: 9 },
      'Priority must be a whole number from 1 to 4',
    ],
  ])('refuses %s before anything is sent', async (_name, config, message) => {
    const fetchMock = mockFetch(task)
    await expect(ask(config)).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('Pipedrive', () => {
  const ask = run(pipedrive, { PIPEDRIVE_API_TOKEN: 'pipedrive-api-token' })

  it('adds a person with their email and phone', async () => {
    const fetchMock = mockFetch({ success: true, data: { id: 5, name: 'Ada' } })
    const output = await ask({
      action: 'Create Person',
      name: 'Ada',
      email: 'ada@example.com',
      phone: '+233201234567',
      orgId: 3,
    })
    const request = sent(fetchMock)
    expect(request.url).toBe('https://api.pipedrive.com/api/v2/persons')
    expect(request.headers['x-api-token']).toBe('pipedrive-api-token')
    expect(request.body).toEqual({
      name: 'Ada',
      emails: [{ value: 'ada@example.com', primary: true }],
      phones: [{ value: '+233201234567', primary: true }],
      org_id: 3,
    })
    expect(output).toEqual({ id: 5, data: { id: 5, name: 'Ada' } })
  })

  it('changes only what was filled in on a deal', async () => {
    const fetchMock = mockFetch({ success: true, data: { id: 8, status: 'won' } })
    await ask({
      action: 'Update Deal',
      recordId: '8',
      status: 'won',
      value: '1200.5',
      currency: 'usd',
      stageId: 4,
    })
    const request = sent(fetchMock)
    expect(request.method).toBe('PATCH')
    expect(request.url).toBe('https://api.pipedrive.com/api/v2/deals/8')
    expect(request.body).toEqual({ value: 1200.5, currency: 'USD', status: 'won', stage_id: 4 })
  })

  it('leaves a deal’s value alone when the setting is blank', async () => {
    const fetchMock = mockFetch({ success: true, data: { id: 8 } })
    await ask({ action: 'Update Deal', recordId: 8, value: ' ', title: 'Acme' })
    expect(sent(fetchMock).body).toEqual({ title: 'Acme' })
  })

  it('fails the step when Pipedrive answers that it did not work', async () => {
    mockFetch({ success: false, error: 'Open deals limit reached.' })
    await expect(ask({ action: 'Create Deal', title: 'Acme' })).rejects.toThrow(
      'Pipedrive API error: Open deals limit reached.',
    )
  })

  it.each([
    [
      'a value that is not a number',
      { action: 'Update Deal', recordId: 8, value: true },
      'Value must be a number',
    ],
    ['a deal with no title', { action: 'Create Deal', value: 5 }, 'Title is required'],
    [
      'a change with no record',
      { action: 'Update Person', name: 'Ada' },
      'say which record to change',
    ],
    [
      'a record id that is not a number',
      { action: 'Update Deal', recordId: '8/../9', title: 'x' },
      'Record must be a whole number',
    ],
    [
      'a change that changes nothing',
      { action: 'Update Person', recordId: 5 },
      'fill in at least one thing to change',
    ],
  ])('refuses %s before anything is sent', async (_name, config, message) => {
    const fetchMock = mockFetch({})
    await expect(ask(config)).rejects.toThrow(message)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

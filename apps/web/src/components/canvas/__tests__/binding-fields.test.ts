import { describe, expect, it } from 'vitest'
import {
  bindingNameExample,
  bindingResourceField,
  bindingRowAction,
  groupBindingsByType,
  resourceMapping,
  savedResourceFor,
} from '../binding-fields'

describe('bindingResourceField', () => {
  it.each([
    ['r2', true, { target: 'declaration', label: 'Bucket name' }],
    ['queue', false, { target: 'declaration', label: 'Queue name' }],
    ['kv', true, { target: 'mapping', label: 'Namespace ID' }],
    ['d1', true, { target: 'mapping', label: 'Database ID' }],
    ['kv', false, { target: 'mapping-later' }],
    ['hyperdrive', false, { target: 'mapping-later' }],
    ['ai', true, { target: 'none' }],
    ['browser', false, { target: 'none' }],
  ] as const)('%s with a connection: %s', (kind, hasConnection, expected) => {
    expect(bindingResourceField(kind, hasConnection)).toEqual(expected)
  })
})

describe('bindingRowAction', () => {
  it.each([
    ['workflow', 'remove'],
    ['profile', 'edit-profile'],
    ['code', 'none'],
  ] as const)('a %s binding offers %s', (source, action) => {
    expect(bindingRowAction(source)).toBe(action)
  })
})

describe('groupBindingsByType', () => {
  it('groups by type in the given order and sorts names within a type', () => {
    const groups = groupBindingsByType(
      [
        { name: 'UPLOADS', type: 'r2' },
        { name: 'KV_USERS', type: 'kv' },
        { name: 'DB', type: 'd1' },
        { name: 'KV_CACHE', type: 'kv' },
        { name: 'X', type: 'unknown' },
      ],
      ['kv', 'd1', 'r2'],
    )
    expect(groups.map((group) => [group.type, group.items.map((item) => item.name)])).toEqual([
      ['kv', ['KV_CACHE', 'KV_USERS']],
      ['d1', ['DB']],
      ['r2', ['UPLOADS']],
      ['unknown', ['X']],
    ])
  })
})

describe('bindingNameExample', () => {
  it.each([
    ['kv', 'KV_USERS', "kv(env, 'KV_USERS')"],
    ['d1', 'DB', "d1(env, 'DB')"],
    ['analytics_engine', 'EVENTS', "analyticsEngine(env, 'EVENTS')"],
  ] as const)('%s suggests %s, used as %s', (kind, name, call) => {
    expect(bindingNameExample(kind)).toEqual({ name, call })
  })
})

describe('savedResourceFor', () => {
  it.each([
    ['kv', undefined, null],
    ['kv', { kind: 'kv', resourceId: 'abc' }, 'abc'],
    ['r2', { kind: 'r2', resourceName: 'files' }, 'files'],
    ['d1', { kind: 'kv', resourceId: 'abc' }, null],
    ['kv', { resourceId: 'legacy' }, 'legacy'],
  ] as const)('%s with %j reads %s', (kind, saved, expected) => {
    expect(savedResourceFor(kind, saved)).toBe(expected)
  })
})

describe('resourceMapping', () => {
  it.each([
    ['r2', { kind: 'r2', resourceName: 'files' }],
    ['kv', { kind: 'kv', resourceId: 'files' }],
  ] as const)('saves %s as %j', (kind, expected) => {
    expect(resourceMapping(kind, 'files')).toEqual(expected)
  })
})

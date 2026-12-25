import { describe, expect, it } from 'vitest'
import {
  entryWith,
  leftToHandler,
  paramsFromText,
  readSchedule,
  takenBack,
} from '../schedule-model'

const now = Date.parse('2026-11-24T10:30:00Z')

describe('entryWith', () => {
  it('keeps a schedule a bare cron while that says it all', () => {
    expect(entryWith('', { cron: '0 * * * *' })).toBe('0 * * * *')
    expect(entryWith('0 * * * *', { timezone: 'UTC' })).toBe('0 * * * *')
    expect(
      entryWith({ cron: '0 8 * * *', timezone: 'Europe/Amsterdam' }, { timezone: 'UTC' }),
    ).toBe('0 8 * * *')
  })

  it('carries the timezone and params once there are any', () => {
    const zoned = entryWith('0 8 * * *', { timezone: 'Europe/Amsterdam' })
    expect(zoned).toEqual({ cron: '0 8 * * *', timezone: 'Europe/Amsterdam' })
    const withParams = entryWith(zoned, { params: { shift: 'day' } })
    expect(withParams).toEqual({
      cron: '0 8 * * *',
      timezone: 'Europe/Amsterdam',
      params: { shift: 'day' },
    })
    expect(entryWith(withParams, { cron: '0 9 * * *' })).toEqual({
      cron: '0 9 * * *',
      timezone: 'Europe/Amsterdam',
      params: { shift: 'day' },
    })
    expect(entryWith(withParams, { params: undefined })).toEqual(zoned)
  })

  it('keeps that the handler supplies the inputs through other edits', () => {
    const supplied = entryWith(
      { cron: '0 8 * * *', params: { shift: 'day' } },
      { params: undefined, paramsFrom: 'handler' },
    )
    expect(supplied).toEqual({ cron: '0 8 * * *', paramsFrom: 'handler' })
    expect(entryWith(supplied, { cron: '0 9 * * *' })).toEqual({
      cron: '0 9 * * *',
      paramsFrom: 'handler',
    })
    expect(entryWith(supplied, { paramsFrom: undefined })).toBe('0 8 * * *')
  })
})

describe('leaving a schedule to its handler', () => {
  const blank = { shopId: '' }

  it('gives a schedule back the inputs it had, whatever else changed meanwhile', () => {
    const left = leftToHandler({ cron: '0 8 * * *', params: { shopId: 'store-1' } })
    expect(left).toEqual({ cron: '0 8 * * *', paramsFrom: 'handler' })
    const edited = entryWith(entryWith(left, { cron: '0 9 * * *' }), {
      timezone: 'Europe/Amsterdam',
    })
    expect(takenBack(edited, blank)).toEqual({
      cron: '0 9 * * *',
      timezone: 'Europe/Amsterdam',
      params: { shopId: 'store-1' },
    })
  })

  it('never gives a schedule the inputs of another', () => {
    leftToHandler({ cron: '0 8 * * *', params: { shopId: 'store-1' } })
    const other = leftToHandler('0 8 * * *')
    expect(takenBack(other, blank)).toEqual({ cron: '0 8 * * *', params: blank })
  })
})

describe('readSchedule', () => {
  it('says what is wrong', () => {
    expect(readSchedule('0 8 * * 0', now)).toMatchObject({ state: 'problem' })
    expect(readSchedule('every day', now)).toMatchObject({
      state: 'problem',
      problem: expect.stringContaining('five fields'),
    })
  })
})

describe('paramsFromText', () => {
  it('reads JSON, and blank as no params', () => {
    expect(paramsFromText('  ')).toEqual({ ok: true, params: undefined })
    expect(paramsFromText('{"a":1}')).toEqual({ ok: true, params: { a: 1 } })
    expect(paramsFromText('{"a":')).toEqual({ ok: false })
  })
})

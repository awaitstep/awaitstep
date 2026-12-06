import { describe, it, expect } from 'vitest'
import { withTriggerSchedules } from '../schedule-config.js'

const cloudflare = { capabilities: { scheduleConfigKey: 'cronTriggers' } }
const plain = { capabilities: {} }

describe('withTriggerSchedules', () => {
  it('replaces the deploy settings’ schedules with the trigger’s', () => {
    expect(
      withTriggerSchedules({ cronTriggers: ['0 0 * * *'], retention: 1 }, cloudflare, [
        '*/5 * * * *',
      ]),
    ).toEqual({ cronTriggers: ['*/5 * * * *'], retention: 1 })
  })

  it('drops saved schedules when the trigger has none', () => {
    expect(withTriggerSchedules({ cronTriggers: ['0 0 * * *'] }, cloudflare, [])).toEqual({})
  })

  it.each([
    ['a provider without the setting', { a: 1 }, plain],
    ['a config that is not an object', null, cloudflare],
  ])('leaves %s as it is', (_label, config, adapter) => {
    expect(withTriggerSchedules(config, adapter, ['* * * * *'])).toBe(config)
  })
})

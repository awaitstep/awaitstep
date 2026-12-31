import { describe, expect, it } from 'vitest'
import { parseConfig } from '../config.js'

describe('config file', () => {
  it('reads an instance address without its trailing slash and defaults the folder', () => {
    expect(parseConfig('{"instance":"https://flows.example.com/"}')).toEqual({
      config: { instance: 'https://flows.example.com', dir: 'awaitstep' },
    })
  })

  it.each(['http://localhost:8080', 'http://127.0.0.1:8080'])(
    'takes %s, an instance on this computer, without https',
    (instance) => {
      expect(parseConfig(JSON.stringify({ instance }))).toMatchObject({ config: { instance } })
    },
  )

  it.each([
    ['{"instance":"ftp://flows.example.com"}', 'instance'],
    // A token would travel unencrypted.
    ['{"instance":"http://flows.example.com"}', 'https://'],
    ['{"instance":"https://x.example","dir":"../elsewhere"}', 'dir'],
    ['{"instance":"https://x.example","dir":"/abs"}', 'dir'],
    ['{"instance":"https://x.example","token":"abc"}', 'the file'],
    ['{', 'isn’t valid JSON'],
  ])('says what is wrong with %s', (text, about) => {
    const result = parseConfig(text)
    expect('problems' in result && result.problems.join(' ')).toContain(about)
  })
})

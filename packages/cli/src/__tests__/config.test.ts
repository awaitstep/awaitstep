import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseConfig, workflowsRoot } from '../config.js'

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
    // The file is committed: a password in it would be too.
    ['{"instance":"https://me:secret@x.example"}', 'name or password'],
    ['{"instance":"https://x.example/acme?tab=1"}', '? or #'],
    ['{"instance":"https://x.example","registry":"https://me:secret@r.example"}', 'registry'],
    ['{"instance":"not an address"}', 'https://'],
    ['{', 'isn’t valid JSON'],
  ])('says what is wrong with %s', (text, about) => {
    const result = parseConfig(text)
    expect('problems' in result && result.problems.join(' ')).toContain(about)
  })

  it.each(['C:\\Users\\me', '\\Users\\me', 'C:flows', '/etc', '../up', 'a/../../b'])(
    'refuses %s as the workflows folder, on any system',
    (dir) => {
      const parsed = parseConfig(JSON.stringify({ instance: 'https://flows.example.com', dir }))
      expect(parsed).toHaveProperty('problems')
    },
  )

  it('finds no workflows folder where the name leads out of the repository', () => {
    expect(workflowsRoot('C:\\repo', 'C:\\Users\\me', win32)).toBeNull()
    expect(workflowsRoot('C:\\repo', '\\Users\\me', win32)).toBeNull()
    expect(workflowsRoot('C:\\repo', 'D:flows', win32)).toBeNull()
    expect(workflowsRoot('/repo', '../other', posix)).toBeNull()
    expect(workflowsRoot('C:\\repo', 'flows', win32)).toBe('C:\\repo\\flows')
    expect(workflowsRoot('/repo', 'flows', posix)).toBe('/repo/flows')
  })
})

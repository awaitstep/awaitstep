import { describe, expect, it } from 'vitest'
import { SLUG_PATTERN } from '@awaitstep/ir'
import {
  QUICK_TEST_SANDBOX_HTML,
  QUICK_TEST_SANDBOX_PATH,
  QUICK_TEST_SANDBOX_POLICY,
  quickTestSandboxResponse,
} from '../ide/quick-test-sandbox-page'

describe('the quick-test sandbox page', () => {
  it('goes out under its own sandbox policy, so it has an opaque origin however it is opened', async () => {
    const response = quickTestSandboxResponse()
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('Content-Security-Policy')).toBe(QUICK_TEST_SANDBOX_POLICY)
    expect(QUICK_TEST_SANDBOX_POLICY).toMatch(/^sandbox allow-scripts;/)
    expect(QUICK_TEST_SANDBOX_POLICY).not.toContain('allow-same-origin')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(await response.text()).toBe(QUICK_TEST_SANDBOX_HTML)
  })

  it('only listens for code to run when its origin is opaque', () => {
    expect(QUICK_TEST_SANDBOX_HTML).toContain("if (window.origin === 'null') window.onmessage")
  })

  describe('its bootstrap', () => {
    const script = QUICK_TEST_SANDBOX_HTML.slice(
      QUICK_TEST_SANDBOX_HTML.indexOf('<script>') + '<script>'.length,
      QUICK_TEST_SANDBOX_HTML.lastIndexOf('</script>'),
    )

    // Runs the page's script against a stand-in window; reports whether an
    // init message started a worker.
    function boot(framed: boolean) {
      const parent = {}
      const page: { origin: string; parent: unknown; onmessage: ((e: unknown) => void) | null } = {
        origin: 'null',
        parent: null,
        onmessage: null,
      }
      page.parent = framed ? parent : page
      const workers: string[] = []
      class FakeWorker {
        constructor(url: string) {
          workers.push(url)
        }
      }
      const fakeUrl = { createObjectURL: () => 'blob:null/worker' }
      new Function('window', 'URL', 'Blob', 'Worker', script)(page, fakeUrl, Blob, FakeWorker)
      const port = { postMessage: () => {}, onmessage: null }
      const send = (source: unknown) =>
        page.onmessage?.({ source, data: { type: 'init', workerSource: '' }, ports: [port] })
      return { parent, page, workers, send }
    }

    it('starts a worker for an init from its parent', () => {
      const { parent, workers, send } = boot(true)
      send(parent)
      expect(workers).toHaveLength(1)
    })

    it('ignores an init from any other window, and still accepts its parent’s after it', () => {
      const { parent, workers, send } = boot(true)
      send({})
      expect(workers).toHaveLength(0)
      send(parent)
      expect(workers).toHaveLength(1)
    })

    it('runs nothing when opened on its own rather than framed', () => {
      const { page, workers, send } = boot(false)
      send(page)
      send({})
      expect(workers).toHaveLength(0)
    })
  })

  it('sits at a path no organization slug can take', () => {
    expect(SLUG_PATTERN.test(QUICK_TEST_SANDBOX_PATH.slice(1))).toBe(false)
  })
})

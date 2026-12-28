import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { useIdeLayoutStore } from '../../../stores/ide-layout-store'
import { useIdeStore } from '../../../stores/ide-store'
import { useIdeExplorerStore } from '../../../stores/ide-explorer-store'
import { useIdeSearchStore } from '../../../stores/ide-search-store'
import { useQuickTestStore } from '../../../stores/quick-test-store'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { useOrgStore } from '../../../stores/org-store'
import {
  createWorkspaceClient,
  seedWorkspaceQueries,
  WORKFLOW_ID,
} from '../../../__tests__/fixtures/workspace-queries'
import { IdeWorkspace } from '../ide-workspace'
import { ItemTestScope } from '../../../__tests__/fixtures/item-scope'

const blocker = vi.hoisted(() => ({
  status: 'idle' as 'idle' | 'blocked',
  proceed: vi.fn(),
  reset: vi.fn(),
}))
const cleanups = vi.hoisted(() => ({ log: [] as string[] }))
const width = vi.hoisted(() => ({ wide: true }))
const routing = vi.hoisted(() => ({ navigate: vi.fn() }))

vi.mock('@tanstack/react-router', () => ({
  useBlocker: () => ({
    status: blocker.status,
    current: { pathname: '/a', search: { view: 'ide' } },
    next: { pathname: '/b', search: {} },
    proceed: blocker.proceed,
    reset: blocker.reset,
  }),
  useRouter: () => ({ history: { back: vi.fn() } }),
  useNavigate: () => routing.navigate,
}))
vi.mock('../../../hooks/use-min-width', () => ({ useMinWidth: () => width.wide }))
vi.mock('../../../hooks/use-workspace-problems', () => ({ useWorkspaceProblems: () => [] }))
vi.mock('../../../stores/org-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useOrgReady: () => true,
}))
vi.mock('../../../lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getWorkflowFull: () => new Promise(() => {}),
  getWorkflowSource: () => new Promise(() => {}),
}))
vi.mock('../../../hooks/use-workspace-session', () => ({
  useWorkspaceSession: () => ({
    testSession: { session: null, starting: false },
    runAction: { intent: { label: 'Run', kind: 'ready' }, confirm: null },
    status: null,
    commands: { canStart: true, canStop: false, canTrigger: false },
    actions: {
      run: vi.fn(),
      startSession: vi.fn(),
      stopSession: vi.fn(),
      triggerSession: vi.fn(),
    },
  }),
}))
vi.mock('../../../hooks/use-draft-persistence', async () => {
  const { useEffect } = await import('react')
  return {
    useDraftPersistence: () =>
      useEffect(() => () => void cleanups.log.push('draftPersistence'), []),
  }
})
vi.mock('../../../hooks/use-compare-cache', async () => {
  const { useEffect } = await import('react')
  return {
    useCompareCache: () => useEffect(() => () => void cleanups.log.push('compareCache'), []),
  }
})
vi.mock('../../../hooks/use-search-actions', async () => {
  const { useEffect } = await import('react')
  const noop = () => {}
  return {
    useSearchActions: () => {
      useEffect(() => () => void cleanups.log.push('importerShower'), [])
      return {
        findInFiles: noop,
        nextSearchHit: noop,
        prevSearchHit: noop,
        nextSearchHitKey: noop,
        prevSearchHitKey: noop,
        showImporters: noop,
      }
    },
  }
})
vi.mock('../../../lib/ide/draft-undo', () => ({
  createDraftUndo: () => ({
    discardAll: () => {},
    revertFile: () => {},
    takeServerVersion: () => {},
    discardDeleted: () => {},
    dispose: () => void cleanups.log.push('draftUndo.dispose'),
  }),
}))
vi.mock('../ide-skeleton', () => ({ IdeSkeleton: () => <div data-testid="skeleton" /> }))
vi.mock('../workspace-notices', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  LoadFailure: () => <div data-testid="load-failure" />,
  UnsavedWorkflowNotice: () => <div data-testid="unsaved-workflow" />,
}))
vi.mock('../editor-group', () => ({ EditorGroup: () => <div data-testid="editor-group" /> }))
vi.mock('../file-explorer', () => ({ FileExplorer: () => <div data-testid="explorer" /> }))
vi.mock('../steps-view', () => ({ StepsView: () => null }))
vi.mock('../bottom-dock', () => ({ BottomDock: () => <div data-testid="dock" /> }))
vi.mock('../search-runner', () => ({ SearchRunner: () => null }))
vi.mock('../ide-header', () => ({ IdeHeader: () => <div data-testid="header" /> }))
vi.mock('../command-palette', () => ({ CommandPalette: () => <div data-testid="palette" /> }))
vi.mock('../run-confirm-dialog', () => ({ RunConfirmDialog: () => null }))
vi.mock('../quick-open-dialog', () => ({ QuickOpenDialog: () => null }))
vi.mock('../status-bar', () => ({ StatusBar: () => <div data-testid="status-bar" /> }))
vi.mock('../step-sync-context', () => ({
  StepSyncProvider: ({ children }: { children: ReactNode }) => (
    <div data-testid="step-sync">{children}</div>
  ),
  // The remove dialog reads the graph when it has one; the mocked provider has none.
  useStepSyncOptional: () => null,
}))
vi.mock('../canvas-preview', () => ({ CanvasPreview: () => null }))

/** A graph whose one node is a library node this project can't reach. */
const WITH_UNREACHABLE_NODE = {
  metadata: { name: 'Orders', version: 1, createdAt: '', updatedAt: '' },
  nodes: [
    {
      id: 'say_hello',
      type: 'custom:DlCLYH8m7inqK9ZYDUjRM',
      name: 'Say Hello',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: {},
    },
  ],
  edges: [],
  entryNodeId: 'say_hello',
}

/** The source read answers 422 with these findings, as the API does for a graph it can't build. */
function failSource(diagnostics: { source: string; message: string; nodeId?: string }[]) {
  useOrgStore.setState({ appReady: true, activeOrganizationId: 'org_1', activeProjectId: 'prj_1' })
  // A fresh response per call: a body can be read once.
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(JSON.stringify({ error: 'Bundle validation failed', diagnostics }), {
        status: 422,
      }),
  )
}

function mount(client = createWorkspaceClient(), id = WORKFLOW_ID) {
  const ui = (workflowId: string) => (
    <QueryClientProvider client={client}>
      <ItemTestScope>
        <IdeWorkspace workflowId={workflowId} />
      </ItemTestScope>
    </QueryClientProvider>
  )
  const view = render(ui(id))
  return { client, ...view, rerenderWith: (workflowId: string) => view.rerender(ui(workflowId)) }
}

beforeEach(() => {
  cleanups.log = []
  routing.navigate.mockReset()
  useIdeLayoutStore.setState({ explorerOpen: true, dockOpen: true, previewOpen: true })
  blocker.status = 'idle'
  width.wide = true
  useIdeStore.getState().resetSession()
  window.matchMedia ??= (() => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
})
afterEach(() => {
  useIdeStore.getState().resetSession()
  useOrgStore.getState().clear()
  vi.restoreAllMocks()
})

describe('IdeWorkspace', () => {
  it('shows the unsaved-workflow notice for a workflow that does not exist yet', () => {
    const { client } = mount(createWorkspaceClient(), 'new')
    expect(screen.getByTestId('unsaved-workflow')).toBeTruthy()
    expect(client.isFetching()).toBe(0)
  })

  it('switches to the canvas with the node selected when a node it cannot reach keeps the code from building', async () => {
    failSource([{ source: 'library', message: 'Unknown custom node', nodeId: 'say_hello' }])
    const client = createWorkspaceClient()
    seedWorkspaceQueries(client, { ir: WITH_UNREACHABLE_NODE })
    client.removeQueries({ queryKey: ['workflow-source', WORKFLOW_ID, undefined] })
    mount(client)
    await waitFor(() => expect(routing.navigate).toHaveBeenCalledTimes(1))
    const { search, replace } = routing.navigate.mock.calls[0]![0]
    expect(replace).toBe(true)
    expect(search({ view: 'code', chat: 'chat_1' })).toMatchObject({
      node: 'say_hello',
      chat: 'chat_1',
    })
    expect(screen.queryByTestId('load-failure')).toBeNull()
  })

  it('keeps the loaded workspace when a later source refetch fails over a missing node', async () => {
    // Seeded data is fresh, so the mount reads none; only the refetch below asks the API.
    failSource([{ source: 'library', message: 'Unknown custom node', nodeId: 'say_hello' }])
    const client = createWorkspaceClient()
    seedWorkspaceQueries(client, { ir: WITH_UNREACHABLE_NODE })
    mount(client)
    expect(screen.getByTestId('editor-group')).toBeTruthy()
    await act(async () => {
      await client
        .refetchQueries({ queryKey: ['workflow-source', WORKFLOW_ID, undefined] })
        .catch(() => {})
      // React Query tells its observers on the next tick.
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(client.getQueryState(['workflow-source', WORKFLOW_ID, undefined])?.status).toBe('error')
    expect(screen.getByTestId('editor-group')).toBeTruthy()
    expect(routing.navigate).not.toHaveBeenCalled()
  })

  it('still shows the failure page when the source fails for another reason', async () => {
    failSource([{ source: 'provider', message: 'Graph contains a cycle' }])
    const client = createWorkspaceClient()
    seedWorkspaceQueries(client)
    client.removeQueries({ queryKey: ['workflow-source', WORKFLOW_ID, undefined] })
    mount(client)
    await waitFor(() => expect(screen.getByTestId('load-failure')).toBeTruthy())
    expect(routing.navigate).not.toHaveBeenCalled()
  })

  it('opens the workspace, not a notice, for a workflow without a version', () => {
    const client = createWorkspaceClient()
    seedWorkspaceQueries(client, { files: [] })
    client.setQueryData(['workflow-full', WORKFLOW_ID, undefined], {
      workflow: { id: WORKFLOW_ID, name: 'Orders', kind: 'workflow', currentVersionId: null },
      version: null,
      versions: [],
      handlers: { modules: [] },
    })
    client.setQueryData(['workflow-source', WORKFLOW_ID, undefined], {
      versionId: null,
      entry: null,
      primary: null,
      files: [],
      manifest: null,
      requirements: [],
      diagnostics: [],
    })
    mount(client)
    expect(screen.getByTestId('editor-group')).toBeTruthy()
    expect(screen.queryByText(/no saved version yet/)).toBeNull()
  })

  it('still shows the unsaved-changes dialog in a narrow window when navigation is blocked', () => {
    width.wide = false
    blocker.status = 'blocked'
    useIdeStore.getState().setDraft('workflow.ts', 'changed', 'h1')
    const client = createWorkspaceClient()
    seedWorkspaceQueries(client)
    mount(client)
    expect(screen.getByText('The Code view needs a wider window')).toBeTruthy()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(screen.getByText(/One change is unsaved/)).toBeTruthy()
  })

  it('moves between the narrow notice and the workspace without breaking hook order', () => {
    const client = createWorkspaceClient()
    seedWorkspaceQueries(client)
    const { rerenderWith } = mount(client)
    expect(screen.getByTestId('editor-group')).toBeTruthy()
    width.wide = false
    rerenderWith(WORKFLOW_ID)
    expect(screen.getByText('The Code view needs a wider window')).toBeTruthy()
    width.wide = true
    rerenderWith(WORKFLOW_ID)
    expect(screen.getByTestId('editor-group')).toBeTruthy()
  })

  it('keeps one tab list per workflow by remounting when the workflow changes', () => {
    const client = createWorkspaceClient()
    seedWorkspaceQueries(client)
    const { rerenderWith } = mount(client)
    expect(useIdeStore.getState().activePath).toBe('workflow.ts')
    rerenderWith('wf_other')
    expect(useIdeStore.getState().activePath).toBeNull()
  })
})

describe('IdeWorkspace unmount', () => {
  const restores: (() => void)[] = []
  afterEach(() => {
    while (restores.length > 0) restores.pop()?.()
  })

  function logReset<T extends { reset: () => void }>(
    store: { getState: () => T; setState: (patch: Partial<T>) => void },
    name: string,
  ) {
    const real = store.getState().reset
    store.setState({
      reset: () => {
        cleanups.log.push(name)
        real()
      },
    } as Partial<T>)
    restores.push(() => store.setState({ reset: real } as Partial<T>))
  }

  it('unsubscribes draft persistence, the compare cache and the importer shower before the session is reset', () => {
    const client = createWorkspaceClient()
    seedWorkspaceQueries(client)
    const view = mount(client)
    const realReset = useIdeStore.getState().resetSession
    useIdeStore.setState({
      resetSession: () => {
        cleanups.log.push('resetSession')
        realReset()
      },
    })
    restores.push(() => useIdeStore.setState({ resetSession: realReset }))
    logReset(useWorkflowStore, 'workflowStore.reset')
    logReset(useIdeExplorerStore, 'explorer.reset')
    logReset(useIdeSearchStore, 'search.reset')
    logReset(useQuickTestStore, 'quickTest.reset')

    view.unmount()

    const at = (name: string) => cleanups.log.indexOf(name)
    for (const name of ['draftPersistence', 'importerShower', 'compareCache']) {
      expect(at(name), name).toBeGreaterThanOrEqual(0)
      expect(at(name), name).toBeLessThan(at('resetSession'))
    }
    expect(at('draftPersistence')).toBeLessThan(at('compareCache'))
    // The single reset cleanup runs in this order, as in the original component.
    expect(cleanups.log.slice(at('draftUndo.dispose'))).toEqual([
      'draftUndo.dispose',
      'workflowStore.reset',
      'resetSession',
      'explorer.reset',
      'search.reset',
      'quickTest.reset',
    ])
  })
})

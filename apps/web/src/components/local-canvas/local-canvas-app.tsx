import { useCallback, useState } from 'react'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { TooltipProvider } from '../ui/tooltip'
import { listLocalWorkflows, localCanvasKeys } from '../../lib/local-canvas/api'
import { useLocalEvents } from '../../lib/local-canvas/use-local-events'
import { LocalWorkflowList } from './local-workflow-list'
import { LocalWorkflowView } from './local-workflow-view'

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
})

/** The local canvas: one page, served by a program on this computer, with no account behind it. */
export function LocalCanvasApp() {
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider delayDuration={300}>
        <LocalCanvasPage />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

const OPEN_PARAM = 'workflow'

function openedInAddress(): string | null {
  return new URLSearchParams(window.location.search).get(OPEN_PARAM)
}

function LocalCanvasPage() {
  const queries = useQueryClient()
  const [opened, setOpened] = useState(openedInAddress)
  const [changed, setChanged] = useState<{ files: string[]; at: number }>({ files: [], at: 0 })

  const handleChange = useCallback(
    (files: string[]) => {
      setChanged((before) => ({ files, at: before.at + 1 }))
      void queries.invalidateQueries({ queryKey: ['local-canvas'] })
    },
    [queries],
  )
  const connected = useLocalEvents(handleChange)
  const { data: listed } = useQuery({
    queryKey: localCanvasKeys.workflows,
    queryFn: listLocalWorkflows,
  })

  function handleOpen(path: string | null) {
    const address = new URL(window.location.href)
    if (path === null) address.searchParams.delete(OPEN_PARAM)
    else address.searchParams.set(OPEN_PARAM, path)
    window.history.replaceState(null, '', address)
    setOpened(path)
  }

  function handleBack() {
    handleOpen(null)
  }

  if (!listed) return null
  const { folder, workflows } = listed
  const only = workflows.length === 1 ? workflows[0]!.path : null
  const path = only ?? (workflows.some((workflow) => workflow.path === opened) ? opened : null)
  if (path === null)
    return <LocalWorkflowList folder={folder} workflows={workflows} onOpen={handleOpen} />
  return (
    <LocalWorkflowView
      key={path}
      path={path}
      connected={connected}
      changed={changed}
      onBack={only ? undefined : handleBack}
    />
  )
}

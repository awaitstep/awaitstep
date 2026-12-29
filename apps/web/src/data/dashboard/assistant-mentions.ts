import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ASSISTANT_MENTIONS_SHOWN, type AssistantMentionOption } from '@awaitstep/ir'
import { useDebouncedValue } from '../../hooks/use-debounced-value'
import { assistantApi } from '../../lib/assistant/api'
import { nodeOptions, searchOptions, type MentionAsk } from '../../lib/assistant/mentions'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useWorkflowStore } from '../../stores/workflow-store'
import { dashKeys } from './keys'

/** What was read lately is offered again without asking. */
const FRESH_MS = 30_000
const TYPING_MS = 200

/** What a message can point to where it is written. */
export interface MentionSource {
  /** Where it is asked: what can be used there is offered after an "@". */
  place: WorkspaceSlugs
  /** The workflow it is about: its nodes are offered after a "#". */
  workflowId?: string
  /** That workflow is open in the editor, which has its nodes. */
  inEditor?: boolean
}

/** What fits the name being typed. A short list is read once and searched here; a long one on the server. */
export function useMentionOptions(
  { place, workflowId, inEditor = false }: MentionSource,
  ask: MentionAsk | null,
): AssistantMentionOption[] {
  const nodes = ask?.sign === '#'
  const reads = ask !== null && !(nodes && (inEditor || !workflowId))
  const search = ask?.search.trim() ?? ''
  const key = dashKeys.assistantPart(
    place.org,
    'mentions',
    nodes ? 'nodes' : `${place.project}/${place.workspace}`,
    workflowId ?? '',
  )
  const read = (typed: string) =>
    nodes
      ? assistantApi.nodes(place.org, workflowId!, typed)
      : assistantApi.mentions(place, workflowId, typed)

  const first = useQuery({
    queryKey: [...key, ''],
    queryFn: () => read(''),
    enabled: reads,
    staleTime: FRESH_MS,
  })
  const long = (first.data?.length ?? 0) >= ASSISTANT_MENTIONS_SHOWN
  const settled = useDebouncedValue(search, TYPING_MS)
  const found = useQuery({
    queryKey: [...key, settled],
    queryFn: () => read(settled),
    enabled: reads && long && settled !== '' && search !== '',
    staleTime: FRESH_MS,
    placeholderData: keepPreviousData,
  })

  if (!ask) return []
  if (nodes && inEditor) {
    const { nodes: drawn, trigger } = useWorkflowStore.getState()
    return searchOptions(
      nodeOptions(
        drawn.map(({ data }) => data.irNode),
        trigger !== null,
      ),
      search,
    )
  }
  if (!reads) return []
  return searchOptions((search && long && found.data) || (first.data ?? []), search)
}

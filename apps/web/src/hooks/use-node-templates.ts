import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { TemplateResolver } from '@awaitstep/codegen'
import { isBuiltinNodeType } from '@awaitstep/ir'
import { useApiReady, useQueries } from '../contexts/api-client-context'
import { useNodeRegistry } from '../contexts/node-registry-context'

type TemplatesByNode = Record<string, Record<string, string>>

const NO_TEMPLATES: TemplatesByNode = {}

/**
 * The templates of the nodes in `nodeTypes` (the graph's), fetched only while
 * a preview that generates code is on screen (`enabled`). Built-in steps
 * generate from their own data; any other node would otherwise preview as an
 * empty call. No other node's code is fetched.
 */
export function useNodeTemplates(
  nodeTypes: Iterable<string> = [],
  { enabled = true }: { enabled?: boolean } = {},
): TemplateResolver {
  const { workflowId, registry } = useNodeRegistry()
  const queries = useQueries()
  const ready = useApiReady()
  const typeList = [...new Set(nodeTypes)].filter((type) => !isBuiltinNodeType(type)).sort()
  // A stable key: the same placed types give the same string across renders.
  const typesKey = typeList.join(',')
  const types = useMemo(() => (typesKey ? typesKey.split(',') : []), [typesKey])
  const { data: templates = NO_TEMPLATES } = useQuery({
    ...queries.itemPage.nodeTemplates(workflowId ?? '', types),
    enabled: enabled && ready && !!workflowId && types.length > 0,
  })

  return useMemo<TemplateResolver>(
    () => ({
      getTemplate(nodeType: string, provider?: string): string | undefined {
        if (!Object.hasOwn(templates, nodeType)) return undefined
        const byProvider = templates[nodeType]!
        if (!provider) return Object.values(byProvider)[0]
        return Object.hasOwn(byProvider, provider) ? byProvider[provider] : undefined
      },
      // The preview generates what a deploy would: the node.json retries and timeout.
      getRuntime: (nodeType: string) => registry?.get(nodeType)?.runtime,
      // And only the fields that show: a hidden field is not handed to the template.
      getConfigSchema: (nodeType: string) => registry?.get(nodeType)?.configSchema,
    }),
    [templates, registry],
  )
}

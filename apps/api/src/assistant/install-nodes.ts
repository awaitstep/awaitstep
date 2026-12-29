import { z } from 'zod'
import { isOrgAdmin } from '@awaitstep/ir'
import type { DatabaseAdapter } from '@awaitstep/db'
import type { AssistantCaller } from '../lib/assistant-call.js'
import { parseOrgRole } from '../lib/org-role.js'
import { apiPath, defineTool, jsonResult, type CallApi } from '../mcp/tools/tool.js'
import type { Facts } from './facts.js'

/** As many as one person may install in a minute. */
const NODES_MAX = 10

export interface InstallAnswer {
  installed: string[]
  failed: { nodeId: string; error: string }[]
}

export const installNodes = defineTool({
  name: 'install_nodes',
  description:
    'Install marketplace nodes for the whole organization. Name every node you need that list_nodes does not have in one call, by the ids in read_skill_file awaitstep-workflows references/registry-nodes.md. The person sees an “Install” button; nothing is installed until they press it. Only for organization owners and admins: for anyone else it answers who can.',
  input: {
    nodeIds: z
      .array(
        z
          .string()
          .max(100)
          .regex(/^[a-z][a-z0-9_-]*$/),
      )
      .min(1)
      .max(NODES_MAX)
      .describe('The marketplace nodes’ ids, e.g. ["slack", "telegram"]'),
  },
  effect: 'write',
  async run({ nodeIds }, { callApi }) {
    const answer: InstallAnswer = { installed: [], failed: [] }
    // One by one: each fetches its code from the registry.
    for (const nodeId of nodeIds) {
      const res = await callApi('/api/marketplace/install', { method: 'POST', body: { nodeId } })
      // Installed by someone else since the card was shown.
      if (res.ok || res.status === 409) answer.installed.push(nodeId)
      else answer.failed.push({ nodeId, error: await errorOf(res) })
    }
    return jsonResult(answer)
  },
})

async function errorOf(res: Response): Promise<string> {
  const { error } = (await res.json().catch(() => ({}))) as { error?: unknown }
  return typeof error === 'string' && error ? error : 'It didn’t work.'
}

/** What an install's card says: the nodes that aren't installed yet, by name, and for whom. */
export async function installFacts(
  db: DatabaseAdapter,
  caller: Pick<AssistantCaller, 'userId' | 'organizationId'>,
  asked: readonly string[],
  ownerName: () => Promise<string | null>,
  callApi: CallApi,
): Promise<Facts> {
  const organization = await db.getOrganizationIfMember(caller.userId, {
    id: caller.organizationId,
  })
  if (!organization) return { refused: 'Not found' }
  if (!isOrgAdmin(parseOrgRole(organization.role))) {
    const owner = await ownerName()
    return {
      refused: `Only organization owners and admins can install nodes. ${owner ?? 'An owner'} can do it.`,
    }
  }
  const nodes: { id: string; name: string }[] = []
  for (const id of new Set(asked)) {
    const res = await callApi(apiPath('/api/marketplace/:nodeId', { nodeId: id }, {}))
    if (res.status === 404) return { refused: `There is no marketplace node ${id}.` }
    if (!res.ok) return { refused: await errorOf(res) }
    const { name, installed } = (await res.json()) as { name: string; installed: boolean }
    if (!installed) nodes.push({ id, name })
  }
  if (nodes.length === 0) return { refused: 'They are installed already: get_node reads each.' }
  return {
    facts: { name: organization.name, isFunction: false, nodes },
    input: { nodeIds: nodes.map(({ id }) => id) },
  }
}

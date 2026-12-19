import { defineTool, jsonResult } from './tool.js'

/** What the connection may reach: read from the grant the request already carries. */
export const whoami = defineTool({
  name: 'whoami',
  description:
    'What this connection may reach: its level (organization, project or workspace), the project and workspace ids, its permissions and when it expires.',
  input: {},
  readOnly: true,
  async run(_args, { grant }) {
    return jsonResult({
      name: grant.name,
      level: grant.level,
      permissions: grant.permissions,
      projectIds: grant.projectScopes,
      workspaceIds: grant.workspaceScopes,
      expiresAt: grant.expiresAt,
    })
  },
})

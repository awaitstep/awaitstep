import { apiPath, apiResult, defineTool, idInput, jsonResult } from './tool.js'

/** What the connection may reach: read from the grant the request already carries. */
export const whoami = defineTool({
  name: 'whoami',
  description:
    'What this connection may reach: its level (organization, project or workspace), the project and workspace ids, its permissions and when it expires.',
  input: {},
  effect: 'read',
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

/** Why an organization-level connection lists no places: workflow work happens below it. */
export const ORG_GRANT_PLACES =
  'This connection is at the organization level, which does no workflow work. Connect the app again at a project or workspace to build, deploy or run.'

/**
 * The places by name: the grant's own scope, read whatever its permissions.
 * An organization grant reaches no workflow (`ORG_KEY_ON_PROJECT`), so it is
 * told so rather than sent to projects it cannot work in.
 */
export const listPlaces = defineTool({
  name: 'list_places',
  description:
    'The projects and workspaces this connection reaches, with their names. Pass a projectId or workspaceId from here to other tools when there is more than one.',
  input: {},
  effect: 'read',
  async run(_args, { grant, places }) {
    if (grant.level === 'organization') return jsonResult({ places: [], note: ORG_GRANT_PLACES })
    return jsonResult({ places: await places() })
  },
})

/** A project's workspaces, as the person the grant acts as may open them. */
export const listWorkspaces = defineTool({
  name: 'list_workspaces',
  description:
    'The workspaces in a project this connection reaches, by name: where create_workflow can put a workflow. A workspace connection gets its own from list_places.',
  input: { projectId: idInput('Project id from list_places') },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(await callApi(apiPath('/api/workspaces', {}, args)))
  },
})

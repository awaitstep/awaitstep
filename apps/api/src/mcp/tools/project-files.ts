import { MAX_PROJECT_FILE_BYTES } from '@awaitstep/ir'
import { z } from 'zod'
import { baseHashInput, deleted, filePathInput, fileUrl, writeOnlyIf } from './file-path.js'
import { apiPath, apiResult, defineTool, idInput, placeInput } from './tool.js'

const workflowId = idInput('Workflow id')
const filePath = filePathInput('Path inside the project, e.g. handlers/fetch.ts')
const baseHash = baseHashInput('read_project_file')

/** `/api/workflows/:id/files/<path>`, with the place. */
function filePathUrl(
  id: string,
  path: string,
  place: { projectId?: string; workspaceId?: string },
) {
  return fileUrl('/api/workflows/:id/files', { id }, path, place)
}

export const listProjectFiles = defineTool({
  name: 'list_project_files',
  description:
    'List the files a workflow or Function keeps beside its graph (its entry handlers, its own modules, package.json), each with its hash, and the rules for writing one: the paths that are generated and can’t be written, how files import each other, and the limits. A step’s code is not a file: it is in the graph (get_workflow_graph).',
  input: { id: workflowId, ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(await callApi(apiPath('/api/workflows/:id/project', { id: args.id }, args)))
  },
})

export const readProjectFile = defineTool({
  name: 'read_project_file',
  description:
    'Read one of a workflow’s project files, with its hash: pass that hash to write_project_file or delete_project_file to change it.',
  input: { id: workflowId, path: filePath, ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(await callApi(filePathUrl(args.id, args.path, args)))
  },
})

export const writeProjectFile = defineTool({
  name: 'write_project_file',
  description:
    'Write one of a workflow’s project files. To change a file, pass the hash read_project_file gave; without one, only a new file is written. A 409 means it changed since you read it: read it again. A 422 says which rule refused it (list_project_files gives the rules). The change is the workflow’s at once, with no save: the next check, test and deploy of its newest version use it, so check_workflow after. What is live changes only on a deploy. Once a group of changes is whole, commit_project_files.',
  input: {
    id: workflowId,
    path: filePath,
    ...placeInput,
    source: z.string().max(MAX_PROJECT_FILE_BYTES),
    baseHash: baseHash.optional(),
  },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    // Never a blind overwrite: someone may have changed it in the dashboard.
    return apiResult(
      await callApi(filePathUrl(args.id, args.path, args), {
        method: 'PUT',
        body: { source: args.source },
        headers: writeOnlyIf(args.baseHash),
      }),
    )
  },
})

export const deleteProjectFile = defineTool({
  name: 'delete_project_file',
  description:
    'Delete one of a workflow’s project files. Pass the hash read_project_file gave; a 409 means it changed since. It is gone at once, with no save: check_workflow after, then commit_project_files.',
  input: { id: workflowId, path: filePath, ...placeInput, baseHash },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    return deleted(
      await callApi(filePathUrl(args.id, args.path, args), {
        method: 'DELETE',
        headers: { 'if-match': `"${args.baseHash}"` },
      }),
    )
  },
})

export const commitProjectFiles = defineTool({
  name: 'commit_project_files',
  description:
    'Keep the workflow’s project files, as they are now, in its newest version: file writes and deletes land at once, but only this (or a save_workflow) puts them in the version, which is what history, a rollback and a deploy of that version use. deploy_workflow with no versionId does this first. Call it once a group of file changes is whole and check_workflow passes. The graph does not change. A newest version that was deployed is kept and a new one made. A 404 means the workflow has no version yet: save_workflow first.',
  input: { id: workflowId, ...placeInput },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    return apiResult(
      await callApi(apiPath('/api/workflows/:id/versions/commit', { id: args.id }, args), {
        method: 'POST',
      }),
    )
  },
})

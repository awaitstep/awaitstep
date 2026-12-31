import { WORKSPACE_COLOURS, type LocalCanvasWorkflow, type WorkspaceColour } from '@awaitstep/ir'

/** A workspace folder of a project, with a colour given by its place in the project. */
export interface LocalWorkspace {
  name: string
  colour: WorkspaceColour
  workflows: LocalCanvasWorkflow[]
}

export interface LocalProject {
  name: string
  workspaces: LocalWorkspace[]
  workflows: number
}

export interface LocalOrganization {
  name: string
  projects: LocalProject[]
  workflows: number
}

/** Folders have no colour of their own: each gets one by its place in the list. */
export function colourAt(index: number): WorkspaceColour {
  return WORKSPACE_COLOURS[index % WORKSPACE_COLOURS.length]!
}

/**
 * The workflow folders as the folders hold them: `organization/project/workspace/workflow`.
 * A path with fewer folders keeps an empty name at the levels it lacks.
 */
export function localFolders(workflows: readonly LocalCanvasWorkflow[]): LocalOrganization[] {
  const organizations: LocalOrganization[] = []
  for (const workflow of workflows) {
    const parts = workflow.path.split('/')
    const [organizationName = '', projectName = '', workspaceName = ''] =
      parts.length >= 4 ? parts : ['', '', '']
    let organization = organizations.find((one) => one.name === organizationName)
    if (!organization) {
      organization = { name: organizationName, projects: [], workflows: 0 }
      organizations.push(organization)
    }
    let project = organization.projects.find((one) => one.name === projectName)
    if (!project) {
      project = { name: projectName, workspaces: [], workflows: 0 }
      organization.projects.push(project)
    }
    let workspace = project.workspaces.find((one) => one.name === workspaceName)
    if (!workspace) {
      const colour = colourAt(project.workspaces.length)
      workspace = { name: workspaceName, colour, workflows: [] }
      project.workspaces.push(workspace)
    }
    workspace.workflows.push(workflow)
    project.workflows += 1
    organization.workflows += 1
  }
  return organizations
}

/** "3 workflows", "1 project". */
export function counted(count: number, one: string): string {
  return `${count} ${count === 1 ? one : `${one}s`}`
}

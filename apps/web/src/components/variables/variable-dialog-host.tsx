import { useWorkspaceOptions } from '../../data/dashboard/pickers'
import { usePlace, useProjectPlace } from '../../data/dashboard/place'
import { PlaceRecheck } from '../navigation/scope-recheck'
import { VariableDialog, type VariableDialogMode } from './variable-dialog'
import type { PlaceChoices } from './parts/reach-picker'
import { projectVariableTarget, workspaceVariableTarget } from './variable-targets'

interface VariableDialogHostProps {
  org: string
  project: { slug: string; name: string }
  /** On workspace settings: the page's workspace, the only place the variable is saved. */
  workspace?: { slug: string; name: string }
  mode: VariableDialogMode
  onClose: () => void
}

/**
 * Mounted only while a variable dialog is open: loads what saving needs (who
 * may change the page's level, the project's workspaces) and opens the dialog
 * at the page's own level. On a project page "Applies to" chooses every
 * workspace or specific ones; on a workspace page there is nothing to choose.
 * Until the answer arrives nothing can be saved. It opens on the page of the
 * project or workspace it sets variables for, and reads the viewer's rights there.
 */
export function VariableDialogHost({
  org,
  project,
  workspace,
  mode,
  onClose,
}: VariableDialogHostProps) {
  // The page is on this project, and on the workspace when one is given: the
  // shell resolved both. A workspace admin may set their workspace's variables.
  const place = useProjectPlace({ org, project: project.slug })
  const here = usePlace()?.workspace
  const list = useWorkspaceOptions(org, project.slug, { enabled: workspace === undefined })

  const projectManages = place?.project.viewerCan.manageVariables.allowed ?? false
  const workspaceManages =
    workspace !== undefined &&
    place !== null &&
    here?.workspace.slug === workspace.slug &&
    here.viewerCan.manageVariables.allowed

  const target = workspace
    ? workspaceManages
      ? workspaceVariableTarget(project, workspace)
      : null
    : projectManages
      ? projectVariableTarget(project)
      : null
  const places: PlaceChoices | undefined = workspace
    ? undefined
    : { noun: 'workspace', options: list.data ?? [] }

  return (
    <>
      <PlaceRecheck />
      <VariableDialog org={org} mode={mode} target={target} places={places} onClose={onClose} />
    </>
  )
}

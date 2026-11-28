import { Download, LayoutTemplate, ListChecks, Variable } from 'lucide-react'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import type { TopBarMenuItem } from '../workflows/top-bar-menu'
import type { TopBarVersion } from '../workflows/unified-top-bar'

export const BLANK_DEPLOY_REASON = 'Add a step first'

export function canvasTopBarVersion(args: {
  isNew: boolean
  currentVersion: number
  olderVersion?: boolean
  /** Missing when the old version is not among the versions the page loaded. */
  readOnlyVersion?: number
  onBackToLatest: () => void
}): TopBarVersion {
  if (args.olderVersion) {
    return {
      kind: 'viewing',
      ...(args.readOnlyVersion !== undefined && { version: args.readOnlyVersion }),
      onBackToLatest: args.onBackToLatest,
    }
  }
  if (args.isNew || args.currentVersion === 0) return { kind: 'blank' }
  return { kind: 'current', version: args.currentVersion }
}

/** The panel a menu item opens, found once the menu has closed. */
export function panelElement(id: 'templates') {
  return () => document.querySelector<HTMLElement>(`[data-panel="${id}"]`)
}

interface CanvasMenuArgs {
  readOnly: boolean
  isMac: boolean
  nodeCount: number
  onOpenEnvVars: () => void
  /** Nothing is stored yet, so there is no workflow for the variables to belong to. */
  isNew: boolean
  onOpenTemplatePicker?: () => void
  onExport?: () => void
  onCheck: () => void
}

/** The canvas's ⋮ menu, in groups: setup, export, checks. */
export function canvasMenuGroups(args: CanvasMenuArgs): TopBarMenuItem[][] {
  const { readOnly, isMac } = args

  // Variables belong to the workflow, so a Viewer can look and an older version still has them.
  const envVars: TopBarMenuItem = {
    id: 'env-vars',
    label: 'Environment variables…',
    icon: Variable,
    onSelect: args.onOpenEnvVars,
    shortcut: formatShortcut(IDE_SHORTCUTS.envVars, isMac),
    disabled: args.isNew,
    ...(args.isNew && { hint: 'Save the workflow first' }),
    // A dialog that takes focus and hands it back to ⋮ itself.
    takesFocus: true,
  }

  const setup: TopBarMenuItem[] = readOnly
    ? [envVars]
    : [
        envVars,
        ...(args.onOpenTemplatePicker
          ? [
              {
                id: 'templates',
                label: 'Templates',
                icon: LayoutTemplate,
                onSelect: args.onOpenTemplatePicker,
                // With steps it asks first, in a dialog that takes focus; without, the picker opens.
                ...(args.nodeCount > 0
                  ? { takesFocus: true }
                  : { focusTarget: panelElement('templates') }),
              },
            ]
          : []),
      ]

  const exporting: TopBarMenuItem[] = args.onExport
    ? [{ id: 'export', label: 'Export', icon: Download, onSelect: args.onExport }]
    : []

  const checks: TopBarMenuItem[] = readOnly
    ? []
    : [{ id: 'check', label: 'Check workflow', icon: ListChecks, onSelect: args.onCheck }]

  return [setup, exporting, checks]
}

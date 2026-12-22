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

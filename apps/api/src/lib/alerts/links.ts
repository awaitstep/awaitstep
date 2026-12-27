import type { AlertLinks, PlaceSlugs } from './types.js'

const NOWHERE: AlertLinks = {
  run: () => undefined,
  runs: () => undefined,
  keys: () => undefined,
  connections: () => undefined,
  notifications: () => undefined,
  auditLog: () => undefined,
}

/** Links on the web app's origin; none without one, as they would lead nowhere. */
export function alertLinks(webUrl: string | undefined): AlertLinks {
  if (!webUrl) return NOWHERE
  const base = webUrl.replace(/\/$/, '')
  const to = (...parts: string[]) => `${base}/${parts.map(encodeURIComponent).join('/')}`
  const place = ({ orgSlug, projectSlug, workspaceSlug }: PlaceSlugs) => [
    orgSlug,
    ...(projectSlug ? [projectSlug, ...(workspaceSlug ? [workspaceSlug] : [])] : []),
  ]
  return {
    run: (at, workflowId, runId) => to(...place(at), 'workflows', workflowId, 'runs', runId),
    runs: (at, workflowId) => to(...place(at), 'workflows', workflowId, 'runs'),
    keys: (at) =>
      at.projectSlug && at.workspaceSlug
        ? `${to(...place(at), 'settings')}?tab=keys`
        : to(...place(at), 'api-keys'),
    connections: ({ orgSlug, projectSlug }) =>
      to(...place({ orgSlug, projectSlug }), 'connections'),
    notifications: (orgSlug) => to(orgSlug, 'settings', 'notifications'),
    auditLog: (orgSlug) => to(orgSlug, 'audit'),
  }
}

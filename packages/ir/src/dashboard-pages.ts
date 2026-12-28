/** An org's own pages, each straight under it: `/{org}/{page}`. */
export const ORG_PAGES = [
  'projects',
  'assistant',
  'resources',
  'audit',
  'connections',
  'api-keys',
  'inbox',
  'whats-new',
  // Drawn by an extension's `org.integrations` (Cloud's); not found without one.
  'integrations',
] as const
export type OrgPage = (typeof ORG_PAGES)[number]

/** Org Settings' sections, tabs on one page (boards `OrgGeneral`/`OrgMembers`), General first. */
export const ORG_SETTINGS_PAGES = ['general', 'members', 'notifications', 'assistant'] as const
export type OrgSettingsPage = (typeof ORG_SETTINGS_PAGES)[number]

import { describe, expect, it } from 'vitest'
import { folderName, workflowFolders, workspaceFolders } from '../folders.js'
import type { ReachPlace, WorkflowRow } from '../instance.js'

const place = (
  over: Partial<ReachPlace> & Pick<ReachPlace, 'kind' | 'id' | 'slug'>,
): ReachPlace => ({
  name: over.slug,
  projectId: null,
  projectSlug: null,
  ...over,
})
const workflow = (id: string, name: string): WorkflowRow => ({
  id,
  name,
  kind: 'workflow',
  workspaceId: 'w1',
  updatedAt: '',
})

describe('folders', () => {
  it.each([
    ['Order paid', 'order-paid'],
    ['  Übersicht: Q4 / EU  ', 'ubersicht-q4-eu'],
    ['../../etc', 'etc'],
    ['日本', 'workflow'],
  ])('names the folder of %j %j', (name, folder) => {
    expect(folderName(name)).toBe(folder)
  })

  it('lays out a project’s workspaces and a workspace given on its own under the organization', () => {
    const folders = workspaceFolders(
      [
        place({ kind: 'organization', id: 'o1', slug: 'acme' }),
        place({
          kind: 'project',
          id: 'p1',
          slug: 'billing',
          projectId: 'p1',
          projectSlug: 'billing',
        }),
        place({ kind: 'workspace', id: 'w9', slug: 'eu', projectId: 'p2', projectSlug: 'sales' }),
      ],
      new Map([['p1', [{ id: 'w1', name: 'Default', slug: 'default' }]]]),
    )
    expect(folders.map((folder) => folder.path)).toEqual(['acme/billing/default', 'acme/sales/eu'])
  })

  it('keeps a renamed workflow in its folder and tells same-named ones apart', () => {
    const folders = workflowFolders(
      [
        workflow('aaa111zz', 'Order paid (renamed)'),
        workflow('Bbb-222x', 'Report'),
        workflow('ccc333yy', 'Report'),
      ],
      new Map([['aaa111zz', 'order-paid']]),
    )
    expect(Object.fromEntries(folders)).toEqual({
      aaa111zz: 'order-paid',
      'Bbb-222x': 'report',
      ccc333yy: 'report-ccc333',
    })
  })
})

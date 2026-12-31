import { describe, expect, it } from 'vitest'
import type { ReachPlace } from '../instance.js'
import {
  pickedPlaces,
  projectChoices,
  readNames,
  readPick,
  withProjects,
} from '../projects-pick.js'

const place = (
  kind: ReachPlace['kind'],
  slug: string,
  projectSlug: string | null = null,
): ReachPlace => ({
  kind,
  id: `${kind}-${slug}`,
  name: slug.toUpperCase(),
  slug,
  projectId: null,
  projectSlug,
})

const places = [
  place('organization', 'acme'),
  place('project', 'support'),
  place('project', 'billing'),
  place('workspace', 'eu', 'growth'),
]
const choices = projectChoices(places)

describe('picking the projects a repository works with', () => {
  it('lists each project once, also one reached only through a workspace', () => {
    expect(choices.map((choice) => choice.path)).toEqual([
      'acme/billing',
      'acme/growth',
      'acme/support',
    ])
  })

  it.each([
    ['1 3', ['acme/billing', 'acme/support']],
    ['3,1', ['acme/billing', 'acme/support']],
    ['2-3', ['acme/growth', 'acme/support']],
  ])('reads %s as numbers of the list', (answer, paths) => {
    expect(readPick(answer, choices)).toEqual({ kind: 'picked', paths })
  })

  it.each(['0', '4', '2-1', 'billing', '1;2'])('asks again for %s', (answer) => {
    expect(readPick(answer, choices).kind).toBe('unreadable')
  })

  it('keeps the earlier pick on Enter, and takes every project on "all"', () => {
    expect(readPick('  ', choices)).toEqual({ kind: 'kept' })
    expect(readPick('ALL', choices)).toEqual({ kind: 'all' })
  })

  it('pulls from the picked projects alone, workspaces included', () => {
    const slugs = (picked?: string[]) =>
      pickedPlaces(places, picked).map((one) => `${one.kind}:${one.slug}`)
    expect(slugs(['acme/billing', 'acme/growth'])).toEqual([
      'organization:acme',
      'project:billing',
      'workspace:eu',
    ])
    expect(slugs()).toHaveLength(4)
    // Another organization's project of the same name is not this one.
    expect(slugs(['other/billing'])).toEqual(['organization:acme'])
  })

  it('writes the pick into the config and leaves the other settings alone', () => {
    const text = '{"instance":"https://flows.example.com","dir":"flows","projects":["acme/x"]}'
    expect(JSON.parse(withProjects(text, ['acme/billing']))).toEqual({
      instance: 'https://flows.example.com',
      dir: 'flows',
      projects: ['acme/billing'],
    })
    expect(JSON.parse(withProjects(text, undefined))).toEqual({
      instance: 'https://flows.example.com',
      dir: 'flows',
    })
  })

  it('refuses an answer that names no number, rather than saving an empty list', () => {
    expect(readPick(',', choices)).toMatchObject({ kind: 'unreadable' })
  })

  it('takes projects named on the command line, and names the ones out of reach', () => {
    expect(readNames(['acme/support', 'acme/billing'], choices)).toEqual({
      paths: ['acme/billing', 'acme/support'],
    })
    expect(readNames(['acme/billing', 'other/billing', 'support'], choices)).toEqual({
      unknown: ['other/billing', 'support'],
    })
  })
})

import type { HomeProjectCard } from '../../../../../data/dashboard/api/pickers'

type Face = HomeProjectCard['people']['first'][number]

// Canvas sample data for the Main board's project cards. Times are relative
// to when the module loads, so "5 minutes ago" stays 5 minutes ago.

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString()
}

function person(id: string, name: string): Face {
  return { id, name, image: null }
}

const AMA = person('ama', 'Ama Mensah')
const DANIEL = person('daniel', 'Daniel Kim')
const LENA = person('lena', 'Lena Ortiz')
const PRIYA = person('priya', 'Priya Shah')
const TOM = person('tom', 'Tom Becker')
const JONAS = person('jonas', 'Jonas Ruiz')

function project(
  id: string,
  name: string,
  description: string,
  people: Face[],
  rest: Pick<HomeProjectCard, 'workspaces' | 'workflows' | 'failing' | 'lastRunAt' | 'current'>,
): HomeProjectCard {
  return {
    id,
    name,
    slug: id,
    description,
    initial: name.charAt(0),
    people: { count: people.length, first: people.slice(0, 3) },
    ...rest,
  }
}

export const PROJECT_101 = project(
  'project-101',
  'Project 101',
  'Sales and IT automations',
  [AMA, DANIEL, LENA, PRIYA, TOM, JONAS],
  {
    workspaces: [
      { id: 'sales', name: 'Sales', colour: 'green' },
      { id: 'it', name: 'IT', colour: 'blue' },
      { id: 'support', name: 'Support', colour: 'amber' },
    ],
    workflows: 8,
    failing: 1,
    lastRunAt: minutesAgo(5),
    current: true,
  },
)

export const MARKETING_SITE = project(
  'marketing-site',
  'Marketing Site',
  'Forms, newsletters, CMS hooks',
  [AMA, LENA, JONAS],
  {
    workspaces: [{ id: 'm-default', name: 'Default', colour: 'amber' }],
    workflows: 4,
    failing: 0,
    lastRunAt: minutesAgo(180),
    current: false,
  },
)

export const NEW_PROJECT = project('billing', 'Billing', 'Invoices and dunning', [AMA], {
  workspaces: [{ id: 'b-default', name: 'Default', colour: 'green' }],
  workflows: 0,
  failing: 0,
  lastRunAt: null,
  current: false,
})

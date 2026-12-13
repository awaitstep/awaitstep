import type { WorkspaceCardRow } from '../../../../../data/dashboard/api/pickers'

type Face = WorkspaceCardRow['people']['first'][number]

// Canvas sample data for the ProjectOverview board's workspace cards. Times are
// relative to when the module loads.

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

function workspace(
  id: string,
  name: string,
  colour: WorkspaceCardRow['colour'],
  description: string,
  people: Face[],
  counts: WorkspaceCardRow['counts'],
): WorkspaceCardRow {
  return {
    id,
    slug: id,
    name,
    initial: name.charAt(0),
    description,
    colour,
    people: { count: people.length, first: people.slice(0, 3) },
    createdAt: minutesAgo(60 * 24 * 60),
    createdByName: AMA.name,
    counts,
  }
}

export const SALES = workspace(
  'sales',
  'Sales',
  'green',
  'Lead handling and pipeline reports',
  [AMA, DANIEL, PRIYA, TOM],
  {
    workflows: 4,
    functions: 2,
    sharedOut: 1,
    failing: 1,
    lastRunAt: minutesAgo(5),
  },
)

export const IT = workspace(
  'it',
  'IT',
  'blue',
  'Accounts, alerts and provisioning',
  [AMA, LENA, TOM],
  {
    workflows: 4,
    functions: 1,
    sharedOut: 2,
    failing: 0,
    lastRunAt: minutesAgo(60),
  },
)

export const SUPPORT = workspace(
  'support',
  'Support',
  'amber',
  'Created today by Ama Mensah',
  [AMA, TOM],
  {
    workflows: 0,
    functions: 0,
    sharedOut: 0,
    failing: 0,
    lastRunAt: null,
  },
)

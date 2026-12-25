import type { AccountRemoval } from '@awaitstep/ir'
import { plural } from '../../lib/plural'
import { timeAgoOrDay } from '../../lib/time'
import type {
  AddableAccount,
  ProjectAccount,
  ProjectAccountCounts,
} from '../../types/dashboard/project-connections'

// The sentences on a project's Connections page (boards `ProjectAccounts`,
// `AttachConnection`, `ProjectAccountsEmpty`).

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']

function counted(n: number): string {
  return NUMBER_WORDS[n] ?? String(n)
}

/** "Two available, one it owns, one no longer available"; "None yet" with none. */
export function accountsCaption(
  totals: Pick<ProjectAccountCounts, 'available' | 'owned' | 'gone'>,
): string {
  const counts = [
    [totals.available, 'available'],
    [totals.owned, 'it owns'],
    [totals.gone, 'no longer available'],
  ] as const
  const said = counts.filter(([n]) => n > 0)
  if (said.length === 0) return 'None yet'
  return said
    .map(([n, text], i) => `${i === 0 ? counted(n) : counted(n).toLowerCase()} ${text}`)
    .join(', ')
}

/** "Cloudflare account ••••7f2a · added by Ama Mensah". */
export function accountMeta(
  connection: Pick<ProjectAccount, 'accountSuffix' | 'createdByName'>,
): string {
  const account = connection.accountSuffix
    ? `Cloudflare account ••••${connection.accountSuffix}`
    : 'Cloudflare account'
  return connection.createdByName ? `${account} · added by ${connection.createdByName}` : account
}

/** The scope chip: "Shared by Acme Inc" or "This project only". */
export function scopeLabel(connection: Pick<ProjectAccount, 'scope'>, orgName: string): string {
  return connection.scope === 'project' ? 'This project only' : `Shared by ${orgName}`
}

/** "Deployed from Sales and IT"; "Not deployed from any workspace yet". */
export function deployedFromText(names: string[]): string {
  if (names.length === 0) return 'Not deployed from any workspace yet'
  const list =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return `Deployed from ${list}`
}

/** "18 deployments · last 22m ago"; "No deployments yet". */
export function usageText(
  deployments: ProjectAccount['deployments'],
  now: Date = new Date(),
): string {
  if (deployments.count === 0 || !deployments.lastAt) return 'No deployments yet'
  return `${plural(deployments.count, 'deployment')} · last ${timeAgoOrDay(deployments.lastAt, now)}`
}

/** Add connection's line above its list (23b). */
export function availableNote(accounts: Pick<AddableAccount, 'state'>[], orgName: string): string {
  if (accounts.length === 0) return `${orgName} has no shared accounts yet.`
  const restricted = accounts.filter((a) => a.state === 'restricted').length
  const lead = `${plural(accounts.length, 'account')} in ${orgName}.`
  if (restricted === 0) return lead
  return `${lead} ${restricted === 1 ? 'One is' : `${counted(restricted)} are`} restricted to other projects.`
}

/** A restricted account's line: "Restricted to Data Platform", or to unnamed projects. */
export function restrictedText(account: Pick<AddableAccount, 'restrictedTo'>): string {
  const [first, ...rest] = account.restrictedTo
  if (!first) return 'Restricted to other projects'
  return rest.length === 0
    ? `Restricted to ${first}`
    : `Restricted to ${first} and ${plural(rest.length, 'other')}`
}

/** The confirm's body when an account is removed: what changes (D-PC-6). */
export function removeText(
  connection: Pick<ProjectAccount, 'name' | 'scope' | 'isDefault'>,
  removal: AccountRemoval | undefined,
  projectName: string,
): string {
  const workspacesUsing = removal?.workspaces ?? []
  const what =
    connection.scope === 'project'
      ? `${connection.name} belongs to ${projectName}, so removing it deletes it.`
      : `${connection.name} stays in the organization; ${projectName} stops deploying to it.`
  const workspaces =
    workspacesUsing.length > 0
      ? ` ${deployedFromList(workspacesUsing)} ${workspacesUsing.length === 1 ? 'goes' : 'go'} back to the project default.`
      : ''
  const fallback = connection.isDefault
    ? ' It’s the default: until you pick another, Deploy asks which account to use.'
    : ''
  const running = removal?.live.count === 0 ? ' Nothing is live on it.' : ''
  return `${what}${workspaces}${fallback}${running}`
}

/** Said when what is live on the account couldn't be read, so a removal is not confirmed blind. */
export const REMOVAL_UNCHECKED =
  'Couldn’t check what is live on it. Any that are can’t be run or managed from AwaitStep after this.'

/** What removing it means for the workflows live on it, said before their names. */
export function liveOnRemovedText(scope: ProjectAccount['scope'], count: number): string {
  if (scope === 'project') {
    return `${count === 1 ? '1 workflow or function is' : `${count} workflows or functions are`} live on it. Take ${count === 1 ? 'it' : 'them'} down first:`
  }
  return count === 1
    ? '1 workflow or function is live on it. It keeps running, but you can’t run it or manage its runs from AwaitStep:'
    : `${count} workflows or functions are live on it. They keep running, but you can’t run them or manage their runs from AwaitStep:`
}

function deployedFromList(names: string[]): string {
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

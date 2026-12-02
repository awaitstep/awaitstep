import type { AccountProfile } from '@awaitstep/ir'
import { initialOf, initialsOf } from '../../../lib/initials'
import type { Account } from '../../../types/dashboard/account'

// `GET /account/page/*` → Your account's pages. The API decided every rule (only
// owner, delete blocked, which providers are listed); this adds initials.

export function toAccount(row: AccountProfile): Account {
  const { person } = row
  return {
    person: {
      id: person.id,
      name: person.name,
      email: person.email,
      initials: initialsOf(person.name, person.email),
      image: person.image,
    },
    emailVerified: person.emailVerified,
    orgs: row.orgs.map((org) => ({ ...org, initial: initialOf(org.name) })),
    deleteBlockedReason: row.deleteBlockedReason,
  }
}

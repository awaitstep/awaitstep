import type { Person } from '../../../types/dashboard/session'
import { PersonAvatar } from '../../ui/avatar-stack'

/** The Person column: avatar, name and, when the viewer may read it, the email. */
export function PersonCell({ person, you }: { person: Person; you: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <PersonAvatar person={person} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-semibold text-foreground">
          {person.name}
          {you && ' (you)'}
        </span>
        <span className="truncate text-2xs text-muted-foreground">{person.email}</span>
      </span>
    </span>
  )
}

import { useId } from 'react'
import { format } from 'date-fns'
import { Badge, type BadgeProps } from '../../ui/badge'
import { ShellLink } from '../../ui/shell-link'
import type { Release, ReleaseTag } from '../../../types/dashboard/inbox'

const TAG_LOOK: Record<ReleaseTag, { label: string; variant: BadgeProps['variant'] }> = {
  new: { label: 'New', variant: 'success' },
  improved: { label: 'Improved', variant: 'info' },
  fixed: { label: 'Fixed', variant: 'neutral' },
}

interface ReleaseNoteProps {
  release: Release
}

/** One entry in What's new. */
export function ReleaseNote({ release }: ReleaseNoteProps) {
  const titleId = useId()
  const tag = TAG_LOOK[release.tag]
  return (
    <article aria-labelledby={titleId} className="flex flex-col gap-2 px-6 py-5">
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant={tag.variant}>{tag.label}</Badge>
        <time dateTime={release.date} className="text-2xs text-muted-foreground">
          {format(new Date(release.date), 'd MMM yyyy')}
        </time>
        {release.fresh && (
          <span className="text-2xs font-medium text-status-success">New to you</span>
        )}
      </span>
      <h3 id={titleId} className="text-sm font-semibold text-foreground">
        {release.title}
      </h3>
      {release.image && (
        <img
          src={release.image.src}
          alt={release.image.alt}
          width={1600}
          height={1000}
          loading="lazy"
          decoding="async"
          className="h-auto w-full rounded-md border border-border bg-muted"
        />
      )}
      <p className="text-sm leading-relaxed text-muted-foreground">{release.body}</p>
      {release.highlights && (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-muted-foreground marker:text-border">
          {release.highlights.map((point, index) => (
            <li key={`${index}-${point}`}>{point}</li>
          ))}
        </ul>
      )}
      {release.link && (
        <ShellLink
          href={release.link.href}
          className="flex w-fit items-center gap-1 text-xs font-medium text-status-success "
        >
          {release.link.label}
        </ShellLink>
      )}
    </article>
  )
}

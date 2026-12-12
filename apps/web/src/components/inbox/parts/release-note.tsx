import { useId } from 'react'
import type { ReleaseHighlight } from '@awaitstep/ir'
import { cn } from '../../../lib/utils'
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

function Highlights({ points }: { points: ReleaseHighlight[] }) {
  return (
    <ul className="flex flex-col gap-1.5 text-sm leading-relaxed text-muted-foreground">
      {points.map((point, index) => (
        <li key={`${index}-${point.text}`} className="flex gap-2">
          <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-border" />
          <span>
            {point.lead && <span className="font-medium text-foreground">{point.lead} </span>}
            {point.text}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** One entry in What's new, laid out by its kind: launch, feature or short. Its month heads the group. */
export function ReleaseNote({ release }: ReleaseNoteProps) {
  const titleId = useId()
  const tag = TAG_LOOK[release.tag]
  const short = release.kind === 'short'
  return (
    <article
      aria-labelledby={titleId}
      className={cn('flex flex-col px-6', short ? 'gap-1 py-3.5' : 'gap-2.5 py-5')}
    >
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant={tag.variant}>{tag.label}</Badge>
        {release.fresh && (
          <span className="text-2xs font-medium text-status-success">New to you</span>
        )}
      </span>
      <h4
        id={titleId}
        className={cn(
          'font-semibold text-foreground',
          release.kind === 'launch' ? 'text-base' : 'text-sm',
        )}
      >
        {release.title}
      </h4>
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
      {release.highlights && <Highlights points={release.highlights} />}
      {release.link && (
        <ShellLink
          href={release.link.href}
          className="flex w-fit items-center gap-1 text-xs font-medium text-status-success"
        >
          {release.link.label}
        </ShellLink>
      )}
    </article>
  )
}

import { useId, useState } from 'react'
import { Info, LockKeyhole, RefreshCw, SquareTerminal } from 'lucide-react'
import type { KeyPermissions } from '../../types/dashboard/api-keys'
import type { OrgListing } from '../../types/dashboard/session'
import Logo from '../icons/logo'
import { Banner } from '../ui/banner'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { countGrants, presetPermissions } from '../keys/parts/key-permissions'
import {
  GRANT_DAYS,
  PRESET_TITLE,
  describeExisting,
  formatDay,
  isCapped,
  permissionCount,
  permissionsFor,
  presetChoices,
  reachLine,
  type PresetChoice,
} from './consent-choice'
import type { GrantSummary } from './consent-outcome'
import { ConsentPlacePicker } from './consent-place-picker'
import { ConsentPresets } from './consent-presets'
import type { ConsentPage, ConsentPlace, GrantChoice } from './grant-request'

interface ConsentFormProps {
  app: string
  returnHost: string | null
  org: OrgListing
  orgs: OrgListing[]
  onOrgChange: (slug: string) => void
  page: ConsentPage
  /** Places they can give access to; the caller shows another view when there are none. */
  start: ConsentPlace
  busy: boolean
  failure: string | null
  onAllow: (choice: GrantChoice, summary: GrantSummary) => void
  onDeny: () => void
}

/**
 * "<app> wants access to AwaitStep": where it works, what it may do there
 * (never above the person's own role), Deny and Allow.
 */
export function ConsentForm({
  app,
  returnHost,
  org,
  orgs,
  onOrgChange,
  page,
  start,
  busy,
  failure,
  onAllow,
  onDeny,
}: ConsentFormProps) {
  const whereId = useId()
  const [place, setPlace] = useState<ConsentPlace>(start)
  const [choice, setChoice] = useState<PresetChoice>('read')
  const [custom, setCustom] = useState<KeyPermissions>(() =>
    permissionsFor(start, 'read', presetPermissions(start.level, 'read')),
  )
  const permissions = permissionsFor(place, choice, custom)
  const count = countGrants(place.level, permissions)
  const blocked = count === 0
  const reach = reachLine(place)
  const existing = page.existing && describeExisting(page.existing)
  const revokeIn = keysPageOf(org.slug, place)

  function handlePick(next: ConsentPlace) {
    setPlace(next)
    // A preset the new level doesn't offer (Deploy & run at the organization) falls back to Read only.
    const kept = presetChoices(next).includes(choice) ? choice : 'read'
    setChoice(kept)
    setCustom(permissionsFor(next, 'read', presetPermissions(next.level, 'read')))
  }
  function handleChoice(next: PresetChoice) {
    if (next === 'custom') setCustom(permissions)
    setChoice(next)
  }
  function handleAllow() {
    if (blocked) return
    onAllow(
      {
        org: org.slug,
        level: place.level,
        projectId: place.projectId,
        workspaceId: place.workspaceId,
        permissions,
      },
      {
        where: whereOf(org.name, place),
        can: choice === 'custom' ? permissionCount(count) : PRESET_TITLE[choice],
        until: formatDay(new Date(Date.now() + GRANT_DAYS * 24 * 60 * 60 * 1000)),
      },
    )
  }

  return (
    <section
      aria-labelledby={`${whereId}-title`}
      className="flex w-full max-w-[460px] flex-col gap-6.5"
    >
      <div className="flex flex-col gap-4.5">
        <div className="flex items-center gap-2.5" aria-hidden="true">
          <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-muted text-foreground">
            <SquareTerminal className="size-5.5" />
          </span>
          <span className="flex gap-1.5">
            <span className="size-1 rounded-full bg-input" />
            <span className="size-1 rounded-full bg-input" />
            <span className="size-1 rounded-full bg-input" />
          </span>
          <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-muted">
            <Logo className="h-auto w-7" />
          </span>
        </div>
        <div className="flex flex-col gap-2">
          <h1 id={`${whereId}-title`} className="text-2xl font-semibold text-foreground">
            {app} wants access to AwaitStep
          </h1>
          {returnHost && (
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <LockKeyhole className="size-3.5 shrink-0" aria-hidden="true" />
              Sends you back to{' '}
              <span className="font-mono text-xs text-foreground/85">{returnHost}</span>
            </span>
          )}
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <Info className="size-3.5 shrink-0" aria-hidden="true" />
            Name not checked by AwaitStep. Allow only if you just started it.
          </span>
        </div>
      </div>

      {existing && (
        <Banner tone="info" icon={RefreshCw}>
          {app} already has <strong className="font-medium">{existing.access}</strong> access to{' '}
          <strong className="font-medium">{existing.place}</strong>
          {existing.until && `, until ${existing.until}`}. Allowing replaces it.
        </Banner>
      )}

      <div className="flex flex-col gap-2">
        <span id={whereId} className="text-sm font-medium text-foreground/85">
          Where it works
        </span>
        <ConsentPlacePicker
          labelId={whereId}
          org={org}
          orgs={orgs}
          onOrgChange={onOrgChange}
          places={page.places}
          picked={place}
          onPick={handlePick}
        />
        {reach ? (
          <span className="text-xs leading-relaxed text-muted-foreground">{reach}</span>
        ) : (
          <Banner tone="warn">
            It can’t see or change workflows. Pick a project or workspace for that.
          </Banner>
        )}
      </div>

      <ConsentPresets
        key={place.key}
        place={place}
        choice={choice}
        onChoice={handleChoice}
        custom={custom}
        onCustom={setCustom}
      />

      {failure && <Banner tone="warn">{failure}</Banner>}

      <div className="flex flex-col gap-3">
        <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
          <Button variant="outline" size="lg" className="flex-1" onClick={onDeny} disabled={busy}>
            Deny
          </Button>
          <Button size="lg" className="flex-1" onClick={handleAllow} disabled={busy || blocked}>
            Allow
          </Button>
        </div>
        <span className="text-xs leading-relaxed text-muted-foreground">
          {blocked ? (
            'Pick at least one permission.'
          ) : (
            <>
              {page.existing && 'Replaces its current access. '}It also sees your name and email.
              Lasts {GRANT_DAYS} days.{' '}
              {revokeIn ? (
                <>
                  Revoke it anytime in{' '}
                  <ShellLink
                    href={revokeIn}
                    className="text-foreground underline underline-offset-3"
                  >
                    API keys
                  </ShellLink>
                  .
                </>
              ) : (
                'An admin can revoke it sooner.'
              )}
            </>
          )}
        </span>
      </div>
    </section>
  )
}

/** "Acme › Sales & Marketing › Sales". */
function whereOf(org: string, place: ConsentPlace): string {
  if (place.level === 'organization') return org
  if (place.level === 'project') return `${org} › ${place.name}`
  return `${org} › ${place.projectName ?? ''} › ${place.name}`
}

/**
 * Where its grant shows to revoke: the keys page at its level, for those who
 * manage keys there. Editors and viewers have no keys page: an admin revokes theirs.
 */
function keysPageOf(org: string, place: ConsentPlace): string | null {
  if (isCapped(place)) return null
  switch (place.level) {
    case 'organization':
      return `/${org}/api-keys`
    case 'project':
      return `/${org}/${place.path}/settings/api-keys`
    case 'workspace':
      return `/${org}/${place.path}/settings?tab=keys`
  }
}

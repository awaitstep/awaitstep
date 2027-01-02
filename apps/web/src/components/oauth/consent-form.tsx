import { useId, useRef, useState } from 'react'
import { Check, Info, LockKeyhole, RefreshCw, SquareTerminal } from 'lucide-react'
import type { KeyPermissions } from '../../types/dashboard/api-keys'
import type { OrgListing } from '../../types/dashboard/session'
import Logo from '../icons/logo'
import { Banner } from '../ui/banner'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { accountPath } from '../../lib/dashboard-paths'
import { cn } from '../../lib/utils'
import { countGrants } from '../keys/parts/key-permissions'
import {
  GRANT_DAYS,
  PRESET_TITLE,
  briefSummary,
  capLine,
  askedChoice,
  choiceAfterPick,
  describeExisting,
  formatDay,
  permissionCount,
  permissionsFor,
  pickedPlace,
  reachLine,
  reachTags,
  togglePick,
  whereOf,
  type AskedAccess,
  type PresetChoice,
} from './consent-choice'
import type { GrantSummary } from './consent-outcome'
import { ConsentPlacePicker, OrgSwitch } from './consent-place-picker'
import { ConsentPresets } from './consent-presets'
import type { ConsentPage, ConsentPlace, GrantChoice } from './grant-request'

interface ConsentFormProps {
  app: string
  returnHost: string | null
  org: OrgListing
  orgs: OrgListing[]
  onOrgChange: (slug: string) => void
  page: ConsentPage
  /** What the page opens on; the caller shows another view when there is nowhere to give. */
  start: { picked: ConsentPlace[]; choice: PresetChoice; custom: KeyPermissions }
  /** What the app said it needs: the page then opens on one summary; Change opens where it works, never what it may do. */
  asked?: AskedAccess | null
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
  asked = null,
  busy,
  failure,
  onAllow,
  onDeny,
}: ConsentFormProps) {
  const whereId = useId()
  const [picked, setPicked] = useState<ConsentPlace[]>(start.picked)
  const [choice, setChoice] = useState<PresetChoice>(start.choice)
  const [custom, setCustom] = useState<KeyPermissions>(start.custom)
  const [choosing, setChoosing] = useState(!asked)
  // Change removes itself: keyboard focus goes on to the first heading it opened.
  const focusWhere = useRef(false)
  // The one place the choices are made for: several projects count as one, at their lowest ceiling.
  const place = pickedPlace(picked)
  const permissions = place ? permissionsFor(place, choice, custom) : {}
  const count = place ? countGrants(place.level, permissions) : 0
  const blocked = !place || count === 0
  const reach = reachLine(picked)
  const tags = reachTags(picked)
  const existing = page.existing && describeExisting(page.existing)
  const summary = briefSummary(org.name, picked, permissions, asked)

  function handlePick(clicked: ConsentPlace) {
    const next = togglePick(picked, clicked)
    setPicked(next)
    const nextPlace = pickedPlace(next)
    if (!nextPlace) return
    const kept = asked
      ? askedChoice(nextPlace, asked)
      : choiceAfterPick(place, nextPlace, choice, custom)
    setChoice(kept.choice)
    setCustom(kept.custom)
  }
  function handleChoose() {
    focusWhere.current = true
    setChoosing(true)
  }
  function whereRef(node: HTMLSpanElement | null) {
    if (!node || !focusWhere.current) return
    focusWhere.current = false
    node.focus()
  }
  function handleChoice(next: PresetChoice) {
    if (next === 'custom') setCustom(permissions)
    setChoice(next)
  }
  function handleAllow() {
    if (!place || blocked) return
    onAllow(
      {
        org: org.slug,
        level: place.level,
        projectId: place.projectId,
        workspaceId: place.workspaceId,
        ...(picked.length > 1 && { projectIds: picked.map((one) => one.projectId ?? '') }),
        permissions,
      },
      {
        where: whereOf(org.name, picked),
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
          {app} already has <strong className="font-medium">{existing.access}</strong>
          {existing.accessWord} to <strong className="font-medium">{existing.place}</strong>
          {existing.until && `, until ${existing.until}`}. Allowing replaces it.
        </Banner>
      )}

      {choosing && (
        <div className="flex flex-col gap-2">
          <span
            id={whereId}
            ref={whereRef}
            tabIndex={-1}
            className="text-sm font-medium text-foreground/85 outline-none"
          >
            Where it works
          </span>
          <ConsentPlacePicker
            labelId={whereId}
            org={org}
            orgs={orgs}
            onOrgChange={onOrgChange}
            places={page.places}
            picked={picked}
            onPick={handlePick}
          />
          {reach && <span className="text-xs leading-relaxed text-muted-foreground">{reach}</span>}
          {tags.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Projects">
              {tags.map((name) => (
                <li
                  key={name}
                  className="rounded-full border border-border bg-muted px-2 py-0.5 text-2xs text-muted-foreground"
                >
                  {name}
                </li>
              ))}
            </ul>
          )}
          {place?.level === 'organization' && (
            <Banner tone="warn">
              It can’t see or change workflows. Pick a project or workspace for that.
            </Banner>
          )}
        </div>
      )}

      {!asked && place && (
        <ConsentPresets
          key={place.key}
          place={place}
          choice={choice}
          onChoice={handleChoice}
          custom={custom}
          onCustom={setCustom}
          capNote={capLine(picked)}
        />
      )}

      {asked && (!choosing || count > 0) && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col rounded-[9px] border border-border">
            {!choosing && (
              <div className="flex flex-col gap-2 px-4 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-sm font-medium text-foreground">
                    {summary.where}
                  </span>
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto px-0"
                    aria-label="Change organization and projects"
                    onClick={handleChoose}
                  >
                    Change
                  </Button>
                </div>
                {summary.names.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5" aria-label="Projects">
                    {summary.names.map((name, index) => (
                      <li
                        key={`${index}-${name}`}
                        className="rounded-full border border-border bg-muted px-2 py-0.5 text-2xs text-muted-foreground"
                      >
                        {name}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div
              className={cn(
                'flex flex-col gap-2.5 px-4 py-3.5',
                !choosing && 'border-t border-border',
              )}
            >
              <span id={`${whereId}-can`} className="text-sm text-muted-foreground">
                {app} will be able to:
              </span>
              <ul aria-labelledby={`${whereId}-can`} className="flex flex-col gap-2">
                {summary.can.map((line) => (
                  <li key={line} className="flex items-start gap-2.5 text-sm text-foreground">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                    {line}
                  </li>
                ))}
              </ul>
              {summary.cannot && (
                <p className="text-xs leading-relaxed text-muted-foreground">{summary.cannot}</p>
              )}
            </div>
          </div>
          {summary.capNote && (
            <p className="text-xs leading-relaxed text-muted-foreground">{summary.capNote}</p>
          )}
          {!choosing && orgs.length > 1 && (
            <div className="flex">
              <OrgSwitch org={org} orgs={orgs} onOrgChange={onOrgChange} />
            </div>
          )}
        </div>
      )}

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
          {!place ? (
            'Pick at least one project or workspace.'
          ) : blocked ? (
            asked ? (
              'Pick at least one project or workspace.'
            ) : (
              'Pick at least one permission.'
            )
          ) : (
            <>
              {page.existing && 'Replaces its current access. '}It also sees your name and email.
              Lasts {GRANT_DAYS} days. Disconnect it anytime in{' '}
              <ShellLink
                href={accountPath('apps')}
                className="text-foreground underline underline-offset-3"
              >
                Connected apps
              </ShellLink>
              .
            </>
          )}
        </span>
      </div>
    </section>
  )
}

import { useState } from 'react'
import { Building2, Check, ChevronDown, ChevronRight, Folder, LayoutGrid } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import type { OrgListing } from '../../types/dashboard/session'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import { OptionItem, OptionItems, OptionList } from '../ui/option-list'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { SearchField } from '../ui/search-field'
import { LEVEL_NAME, projectCount } from './consent-choice'
import type { ConsentPlace } from './grant-request'

interface ConsentPlacePickerProps {
  labelId: string
  org: OrgListing
  orgs: OrgListing[]
  onOrgChange: (slug: string) => void
  places: ConsentPlace[]
  /** Several projects, or one workspace or the organization; none while choosing. */
  picked: ConsentPlace[]
  /** A row was clicked: a project is ticked or unticked, anything else replaces the picks. */
  onPick: (place: ConsentPlace) => void
}

/**
 * "Where it works": a button naming what is picked, opening a list of the
 * organization's projects with their workspaces under them, then the whole
 * organization. Projects are ticked, several at once, and the list stays open
 * for them; a workspace or the organization is one pick and closes it. Places
 * their role can't give show, greyed, with why.
 */
export function ConsentPlacePicker({
  labelId,
  org,
  orgs,
  onOrgChange,
  places,
  picked,
  onPick,
}: ConsentPlacePickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const shown = needle ? places.filter((place) => matches(place, needle)) : places
  const inside = shown.filter((place) => place.level !== 'organization')
  const whole = shown.find((place) => place.level === 'organization')

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) setQuery('')
  }
  const pickedKeys = new Set(picked.map((place) => place.key))
  const ticked = picked.filter((place) => place.level === 'project').length
  const single = picked.length === 1 ? picked[0] : undefined

  function handlePick(place: ConsentPlace) {
    onPick(place)
    if (place.level !== 'project') handleOpenChange(false)
  }
  function handleDone() {
    handleOpenChange(false)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-labelledby={labelId}
          aria-haspopup="listbox"
          className={cn(
            'flex h-12 w-full items-center gap-2.5 rounded-md border bg-background pl-2.5 pr-3 text-left text-sm text-foreground transition-colors',
            open ? 'border-foreground/40' : 'border-input hover:border-foreground/30',
          )}
        >
          <span className="flex size-6.5 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-2xs font-semibold text-foreground/80">
            {org.name.slice(0, 1).toUpperCase()}
          </span>
          {picked.length === 0 ? (
            <span className="truncate text-muted-foreground">Pick a project or workspace</span>
          ) : (
            <Crumbs org={org.name} place={single} several={picked.length} />
          )}
          <span className="flex-1" />
          {single && (
            <span className="shrink-0 rounded-full border border-border bg-muted px-2 py-0.5 text-2xs text-foreground/80">
              {LEVEL_NAME[single.level]}
            </span>
          )}
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
        <OptionList label="Where it works">
          <div className="flex items-center gap-2 border-b border-border p-2">
            <SearchField
              label="Find a project or workspace"
              placeholder="Find a project or workspace"
              value={query}
              onChange={setQuery}
            />
            <OrgSwitch org={org} orgs={orgs} onOrgChange={onOrgChange} />
          </div>
          <OptionItems>
            {inside.map((place) => (
              <PlaceOption
                key={place.key}
                place={place}
                picked={pickedKeys.has(place.key)}
                onPick={handlePick}
              />
            ))}
            {inside.length > 0 && whole && (
              <div aria-hidden="true" className="mx-1 my-1.5 h-px bg-border" />
            )}
            {whole && (
              <PlaceOption place={whole} picked={pickedKeys.has(whole.key)} onPick={handlePick} />
            )}
            {shown.length === 0 && (
              <p className="px-2.5 py-3 text-xs text-muted-foreground">Nothing matches.</p>
            )}
          </OptionItems>
          {ticked > 0 && (
            <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
              <span className="text-xs text-muted-foreground">{projectCount(ticked)}</span>
              <Button size="sm" onClick={handleDone}>
                Done
              </Button>
            </div>
          )}
        </OptionList>
      </PopoverContent>
    </Popover>
  )
}

function matches(place: ConsentPlace, needle: string): boolean {
  return [place.name, place.projectName ?? ''].some((name) => name.toLowerCase().includes(needle))
}

function Crumbs({
  org,
  place,
  several,
}: {
  org: string
  /** The one place picked; absent for several projects. */
  place: ConsentPlace | undefined
  several: number
}) {
  const trail = !place
    ? [projectCount(several)]
    : place.level === 'organization'
      ? []
      : place.level === 'project'
        ? [place.name]
        : [place.projectName ?? '', place.name]
  return (
    <span className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap">
      <span className={trail.length === 0 ? 'text-foreground' : 'text-muted-foreground'}>
        {org}
      </span>
      {trail.map((name, index) => (
        <span key={`${index}-${name}`} className="flex min-w-0 items-center gap-1.5">
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
          <span
            className={cn(
              'truncate',
              index === trail.length - 1 ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            {name}
          </span>
        </span>
      ))}
    </span>
  )
}

interface PlaceOptionProps {
  place: ConsentPlace
  picked: boolean
  onPick: (place: ConsentPlace) => void
}

const PLACE_ICON = { organization: Building2, project: Folder, workspace: LayoutGrid } as const

function PlaceOption({ place, picked, onPick }: PlaceOptionProps) {
  const Icon = PLACE_ICON[place.level]
  const refused = place.refusal !== null
  const note =
    place.level === 'organization'
      ? 'Settings and members, not workflows'
      : place.level === 'project'
        ? 'All workspaces'
        : null

  function handleSelect() {
    onPick(place)
  }

  return (
    <OptionItem
      value={place.key}
      onSelect={handleSelect}
      picked={picked}
      disabled={refused}
      title={place.refusal ?? undefined}
      className={cn(
        'py-1.5 pr-2.5',
        place.level === 'workspace' ? 'pl-8.5' : 'pl-2.5',
        note ? 'min-h-11.5' : 'min-h-9.5',
      )}
    >
      {place.level === 'project' && !refused && (
        <span
          aria-hidden="true"
          className={cn(
            'flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
            picked ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
          )}
        >
          {picked && <Check className="size-3" />}
        </span>
      )}
      <Icon
        className={cn(
          'size-4 shrink-0',
          refused ? 'text-muted-foreground/50' : 'text-muted-foreground',
        )}
        aria-hidden="true"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span
          className={cn(
            'truncate text-sm font-medium',
            refused ? 'text-muted-foreground' : 'text-foreground',
          )}
        >
          {place.name}
        </span>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </span>
      {refused ? (
        <span className="shrink-0 whitespace-nowrap rounded-full border border-border px-1.5 py-0.5 text-2xs text-muted-foreground">
          {place.level === 'organization'
            ? 'Organization admins only'
            : 'You can’t give access here'}
        </span>
      ) : (
        // A project shows its tick in the box in front.
        place.level !== 'project' && (
          <Check
            className={cn('size-4 shrink-0 text-primary', !picked && 'opacity-0')}
            aria-hidden="true"
          />
        )
      )}
    </OptionItem>
  )
}

interface OrgSwitchProps {
  org: OrgListing
  orgs: OrgListing[]
  onOrgChange: (slug: string) => void
  /** Draws a full button ("Switch organization") instead of the compact one. */
  wide?: boolean
}

/** Picks another organization the person belongs to; hidden when they have one. */
export function OrgSwitch({ org, orgs, onOrgChange, wide }: OrgSwitchProps) {
  const others = orgs.filter((other) => other.slug !== org.slug)
  if (others.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size={wide ? 'lg' : 'default'}
          className={
            wide ? 'flex-1' : 'h-9 min-w-0 flex-1 justify-between rounded-[9px] px-3 sm:h-10'
          }
        >
          <span className="truncate">{wide ? 'Switch organization' : org.name}</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {others.map((other) => (
          <OrgItem key={other.slug} org={other} onOrgChange={onOrgChange} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function OrgItem({ org, onOrgChange }: { org: OrgListing; onOrgChange: (slug: string) => void }) {
  function handleSelect() {
    onOrgChange(org.slug)
  }
  return <DropdownMenuItem onSelect={handleSelect}>{org.name}</DropdownMenuItem>
}

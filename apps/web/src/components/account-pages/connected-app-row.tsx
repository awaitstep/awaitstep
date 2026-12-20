import { useId, useState } from 'react'
import { SquareTerminal } from 'lucide-react'
import type { ConnectedApp } from '../../types/dashboard/account'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { LIST_ROW_TEXT_CLASS, listRowClass, listRowTrailingClass } from '../ui/list-card'
import { Tile } from '../ui/tile'
import {
  appAccess,
  appCallbacks,
  appDates,
  appExpired,
  appGrants,
  appUsed,
  appWhere,
} from './connected-apps-format'

interface ConnectedAppRowProps {
  app: ConnectedApp
  onDisconnect: (app: ConnectedApp) => void
  onRemove: (app: ConnectedApp) => void
}

/** One agent app: where it works and what it may do, with Details, and Disconnect or Remove. */
export function ConnectedAppRow({ app, onDisconnect, onRemove }: ConnectedAppRowProps) {
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  const expired = appExpired(app)
  const callbacks = appCallbacks(app)

  function handleToggle() {
    setOpen((was) => !was)
  }

  function handleDisconnect() {
    onDisconnect(app)
  }

  function handleRemove() {
    onRemove(app)
  }

  return (
    <li className={listRowClass(true)}>
      <Tile tone={expired ? 'neutral' : 'ok'}>
        <SquareTerminal />
      </Tile>
      <div className={LIST_ROW_TEXT_CLASS}>
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground">{app.appName}</span>
          <Badge className="font-normal">{appAccess(app)}</Badge>
          {expired && <Badge variant="warning">Expired</Badge>}
        </span>
        <span className="text-xs text-muted-foreground">{appWhere(app)}</span>
        <span className="text-2xs text-muted-foreground">{appDates(app)}</span>
      </div>
      <div className={listRowTrailingClass(true)}>
        <span className="text-2xs text-muted-foreground sm:w-[120px] sm:text-right">
          {appUsed(app)}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label={`${open ? 'Hide details' : 'Details'} for ${app.appName}`}
          onClick={handleToggle}
        >
          {open ? 'Hide details' : 'Details'}
        </Button>
        {expired ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Remove ${app.appName} from the list`}
            onClick={handleRemove}
          >
            Remove
          </Button>
        ) : (
          <Button
            type="button"
            variant="danger-outline"
            size="sm"
            aria-label={`Disconnect ${app.appName} from ${appWhere(app)}`}
            onClick={handleDisconnect}
          >
            Disconnect
          </Button>
        )}
      </div>
      {open && (
        <dl
          id={detailsId}
          className="col-span-2 grid grid-cols-[minmax(0,160px)_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg border border-border bg-background px-3.5 py-3 text-xs sm:ml-[52px] sm:basis-full"
        >
          {appGrants(app).map((grant) => (
            <div key={grant.resource} className="contents">
              <dt className="text-muted-foreground">{grant.resource}</dt>
              <dd className="text-foreground">{grant.actions}</dd>
            </div>
          ))}
          {callbacks.length > 0 && (
            <div className="contents">
              <dt className="text-muted-foreground">Sends you back to</dt>
              <dd className="font-mono text-foreground">{callbacks.join(', ')}</dd>
            </div>
          )}
        </dl>
      )}
    </li>
  )
}

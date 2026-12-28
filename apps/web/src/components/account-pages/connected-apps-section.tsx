import { failureText } from '../../lib/action-toast'
import { useState } from 'react'
import { SquareTerminal } from 'lucide-react'
import { API_BASE } from '../../lib/api-path'
import { plural } from '../../lib/plural'
import { getOrigin } from '../../lib/utils'
import {
  useConnectedApps,
  useDisconnectAllApps,
  useDisconnectApp,
  useRemoveApp,
} from '../../data/dashboard/connected-apps'
import type { ConnectedApp } from '../../types/dashboard/account'
import { Button } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { CopyCommand } from '../ui/copy-command'
import { EmptyState } from '../ui/empty-state'
import { ListCard } from '../ui/list-card'
import { SectionHeader } from '../ui/section-header'
import { Select } from '../ui/select'
import { LoadedQuery } from '../workspaces/loaded-query'
import { AGENT_APP_OPTIONS, DEFAULT_AGENT_APP, agentAppSetup } from './agent-app-commands'
import { appExpired, appWhere } from './connected-apps-format'
import { ConnectedAppRow } from './connected-app-row'

/** Which disconnect the dialog asks about: one app, or every live one. */
type Asking = { kind: 'one'; app: ConnectedApp } | { kind: 'all'; count: number }

/** Your agent apps (`AccountApps`): what each may do, and Disconnect. */
export function ConnectedAppsSection() {
  const apps = useConnectedApps()
  const disconnectOne = useDisconnectApp()
  const disconnectAll = useDisconnectAllApps()
  const remove = useRemoveApp()
  const [asking, setAsking] = useState<Asking | null>(null)
  const live = apps.data?.filter((app) => !appExpired(app)).length ?? 0

  function handleAskOne(app: ConnectedApp) {
    disconnectOne.reset()
    setAsking({ kind: 'one', app })
  }

  // An expired app has nothing left to cut off: removing it takes it off the list.
  function handleRemove(app: ConnectedApp) {
    remove.mutate(app.id)
  }

  function handleAskAll() {
    disconnectAll.reset()
    setAsking({ kind: 'all', count: live })
  }

  function handleOpenChange(open: boolean) {
    if (!open) setAsking(null)
  }

  function handleConfirm() {
    if (!asking) return
    const close = { onSuccess: () => setAsking(null) }
    if (asking.kind === 'one') disconnectOne.mutate(asking.app.id, close)
    else disconnectAll.mutate(undefined, close)
  }

  const pending = disconnectOne.isPending || disconnectAll.isPending
  const failed =
    asking?.kind === 'one'
      ? failureText(disconnectOne.error, 'Couldn’t disconnect the app.')
      : failureText(disconnectAll.error, 'Couldn’t disconnect your apps.')

  return (
    <section className="settings-width flex flex-col gap-3">
      <SectionHeader
        title="Connected apps"
        caption={apps.data && apps.data.length > 0 && plural(apps.data.length, 'app')}
        action={
          live > 1 && (
            <Button type="button" variant="danger-outline" size="sm" onClick={handleAskAll}>
              Disconnect all
            </Button>
          )
        }
      />
      <p className="text-xs text-muted-foreground">
        Agent apps you let into AwaitStep. Each works as you, never past your role.
      </p>
      <LoadedQuery query={apps} what="connected apps">
        {(data) =>
          data.length === 0 ? (
            <NoApps />
          ) : (
            <>
              <ListCard label="Connected apps">
                {data.map((app) => (
                  <ConnectedAppRow
                    key={app.id}
                    app={app}
                    onDisconnect={handleAskOne}
                    onRemove={handleRemove}
                  />
                ))}
              </ListCard>
              <p className="text-2xs text-muted-foreground">
                Access lasts 30 days, then the app asks you again. Admins where an app works can
                disconnect it too.
              </p>
            </>
          )
        }
      </LoadedQuery>
      {asking && (
        <ConfirmDialog
          open
          onOpenChange={handleOpenChange}
          title={
            asking.kind === 'one'
              ? `Disconnect ${asking.app.appName}?`
              : `Disconnect ${plural(asking.count, 'app')}?`
          }
          description={
            failed ??
            (asking.kind === 'one'
              ? `It loses access to ${appWhere(asking.app)} right away. To use it again, connect it from the app.`
              : 'Every app loses access right away. To use one again, connect it from that app.')
          }
          confirmLabel={asking.kind === 'one' ? 'Disconnect' : 'Disconnect all'}
          variant="destructive"
          onConfirm={handleConfirm}
          loading={pending}
        />
      )}
    </section>
  )
}

function NoApps() {
  const [app, setApp] = useState(DEFAULT_AGENT_APP)
  const { line, copyLabel } = agentAppSetup(app, `${getOrigin()}${API_BASE}/mcp`)
  return (
    <EmptyState
      icon={SquareTerminal}
      title="No apps connected"
      description="Add AwaitStep to your agent app. It opens a page here where you pick what it may do."
      action={
        <CopyCommand
          command={line}
          label={copyLabel}
          full
          className="w-full max-w-2xl self-center"
          leading={
            <Select
              variant="inline"
              aria-label="Agent app"
              value={app}
              onValueChange={setApp}
              options={AGENT_APP_OPTIONS}
            />
          }
        />
      }
    />
  )
}

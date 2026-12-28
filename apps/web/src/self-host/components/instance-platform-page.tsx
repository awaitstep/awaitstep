import { useId, useState, type SubmitEvent } from 'react'
import type { DeployLogging } from '@awaitstep/ir'
import type { ApiInstancePlatform } from '@awaitstep/ir/self-host'
import { useInstancePlatform, useUpdateInstancePlatform } from '../data'
import { TopBarContent } from '../../components/navigation/top-bar-slot'
import { PageBody } from '../../components/shell/page-intro'
import { Button } from '../../components/ui/button'
import { ListCard, ListRow } from '../../components/ui/list-card'
import { SectionHeader } from '../../components/ui/section-header'
import { Switch } from '../../components/ui/switch'
import { LoadedQuery } from '../../components/workspaces/loaded-query'
import { InstanceHeader } from './instance-header'
import {
  LOGGING_COPY,
  LOGGING_SWITCHES,
  loggingChange,
  loggingLocked,
  type LoggingSwitch,
} from './instance-platform-form'

const FORM_ID = 'instance-platform'

/**
 * `/instance/platform`: the Platform settings tab. Its Cloudflare section is
 * what the Workers this instance deploys record unless a workflow says.
 */
export function InstancePlatformPage() {
  const platform = useInstancePlatform()
  return (
    <PageBody>
      <InstanceHeader page="platform" />
      <LoadedQuery query={platform} what="platform settings">
        {(data) => (
          // Starts again from the saved values after a save.
          <PlatformForm key={JSON.stringify(data.cloudflare.logging)} saved={data} />
        )}
      </LoadedQuery>
    </PageBody>
  )
}

function PlatformForm({ saved }: { saved: ApiInstancePlatform }) {
  const update = useUpdateInstancePlatform()
  const [logging, setLogging] = useState<DeployLogging>(() => ({ ...saved.cloudflare.logging }))
  const change = loggingChange(saved, logging)

  function handleChange(next: Partial<DeployLogging>) {
    update.reset()
    setLogging((current) => ({ ...current, ...next }))
  }

  function handleSwitch(name: LoggingSwitch, on: boolean) {
    handleChange({ [name]: on })
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (change) update.mutate(change)
  }

  return (
    <>
      <TopBarContent>
        <Button
          type="submit"
          form={FORM_ID}
          size="sm"
          loading={update.isPending}
          disabled={!change}
        >
          Save changes
        </Button>
      </TopBarContent>
      <form id={FORM_ID} onSubmit={handleSubmit} className="flex flex-col gap-8">
        <section className="settings-width flex flex-col gap-3">
          <SectionHeader
            title="Cloudflare"
            direction="column"
            caption="What the Workers this instance deploys record, unless a workflow’s deploy settings say otherwise. Cloudflare charges for the logs and traces it keeps. A change applies on each workflow’s next deploy; Workers already live are left alone."
          />
          <ListCard label="Cloudflare logging">
            {LOGGING_SWITCHES.map((name) => (
              <LoggingRow
                key={name}
                name={name}
                on={logging[name]}
                lockedReason={loggingLocked(logging, name)}
                onChange={handleSwitch}
              />
            ))}
          </ListCard>
        </section>
      </form>
    </>
  )
}

interface LoggingRowProps {
  name: LoggingSwitch
  on: boolean
  /** Why the switch can't be changed here. */
  lockedReason: string | undefined
  onChange: (name: LoggingSwitch, on: boolean) => void
}

function LoggingRow({ name, on, lockedReason, onChange }: LoggingRowProps) {
  const id = useId()
  const copy = LOGGING_COPY[name]

  function handleChange(next: boolean) {
    onChange(name, next)
  }

  return (
    <ListRow
      title={copy.label}
      description={copy.description}
      trailing={
        <Switch
          id={id}
          label={copy.label}
          checked={on}
          onCheckedChange={handleChange}
          disabledReason={lockedReason}
        />
      }
    />
  )
}

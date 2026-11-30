import { useId, useState, type SubmitEvent } from 'react'
import {
  SELF_HOST_SWITCHES,
  type ApiInstanceFeatures,
  type SelfHostSwitch,
} from '@awaitstep/ir/self-host'
import { useInstanceFeatures, useUpdateInstanceSettings } from '../data'
import { TopBarContent } from '../../components/navigation/top-bar-slot'
import { PageBody } from '../../components/shell/page-intro'
import { Button } from '../../components/ui/button'
import { SettingsCard } from '../../components/ui/form-card'
import { FormField } from '../../components/ui/form-field'
import { Input } from '../../components/ui/input'
import { ListCard, ListRow } from '../../components/ui/list-card'
import { SectionHeader } from '../../components/ui/section-header'
import { Switch } from '../../components/ui/switch'
import { LoadedQuery } from '../../components/workspaces/loaded-query'
import { InstanceHeader } from './instance-header'
import {
  SWITCH_COPY,
  featuresChange,
  featuresValues,
  switchState,
  withSwitch,
  type FeaturesValues,
} from './instance-features-form'

const FORM_ID = 'instance-features'

/** `/instance/features`: what this install turns on, its audit log, and where nodes come from. */
export function InstanceFeaturesPage() {
  const features = useInstanceFeatures()
  return (
    <PageBody>
      <InstanceHeader page="features" owners={features.data?.owners} />
      <LoadedQuery query={features} what="instance features">
        {(data) => (
          // Starts again from the saved values after a save.
          <FeaturesForm key={JSON.stringify(featuresValues(data))} saved={data} />
        )}
      </LoadedQuery>
    </PageBody>
  )
}

function FeaturesForm({ saved }: { saved: ApiInstanceFeatures }) {
  const update = useUpdateInstanceSettings()
  const auditId = useId()
  const [values, setValues] = useState<FeaturesValues>(() => featuresValues(saved))
  const change = featuresChange(saved, values)

  function handleChange(next: Partial<FeaturesValues>) {
    update.reset()
    setValues((current) => ({ ...current, ...next }))
  }

  function handleSwitch(name: SelfHostSwitch, on: boolean) {
    handleChange({ disabledFeatures: withSwitch(values.disabledFeatures, name, on) })
  }

  function handleAuditLog(auditLog: boolean) {
    handleChange({ auditLog })
  }

  function handleRegistry(registryUrl: string) {
    handleChange({ registryUrl })
  }

  function handleUseDefault() {
    handleChange({ registryUrl: '' })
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
          <SectionHeader title="Features" />
          <ListCard label="Features">
            {SELF_HOST_SWITCHES.map((name) => (
              <FeatureRow
                key={name}
                name={name}
                {...switchState(name, values.disabledFeatures, saved.lockedSwitches)}
                onChange={handleSwitch}
              />
            ))}
          </ListCard>
        </section>

        <section className="settings-width flex flex-col gap-3">
          <SectionHeader title="Audit log" />
          <ListCard label="Audit log">
            <ListRow
              title="Record audit events"
              description="Sign-ins and changes in every organization. Off keeps past entries."
              trailing={
                <Switch
                  id={auditId}
                  label="Record audit events"
                  checked={values.auditLog}
                  onCheckedChange={handleAuditLog}
                />
              }
            />
          </ListCard>
        </section>

        <section className="settings-width flex flex-col gap-3">
          <SectionHeader
            title="Node registry"
            direction="column"
            caption="Where the Marketplace gets nodes. Leave empty for the configured one."
          />
          <SettingsCard>
            <div className="flex flex-wrap items-start gap-2.5">
              <div className="min-w-60 flex-1">
                <FormField
                  label="Registry URL"
                  size="md"
                  hint={`Configured: ${saved.defaultRegistryUrl}`}
                >
                  <Input
                    type="url"
                    value={values.registryUrl}
                    onChange={(e) => handleRegistry(e.target.value)}
                    placeholder={saved.defaultRegistryUrl}
                  />
                </FormField>
              </div>
              {values.registryUrl !== '' && (
                <Button type="button" variant="outline" className="mt-7" onClick={handleUseDefault}>
                  Use configured
                </Button>
              )}
            </div>
          </SettingsCard>
        </section>
      </form>
    </>
  )
}

interface FeatureRowProps {
  name: SelfHostSwitch
  on: boolean
  /** Why the switch can't be changed here. */
  lockedReason: string | undefined
  onChange: (name: SelfHostSwitch, on: boolean) => void
}

function FeatureRow({ name, on, lockedReason, onChange }: FeatureRowProps) {
  const copy = SWITCH_COPY[name]

  function handleChange(next: boolean) {
    onChange(name, next)
  }

  return (
    <ListRow
      title={copy.label}
      description={copy.description}
      trailing={
        <Switch
          label={copy.label}
          checked={on}
          onCheckedChange={handleChange}
          disabledReason={lockedReason}
        />
      }
    />
  )
}

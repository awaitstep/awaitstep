import { useId, useState, type SubmitEvent } from 'react'
import { AtSign } from 'lucide-react'
import type { ApiInstanceSettings, InstanceSettings } from '@awaitstep/ir/self-host'
import { useInstanceSettings, useUpdateInstanceSettings } from '../data'
import { GitHubIcon, GoogleIcon } from '../../components/icons/provider-icons'
import { TopBarContent } from '../../components/navigation/top-bar-slot'
import { PageBody } from '../../components/shell/page-intro'
import { Button } from '../../components/ui/button'
import { ListCard, ListRow } from '../../components/ui/list-card'
import { SectionHeader } from '../../components/ui/section-header'
import { SettingsCard } from '../../components/ui/form-card'
import { Switch } from '../../components/ui/switch'
import { Tile } from '../../components/ui/tile'
import { LoadedQuery } from '../../components/workspaces/loaded-query'
import { DomainsField, OrgCreationField, SignupsField } from './access-fields'
import { InstanceHeader } from './instance-header'
import { changeOf, formValues } from './instance-settings-form'

const FORM_ID = 'instance-general'

/** `/instance` (board 42a, General): the rules of a self-hosted install. */
export function InstanceGeneralPage() {
  const settings = useInstanceSettings()
  return (
    <PageBody>
      <InstanceHeader page="general" owners={settings.data?.owners} />
      <LoadedQuery query={settings} what="instance settings">
        {(data) => (
          // Starts again from the saved values after a save.
          <GeneralForm key={JSON.stringify(formValues(data))} settings={data} />
        )}
      </LoadedQuery>
    </PageBody>
  )
}

const METHODS = [
  { key: 'github', label: 'GitHub', icon: <GitHubIcon /> },
  { key: 'google', label: 'Google', icon: <GoogleIcon /> },
  { key: 'emailLink', label: 'Email link', icon: <AtSign /> },
] as const

function GeneralForm({ settings }: { settings: ApiInstanceSettings }) {
  const update = useUpdateInstanceSettings()
  const secondStepId = useId()
  const [values, setValues] = useState<InstanceSettings>(() => formValues(settings))
  // A domain typed but not yet added: Save stays reachable, and leaving the field for it adds the domain.
  const [typing, setTyping] = useState(false)
  const change = changeOf(settings, values)

  function handleChange(next: Partial<InstanceSettings>) {
    update.reset()
    setValues((current) => ({ ...current, ...next }))
  }

  function handleSecondStep(requireSecondStep: boolean) {
    handleChange({ requireSecondStep })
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
          disabled={!change && !typing}
        >
          Save changes
        </Button>
      </TopBarContent>
      <form id={FORM_ID} onSubmit={handleSubmit} className="flex flex-col gap-8">
        <section className="settings-width flex flex-col gap-3">
          <SectionHeader title="Sign-up and access" />
          <SettingsCard>
            <SignupsField values={values} onChange={handleChange} />
            <DomainsField values={values} onChange={handleChange} onTyping={setTyping} />
          </SettingsCard>
        </section>

        <section className="settings-width flex flex-col gap-3">
          <SectionHeader
            title="Sign-in methods"
            direction="column"
            caption="Set by environment variables."
          />
          <ListCard label="Sign-in methods">
            {METHODS.map((method) => (
              <ListRow
                key={method.key}
                leading={<Tile>{method.icon}</Tile>}
                title={method.label}
                trailing={
                  <span className="text-2xs text-muted-foreground">
                    {settings.signInMethods[method.key] ? 'On' : 'Off'}
                  </span>
                }
              />
            ))}
          </ListCard>
        </section>

        <section className="settings-width flex flex-col gap-3">
          <SectionHeader title="Organizations" />
          <SettingsCard>
            <OrgCreationField values={values} onChange={handleChange} />
          </SettingsCard>
        </section>

        <section className="settings-width flex flex-col gap-3">
          <SectionHeader title="Security" />
          <ListCard label="Security">
            <ListRow
              title="Require a second step"
              description="Everyone adds a passkey or authenticator app. It confirms sensitive changes, not sign-in."
              trailing={
                <Switch
                  id={secondStepId}
                  label="Require a second step"
                  checked={values.requireSecondStep}
                  onCheckedChange={handleSecondStep}
                />
              }
            />
          </ListCard>
        </section>
      </form>
    </>
  )
}

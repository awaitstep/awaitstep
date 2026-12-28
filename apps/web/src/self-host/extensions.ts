import { ServerCog } from 'lucide-react'
import { SIGN_IN_REFUSALS, readInstancePublicRules } from '@awaitstep/ir/self-host'
import type { WebExtension } from '../extensions/types'
import { InstanceAssistantPage } from './components/instance-assistant-page'
import { AuditRecordingOff } from './components/audit-recording-off'
import { ChannelNotice } from './components/channel-notice'
import { InstanceFeaturesPage } from './components/instance-features-page'
import { InstanceGeneralPage } from './components/instance-general-page'
import { InstanceNotificationsPage } from './components/instance-notifications-page'
import { InstanceOwnersPage } from './components/instance-owners-page'
import { InstancePlatformPage } from './components/instance-platform-page'
import { InstanceSetupStep } from './components/instance-setup-step'
import { OwnerMissingNotice } from './components/owner-missing-notice'
import { INSTANCE_EXTENSION_ID } from './extension-id'
import { instanceData, readInstanceSession } from './rules'

// A self-hosted install's own dashboard features (Instance settings), as one
// extension: what `virtual:awaitstep/extensions` is when no extensions
// package is linked. A hosted build resolves that module to its own package,
// so none of this folder is in its bundle.

const TITLE = 'Instance settings'

const instance: WebExtension = {
  id: INSTANCE_EXTENSION_ID,
  accountPages: [
    { path: '', title: TITLE, component: InstanceGeneralPage },
    { path: 'features', title: TITLE, component: InstanceFeaturesPage },
    { path: 'platform', title: TITLE, component: InstancePlatformPage },
    { path: 'notifications', title: TITLE, component: InstanceNotificationsPage },
    { path: 'assistant', title: TITLE, component: InstanceAssistantPage },
    { path: 'owners', title: TITLE, component: InstanceOwnersPage },
  ],
  session: readInstanceSession,
  signIn: (info) => ({ inviteOnly: readInstancePublicRules(info)?.signups === 'invited' }),
  slots: {
    'account.menu': [
      {
        path: '',
        label: TITLE,
        icon: ServerCog,
        // Only whoever runs the install.
        shown: (session) => instanceData(session)?.owner === true,
      },
    ],
    'welcome.setup': InstanceSetupStep,
    'auth.refusals': SIGN_IN_REFUSALS,
    'audit.notice': AuditRecordingOff,
    'app.notice': OwnerMissingNotice,
    'home.notice': ChannelNotice,
  },
}

const extensions: readonly WebExtension[] = [instance]

/** A self-hosted install's switches change while it runs: the dashboard asks `GET /api/instance`. */
export const instanceInfo = undefined

/** A self-hosted install's pages load nothing from outside the app's own policy. */
export const contentSecurity = undefined

export default extensions

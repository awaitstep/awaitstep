// `@awaitstep/email/self-host`: emails only a self-hosted install sends
// (Instance settings). Never re-exported from the package's main entry.

import { formatDay, personLine, strong } from '../fragments.js'
import { fill, rendered, type RenderedEmail } from '../render.js'
import { OWNER_INVITE_HTML } from './templates/__generated__/owner-invite.js'

/** An instance owner invited this address to own the instance too: signing in with it makes them one. */
export async function renderOwnerInviteEmail(props: {
  /** The sign-in page. */
  url: string
  inviterName: string
  /** The invited address; the person must sign in with it. */
  to: string
  expiresAt: string
  appName?: string
  appUrl?: string
}): Promise<RenderedEmail> {
  const appName = props.appName ?? 'AwaitStep'
  const day = formatDay(props.expiresAt)
  const expires = day ? `Expires ${day}.` : 'Expires in 7 days.'
  const leadLine = `Sign in as ${props.to} to become an instance owner.`
  const html = fill(OWNER_INVITE_HTML, {
    __SIGN_IN_URL__: props.url,
    __PERSON_HTML__: personLine(
      props.inviterName,
      `${strong(props.inviterName)} invited you to own this instance`,
    ),
    __HEADLINE__: `${props.inviterName} invited you to own ${appName}`,
    __LEAD_LINE__: leadLine,
    __NOTE_LINE__: `${expires} Not expecting this? Ignore this email.`,
    __PREVIEW_LINE__: `${leadLine} ${expires}`,
    __FOOTER_NOTE__: '',
    __APP_NAME__: appName,
    __APP_URL__: props.appUrl ?? '',
  })
  return rendered(html, `${props.inviterName} invited you to own ${appName}`)
}

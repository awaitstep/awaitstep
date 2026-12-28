import Layout from '../../layout.js'
import { personLine, strong } from '../../fragments.js'
import { Actions, Headline, Lead, Note, PrimaryButton, Raw } from '../../components.js'

interface OwnerInviteEmailProps {
  url: string
  /** The inviter's initials and "… invited you to own this instance", markup built by the renderer. */
  personHtml: string
  headline: string
  leadLine: string
  noteLine: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** An instance owner invited this address to own the instance too. */
export function OwnerInviteEmail({
  url,
  personHtml,
  headline,
  leadLine,
  noteLine,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: OwnerInviteEmailProps) {
  return (
    <Layout
      preview={previewLine}
      appUrl={appUrl}
      appName={appName}
      label="Invite"
      footerNote={footerNote}
    >
      <Raw html={personHtml} />
      <Headline>{headline}</Headline>
      <Lead>{leadLine}</Lead>
      <Actions primary={<PrimaryButton href={url}>Sign in</PrimaryButton>} />
      <Note>{noteLine}</Note>
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
OwnerInviteEmail.PreviewProps = {
  url: 'https://flows.northwind.test/sign-in',
  personHtml: personLine(
    'Daniel Mensah',
    `${strong('Daniel Mensah')} invited you to own this instance`,
  ),
  headline: 'Daniel Mensah invited you to own AwaitStep',
  leadLine: 'Sign in as ama@northwind.test to become an instance owner.',
  noteLine: 'Expires 6 Dec. Not expecting this? Ignore this email.',
  previewLine: 'Sign in as ama@northwind.test to become an instance owner. Expires 6 Dec.',
  footerNote: '',
  appUrl: 'http://localhost:3004/static',
} satisfies OwnerInviteEmailProps

export default OwnerInviteEmail

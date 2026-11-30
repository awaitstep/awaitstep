import Layout from '../../layout.js'
import { Actions, Headline, Lead, Note, PrimaryButton } from '../../components.js'

interface OwnerInviteEmailProps {
  url: string
  headline: string
  leadLine: string
  noteLine: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** An instance owner invited this address to own the install too. */
export function OwnerInviteEmail({
  url,
  headline,
  leadLine,
  noteLine,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: OwnerInviteEmailProps) {
  return (
    <Layout preview={previewLine} appUrl={appUrl} appName={appName} footerNote={footerNote}>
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
  headline: 'Daniel Mensah invited you to own AwaitStep',
  leadLine: 'Sign in as ama@northwind.test to become an instance owner.',
  noteLine: 'Expires 6 Dec. Not expecting this? Ignore this email.',
  previewLine: 'Sign in as ama@northwind.test to become an instance owner. Expires 6 Dec.',
  footerNote: '',
  appUrl: 'http://localhost:3004/static',
} satisfies OwnerInviteEmailProps

export default OwnerInviteEmail

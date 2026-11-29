import Layout from '../layout.js'
import { Actions, Headline, Lead, Note, PrimaryButton } from '../components.js'

interface InvitationEmailProps {
  url: string
  headline: string
  leadLine: string
  noteLine: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T2 — an admin invited this address. */
export function InvitationEmail({
  url,
  headline,
  leadLine,
  noteLine,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: InvitationEmailProps) {
  return (
    <Layout preview={previewLine} appUrl={appUrl} appName={appName} footerNote={footerNote}>
      <Headline>{headline}</Headline>
      <Lead>{leadLine}</Lead>
      <Actions primary={<PrimaryButton href={url}>Accept invite</PrimaryButton>} />
      <Note>{noteLine}</Note>
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
InvitationEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/invite/abc',
  headline: 'Daniel Mensah invited you to Northwind',
  leadLine: 'You’ll join Sales in Project 101 (Editor).',
  noteLine: 'Expires 6 Dec. Sign in as ama@northwind.test to accept.',
  previewLine: 'You’ll join Sales in Project 101 (Editor). Expires 6 Dec.',
  footerNote: 'Sent to ama@northwind.test.',
  appUrl: 'http://localhost:3004/static',
} satisfies InvitationEmailProps

export default InvitationEmail

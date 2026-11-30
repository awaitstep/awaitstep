import Layout from '../layout.js'
import { detailRows } from '../fragments.js'
import { Actions, Headline, Lead, PrimaryButton, Raw } from '../components.js'

interface InviteRequestEmailProps {
  url: string
  orgName: string
  askerEmail: string
  /** Detail rows, markup built by the renderer. */
  rowsHtml: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** To an inviter: someone whose invite expired asked for a new one. */
export function InviteRequestEmail({
  url,
  orgName,
  askerEmail,
  rowsHtml,
  footerNote,
  appName,
  appUrl,
}: InviteRequestEmailProps) {
  return (
    <Layout
      preview={`Their invite to ${orgName} expired.`}
      appUrl={appUrl}
      appName={appName}
      label="Invite"
      footerNote={footerNote}
    >
      <Headline>{askerEmail} asked for a new invite</Headline>
      <Lead>Their invite to {orgName} expired. Send a new one from Members.</Lead>
      <Raw html={rowsHtml} />
      <Actions primary={<PrimaryButton href={url}>Open Members</PrimaryButton>} />
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
InviteRequestEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/settings/members',
  orgName: 'Northwind',
  askerEmail: 'kofi@northwind.test',
  rowsHtml: detailRows(
    [
      { label: 'Email', value: 'kofi@northwind.test' },
      { label: 'Organization', value: 'Northwind' },
    ],
    'above',
  ),
  footerNote: 'Sent because you invited people to Northwind.',
  appUrl: 'http://localhost:3004/static',
} satisfies InviteRequestEmailProps

export default InviteRequestEmail

import Layout from '../layout.js'
import { detailRows, personLine, strong } from '../fragments.js'
import { Actions, Headline, Note, PrimaryButton, Raw } from '../components.js'

interface InvitationEmailProps {
  url: string
  /** The inviter's initials and "… invited you to join", markup built by the renderer. */
  personHtml: string
  headline: string
  /** Organization, place, role and the invited address, markup built by the renderer. */
  rowsHtml: string
  noteLine: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T2 — an admin invited this address. */
export function InvitationEmail({
  url,
  personHtml,
  headline,
  rowsHtml,
  noteLine,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: InvitationEmailProps) {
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
      <Raw html={rowsHtml} />
      <Actions primary={<PrimaryButton href={url}>Accept invite</PrimaryButton>} />
      <Note>{noteLine}</Note>
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
InvitationEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/invite/abc',
  personHtml: personLine('Daniel Mensah', `${strong('Daniel Mensah')} invited you to join`),
  headline: 'Join Northwind on AwaitStep',
  rowsHtml: detailRows(
    [
      { label: 'Organization', value: 'Northwind' },
      { label: 'Workspace', value: 'Sales', sub: 'in Project 101' },
      { label: 'Your role', value: 'Editor' },
      { label: 'Invited email', value: 'ama@northwind.test' },
    ],
    'above',
  ),
  noteLine: 'Expires 6 Dec.',
  previewLine: 'You’ll join Sales as an editor. Expires 6 Dec.',
  footerNote: '',
  appUrl: 'http://localhost:3004/static',
} satisfies InvitationEmailProps

export default InvitationEmail

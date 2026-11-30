import Layout from '../layout.js'
import { detailRows, paragraph } from '../fragments.js'
import { Actions, Headline, Lead, PrimaryButton, Raw } from '../components.js'

interface AccessRequestEmailProps {
  /** Where the request waits, the Inbox. */
  url: string
  headline: string
  leadLine: string
  /** An edit request's message as a paragraph, markup built by the renderer; empty otherwise. */
  messageHtml: string
  rowsHtml: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T3 — someone asked a workspace manager for access. */
export function AccessRequestEmail({
  url,
  headline,
  leadLine,
  messageHtml,
  rowsHtml,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: AccessRequestEmailProps) {
  return (
    <Layout
      preview={previewLine}
      appUrl={appUrl}
      appName={appName}
      label="Needs your decision"
      footerNote={footerNote}
    >
      <Headline>{headline}</Headline>
      <Lead>{leadLine}</Lead>
      <Raw html={messageHtml} />
      <Raw html={rowsHtml} />
      <Actions primary={<PrimaryButton href={url}>Open request</PrimaryButton>} />
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
AccessRequestEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/inbox',
  headline: 'Kofi Boateng wants edit access to Sales',
  leadLine: 'They can view Sales today.',
  messageHtml: paragraph('“I need to fix the refund step before Friday.”'),
  rowsHtml: detailRows(
    [
      { label: 'Email', value: 'kofi@northwind.test' },
      { label: 'Project', value: 'Project 101' },
      { label: 'Role', value: 'Viewer', sub: '· today' },
    ],
    'above',
  ),
  previewLine: 'They can view Sales today. Open the request to decide.',
  footerNote: 'Sent because you manage access to Sales.',
  appUrl: 'http://localhost:3004/static',
} satisfies AccessRequestEmailProps

export default AccessRequestEmail

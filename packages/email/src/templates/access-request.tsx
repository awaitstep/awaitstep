import Layout from '../layout.js'
import { detailRows, paragraph } from '../fragments.js'
import { Actions, Headline, Lead, PrimaryButton, Raw } from '../components.js'

interface AccessRequestEmailProps {
  /** Where the request waits, the Inbox. */
  url: string
  headline: string
  leadLine: string
  /** The asker's own words, markup built by the renderer; empty when they wrote none. */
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
    <Layout preview={previewLine} appUrl={appUrl} appName={appName} footerNote={footerNote}>
      <Headline>{headline}</Headline>
      <Lead>{leadLine}</Lead>
      <Raw html={messageHtml} />
      <Actions primary={<PrimaryButton href={url}>Open request</PrimaryButton>} />
      <Raw html={rowsHtml} />
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
AccessRequestEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/inbox',
  headline: 'Kofi Boateng wants edit access to Sales',
  leadLine: 'They can view Sales today.',
  messageHtml: paragraph('“I need to fix the refund step before Friday.”'),
  rowsHtml: detailRows([
    { label: 'Email', value: 'kofi@northwind.test' },
    { label: 'Project', value: 'Project 101' },
  ]),
  previewLine: 'They can view Sales today. Open your Inbox to decide.',
  footerNote: 'Sent to ama@northwind.test.',
  appUrl: 'http://localhost:3004/static',
} satisfies AccessRequestEmailProps

export default AccessRequestEmail

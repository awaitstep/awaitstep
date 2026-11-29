import Layout from '../layout.js'
import { detailRows, link } from '../fragments.js'
import { Actions, Headline, Lead, Note, PrimaryButton, Raw } from '../components.js'

interface KeyExpiringEmailProps {
  url: string
  headline: string
  leadLine: string
  rowsHtml: string
  reviewHtml: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T5 — an API key or token is about to stop working. */
export function KeyExpiringEmail({
  url,
  headline,
  leadLine,
  rowsHtml,
  reviewHtml,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: KeyExpiringEmailProps) {
  return (
    <Layout preview={previewLine} appUrl={appUrl} appName={appName} footerNote={footerNote}>
      <Headline>{headline}</Headline>
      <Lead>{leadLine}</Lead>
      <Actions
        primary={<PrimaryButton href={url}>Create a new key</PrimaryButton>}
        secondaryHtml={reviewHtml}
      />
      <Raw html={rowsHtml} />
      <Note>A new key is shown once. Copy it when you create it.</Note>
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
KeyExpiringEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/settings/api-keys',
  headline: 'Your API key expires in 3 days',
  leadLine:
    '“CI deploy key” stops working on 2 Dec at 00:00 UTC. Create a new key and swap it in before then.',
  rowsHtml: detailRows([
    { label: 'Starts with', value: 'as_live_8f3k…', mono: true },
    { label: 'Reaches', value: 'Project 101', sub: 'read only' },
    { label: 'Last used', value: '2 hours ago' },
  ]),
  reviewHtml: link('https://app.awaitstep.dev/keys/1', 'Review key'),
  previewLine: '“CI deploy key” stops working on 2 Dec at 00:00 UTC.',
  footerNote: 'Sent to ama@northwind.test.',
  appUrl: 'http://localhost:3004/static',
} satisfies KeyExpiringEmailProps

export default KeyExpiringEmail

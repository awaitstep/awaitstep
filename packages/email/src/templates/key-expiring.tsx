import Layout from '../layout.js'
import { detailRows, link, status } from '../fragments.js'
import { Actions, Headline, Lead, PrimaryButton, Raw } from '../components.js'

interface KeyExpiringEmailProps {
  url: string
  /** "Expires 3 Nov" with its dot, markup built by the renderer. */
  statusHtml: string
  headline: string
  leadLine: string
  rowsHtml: string
  reviewHtml: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T5 — an access key or token is about to stop working. */
export function KeyExpiringEmail({
  url,
  statusHtml,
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
      <Raw html={statusHtml} />
      <Headline>{headline}</Headline>
      <Lead>{leadLine}</Lead>
      <Raw html={rowsHtml} />
      <Actions
        primary={<PrimaryButton href={url}>Create replacement</PrimaryButton>}
        secondaryHtml={reviewHtml}
      />
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
KeyExpiringEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/settings/api-keys',
  statusHtml: status('faint', 'Expires 2 Dec'),
  headline: 'Your access key expires in 3 days',
  leadLine: 'Requests with this key stop working on 2 Dec, 00:00 UTC.',
  rowsHtml: detailRows(
    [
      { label: 'Key', value: 'CI deploy key' },
      { label: 'Starts with', value: 'as_live_8f3k…', mono: true },
      { label: 'Reaches', value: 'Project 101', sub: 'read only' },
      { label: 'Last used', value: '2 hours ago' },
    ],
    'above',
  ),
  reviewHtml: link('https://app.awaitstep.dev/keys/1', 'Review key'),
  previewLine: 'Requests that use it stop working on 2 Dec. Create a replacement first.',
  footerNote: '',
  appUrl: 'http://localhost:3004/static',
} satisfies KeyExpiringEmailProps

export default KeyExpiringEmail

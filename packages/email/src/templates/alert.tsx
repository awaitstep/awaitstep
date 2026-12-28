import Layout from '../layout.js'
import { detailRows } from '../fragments.js'
import { Actions, Headline, Lead, PrimaryButton, Raw } from '../components.js'

interface AlertEmailProps {
  url: string
  headline: string
  leadLine: string
  rowsHtml: string
  buttonLabel: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** An alert to an organization's email channel: a failure, or something about to stop working. */
export function AlertEmail({
  url,
  headline,
  leadLine,
  rowsHtml,
  buttonLabel,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: AlertEmailProps) {
  return (
    <Layout
      preview={previewLine}
      appUrl={appUrl}
      appName={appName}
      label="Alert"
      footerNote={footerNote}
    >
      <Headline>{headline}</Headline>
      <Lead>{leadLine}</Lead>
      <Raw html={rowsHtml} />
      <Actions primary={<PrimaryButton href={url}>{buttonLabel}</PrimaryButton>} />
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
AlertEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/project-101/sales/workflows/1/runs/2',
  headline: 'order-processing failed at step “charge-card”',
  leadLine: 'Open the run to see what went wrong.',
  rowsHtml: detailRows(
    [
      { label: 'Where', value: 'Project 101 · Sales' },
      { label: 'Error', value: 'Stripe returned 402 card_declined' },
    ],
    'above',
  ),
  buttonLabel: 'See run',
  previewLine: 'Project 101 · Sales',
  footerNote:
    'Sent because Northwind sends alerts to this address. An owner or admin can change this under Notifications.',
  appUrl: 'http://localhost:3004/static',
} satisfies AlertEmailProps

export default AlertEmail

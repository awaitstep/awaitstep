import Layout from '../layout.js'
import { detailRows, link } from '../fragments.js'
import { Actions, Headline, Lead, Note, PrimaryButton, Raw } from '../components.js'

interface RunFailedEmailProps {
  url: string
  headline: string
  leadLine: string
  rowsHtml: string
  openWorkflowHtml: string
  /** Empty for a recovery. */
  noteLine: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T4 — a workflow run failed, or its runs pass again. */
export function RunFailedEmail({
  url,
  headline,
  leadLine,
  rowsHtml,
  openWorkflowHtml,
  noteLine,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: RunFailedEmailProps) {
  return (
    <Layout preview={previewLine} appUrl={appUrl} appName={appName} footerNote={footerNote}>
      <Headline>{headline}</Headline>
      <Lead>{leadLine}</Lead>
      <Actions
        primary={<PrimaryButton href={url}>See runs</PrimaryButton>}
        secondaryHtml={openWorkflowHtml}
      />
      <Raw html={rowsHtml} />
      <Note>{noteLine}</Note>
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
RunFailedEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/project-101/sales/runs',
  headline: 'order-processing failed at charge-card',
  leadLine: 'In Sales, Project 101.',
  rowsHtml: detailRows([
    { label: 'Error', value: 'Stripe returned 402 card_declined for customer cus_9f2', mono: true },
  ]),
  openWorkflowHtml: link('https://app.awaitstep.dev/wf', 'Open workflow'),
  noteLine: 'At most one email an hour for this workflow.',
  previewLine: 'Stripe returned 402 card_declined for customer cus_9f2',
  footerNote: 'Sent to ama@northwind.test.',
  appUrl: 'http://localhost:3004/static',
} satisfies RunFailedEmailProps

export default RunFailedEmail

import Layout from '../layout.js'
import { detailRows, link, runStrip, status } from '../fragments.js'
import { Actions, Headline, Lead, PrimaryButton, Raw } from '../components.js'

interface RunFailedEmailProps {
  url: string
  /** The dot and word above the headline, markup built by the renderer. */
  statusHtml: string
  headline: string
  leadLine: string
  /** One bar per recent run, markup built by the renderer; empty when the runs are not known. */
  stripHtml: string
  rowsHtml: string
  /** “See failed runs”, or “See runs” once they pass again. */
  buttonLabel: string
  openWorkflowHtml: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T4 — a workflow run failed, or its runs pass again. */
export function RunFailedEmail({
  url,
  statusHtml,
  headline,
  leadLine,
  stripHtml,
  rowsHtml,
  buttonLabel,
  openWorkflowHtml,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: RunFailedEmailProps) {
  return (
    <Layout
      preview={previewLine}
      appUrl={appUrl}
      appName={appName}
      label="Alert"
      footerNote={footerNote}
    >
      <Raw html={statusHtml} />
      <Headline>{headline}</Headline>
      <Lead>{leadLine}</Lead>
      <Raw html={stripHtml} />
      <Raw html={rowsHtml} />
      <Actions
        primary={<PrimaryButton href={url}>{buttonLabel}</PrimaryButton>}
        secondaryHtml={openWorkflowHtml}
      />
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
RunFailedEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/project-101/sales/runs',
  statusHtml: status('danger', 'Failing'),
  headline: 'order-processing is failing',
  leadLine: '3 of the last 4 runs failed.',
  stripHtml: runStrip([true, true, true, true, false, false, true, false]),
  buttonLabel: 'See failed runs',
  rowsHtml: detailRows(
    [
      { label: 'Workflow', value: 'order-processing' },
      { label: 'Workspace', value: 'Sales', sub: 'in Project 101' },
      { label: 'Failing step', value: 'charge-card' },
      { label: 'Error', value: 'Stripe returned 402 card_declined', mono: true },
      { label: 'Last failure', value: '5 minutes ago' },
    ],
    'above',
  ),
  openWorkflowHtml: link('https://app.awaitstep.dev/wf', 'Open workflow'),
  previewLine: 'Stripe returned 402 card_declined',
  footerNote: 'Sent because you created order-processing or manage its workspace.',
  appUrl: 'http://localhost:3004/static',
} satisfies RunFailedEmailProps

export default RunFailedEmail

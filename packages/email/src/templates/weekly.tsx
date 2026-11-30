import Layout from '../layout.js'
import { Actions, Headline, Lead, PrimaryButton, Raw } from '../components.js'
import { attentionList, busiestList, statsRow } from '../weekly-fragments.js'

interface WeeklyEmailProps {
  /** The Runs page. */
  url: string
  headline: string
  /** "24–30 Oct", the small word at the right of the header. */
  rangeLabel: string
  /** The three figures, markup built by the renderer. */
  statsHtml: string
  /** "Needs attention" and "Busiest workflows", markup built by the renderer; either may be empty. */
  listsHtml: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T8 — the week's runs in an organization. */
export function WeeklyEmail({
  url,
  headline,
  rangeLabel,
  statsHtml,
  listsHtml,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: WeeklyEmailProps) {
  return (
    <Layout
      preview={previewLine}
      appUrl={appUrl}
      appName={appName}
      label={rangeLabel}
      footerNote={footerNote}
    >
      <Headline>{headline}</Headline>
      <Lead>Across every project you can open.</Lead>
      <Raw html={statsHtml} />
      <Raw html={listsHtml} />
      <div aria-hidden="true" style={{ height: 30, lineHeight: '30px', fontSize: 0 }}>
        &nbsp;
      </div>
      <Actions primary={<PrimaryButton href={url}>Open Runs</PrimaryButton>} />
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
WeeklyEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/runs',
  headline: 'Your week in Northwind',
  rangeLabel: '23–29 Nov',
  statsHtml: statsRow([
    { label: 'Runs', value: '1,284', delta: '+12% vs last week', better: true },
    { label: 'Passed', value: '98.6%', delta: '+0.4 pts', better: true },
    { label: 'Failed', value: '18', delta: '−7 vs last week', better: true },
  ]),
  listsHtml:
    attentionList([
      { workflowName: 'Lead enrichment', detail: 'Sales · fails at Fetch company', failed: 12 },
      { workflowName: 'Invoice sync', detail: 'Finance · fails at Push to ledger', failed: 4 },
    ]) +
    busiestList([
      { workflowName: 'Provision account', runs: 412 },
      { workflowName: 'Lead enrichment', runs: 301 },
      { workflowName: 'Send receipts', runs: 190 },
    ]),
  previewLine: '1,284 runs, 18 failed.',
  footerNote: '',
  appUrl: 'http://localhost:3004/static',
} satisfies WeeklyEmailProps

export default WeeklyEmail

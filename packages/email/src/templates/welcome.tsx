import type { ReactNode } from 'react'
import Layout from '../layout.js'
import { strong } from '../fragments.js'
import { Actions, Headline, Lead, Note, PrimaryButton, TextLink } from '../components.js'
import { LIGHT, LINKS, SIZE } from '../theme.js'

interface WelcomeEmailProps {
  headline: string
  /** "You’re in <b>Acme Inc</b>. …", markup built by the renderer. */
  leadHtml: string
  connectUrl: string
  templatesUrl: string
  openUrl: string
  footerNote: string
  appName?: string
  appUrl?: string
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  const cell = {
    padding: '11px 0',
    borderBottom: `1px solid ${LIGHT.line}`,
    fontSize: SIZE.body,
    lineHeight: 1.5,
  }
  return (
    <tr>
      <td className="ae-faint ae-line" style={{ ...cell, width: 28, color: LIGHT.faint }}>
        {n}
      </td>
      <td className="ae-text ae-line" style={{ ...cell, color: LIGHT.text }}>
        {children}
      </td>
    </tr>
  )
}

/** T7 — the first sign-in to a new account. */
export function WelcomeEmail({
  headline,
  leadHtml,
  connectUrl,
  templatesUrl,
  openUrl,
  footerNote,
  appName = 'AwaitStep',
  appUrl,
}: WelcomeEmailProps) {
  return (
    <Layout
      preview="Three steps to your first workflow."
      appUrl={appUrl}
      appName={appName}
      footerNote={footerNote}
    >
      <Headline>{headline}</Headline>
      <Lead html={leadHtml} />
      <table
        role="presentation"
        width="100%"
        cellPadding={0}
        cellSpacing={0}
        className="ae-line"
        style={{
          borderCollapse: 'collapse',
          borderTop: `1px solid ${LIGHT.line}`,
          margin: '0 0 28px',
        }}
      >
        <tbody>
          <Step n={1}>
            <TextLink href={connectUrl}>Connect Cloudflare</TextLink>
          </Step>
          <Step n={2}>
            <TextLink href={templatesUrl}>Start from a template</TextLink>
          </Step>
          <Step n={3}>Deploy and watch it run</Step>
        </tbody>
      </table>
      <Actions primary={<PrimaryButton href={openUrl}>Open {appName}</PrimaryButton>} />
      <Note>
        Stuck? Read the <TextLink href={LINKS.quickstart}>quickstart</TextLink>.
      </Note>
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
WelcomeEmail.PreviewProps = {
  headline: 'Welcome, Ama',
  leadHtml: `You’re in ${strong('Northwind')}. Three steps to your first workflow:`,
  connectUrl: 'https://app.awaitstep.dev/northwind/settings/connections',
  templatesUrl: 'https://app.awaitstep.dev/northwind/projects',
  openUrl: 'https://app.awaitstep.dev',
  footerNote: 'Sent to ama@northwind.test.',
  appUrl: 'http://localhost:3004/static',
} satisfies WelcomeEmailProps

export default WelcomeEmail

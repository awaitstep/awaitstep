import type { ReactNode } from 'react'
import Layout from '../layout.js'
import { strong } from '../fragments.js'
import { Actions, Headline, Lead, PrimaryButton, TextLink } from '../components.js'
import { LIGHT, SIZE } from '../theme.js'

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

/** One numbered step: what to do, a line on why, and where to do it. */
function Step({
  n,
  title,
  children,
  action,
}: {
  n: number
  title: string
  children: ReactNode
  action?: ReactNode
}) {
  const cell = {
    padding: '15px 0',
    borderBottom: `1px solid ${LIGHT.line}`,
    verticalAlign: 'top',
  }
  const line = { margin: 0, lineHeight: 1.6 }
  return (
    <tr>
      <td
        className="ae-faint ae-line"
        style={{
          ...cell,
          width: 34,
          fontSize: SIZE.small,
          lineHeight: '24px',
          fontWeight: 600,
          color: LIGHT.faint,
        }}
      >
        {n}
      </td>
      <td className="ae-line" style={cell}>
        <p
          className="ae-text"
          style={{ ...line, fontSize: 15, fontWeight: 600, color: LIGHT.text }}
        >
          {title}
        </p>
        <p
          className="ae-muted"
          style={{ ...line, marginTop: 3, fontSize: SIZE.value, color: LIGHT.muted }}
        >
          {children}
        </p>
        {action && <p style={{ ...line, marginTop: 6, fontSize: SIZE.value }}>{action}</p>}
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
      preview="Three steps to a running workflow."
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
          margin: '0 0 30px',
        }}
      >
        <tbody>
          <Step
            n={1}
            title="Connect Cloudflare"
            action={<TextLink href={connectUrl}>Connect Cloudflare</TextLink>}
          >
            Connect your account so {appName} can deploy for you.
          </Step>
          <Step
            n={2}
            title="Build from a template"
            action={<TextLink href={templatesUrl}>Browse templates</TextLink>}
          >
            Pick a starter and change it to fit.
          </Step>
          <Step n={3} title="Deploy and watch it run">
            Every step shows up in Runs as it happens.
          </Step>
        </tbody>
      </table>
      <Actions primary={<PrimaryButton href={openUrl}>Open {appName}</PrimaryButton>} />
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
WelcomeEmail.PreviewProps = {
  headline: 'Welcome, Ama',
  leadHtml: `You’re in ${strong('Northwind')}. Three steps to a running workflow.`,
  connectUrl: 'https://app.awaitstep.dev/northwind/settings/connections',
  templatesUrl: 'https://app.awaitstep.dev/northwind/projects',
  openUrl: 'https://app.awaitstep.dev',
  footerNote: '',
  appUrl: 'http://localhost:3004/static',
} satisfies WelcomeEmailProps

export default WelcomeEmail

import Layout from '../layout.js'
import { detailRows, strong } from '../fragments.js'
import { Actions, Headline, Lead, Note, PrimaryButton, Raw } from '../components.js'
import { LIGHT, MONO, SIZE } from '../theme.js'

interface MagicLinkEmailProps {
  url: string
  /** "Sign in as …", markup built by the renderer. */
  leadHtml: string
  /** Device, place and time of the request, markup built by the renderer; may be empty. */
  rowsHtml: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T1 — the sign-in link. */
export function MagicLinkEmail({
  url,
  leadHtml,
  rowsHtml,
  footerNote,
  appName = 'AwaitStep',
  appUrl,
}: MagicLinkEmailProps) {
  return (
    <Layout
      preview="This link works once and expires in 5 minutes."
      appUrl={appUrl}
      appName={appName}
      footerNote={footerNote}
    >
      <Headline>Sign in to {appName}</Headline>
      <Lead html={leadHtml} />
      <Actions primary={<PrimaryButton href={url}>Sign in</PrimaryButton>} />
      <p
        className="ae-faint"
        style={{ margin: '28px 0 6px', fontSize: SIZE.small, lineHeight: 1.6, color: LIGHT.faint }}
      >
        Or paste this link:
      </p>
      <p
        className="ae-faint"
        style={{
          margin: 0,
          fontFamily: MONO,
          fontSize: SIZE.small,
          lineHeight: 1.6,
          color: LIGHT.faint,
          wordBreak: 'break-all',
        }}
      >
        {url}
      </p>
      <Raw html={rowsHtml} />
      <Note>Didn&apos;t ask for this? Ignore this email.</Note>
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
MagicLinkEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/api/auth/magic-link/verify?token=8f3kQx2LmZp90aVbTyUe4RwN',
  leadHtml: `Sign in as ${strong('ama@northwind.test')}. This link works once and expires in 5 minutes.`,
  rowsHtml: detailRows([
    { label: 'Requested from', value: 'Chrome on macOS' },
    { label: 'When', value: '29 Nov 2026, 10:47 UTC' },
  ]),
  footerNote: 'Sent to ama@northwind.test.',
  appUrl: 'http://localhost:3004/static',
} satisfies MagicLinkEmailProps

export default MagicLinkEmail

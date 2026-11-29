import Layout from '../layout.js'
import { detailRows } from '../fragments.js'
import { Actions, Headline, Lead, PrimaryButton, Raw } from '../components.js'

interface NewSignInEmailProps {
  url: string
  rowsHtml: string
  previewLine: string
  footerNote: string
  appName?: string
  appUrl?: string
}

/** T6 — a sign-in from a device the account hasn't used before. */
export function NewSignInEmail({
  url,
  rowsHtml,
  previewLine,
  footerNote,
  appName,
  appUrl,
}: NewSignInEmailProps) {
  return (
    <Layout preview={previewLine} appUrl={appUrl} appName={appName} footerNote={footerNote}>
      <Headline>A new device signed in to your account</Headline>
      <Lead>Not you? Sign that device out.</Lead>
      <Actions primary={<PrimaryButton href={url}>Review your sessions</PrimaryButton>} />
      <Raw html={rowsHtml} />
    </Layout>
  )
}

/** Sample values for the `pnpm dev` preview only. */
NewSignInEmail.PreviewProps = {
  url: 'https://app.awaitstep.dev/northwind/account/sessions',
  rowsHtml: detailRows([
    { label: 'Device', value: 'Chrome on Windows 11' },
    { label: 'Near', value: 'Rotterdam, NL (approximate)' },
    { label: 'When', value: '29 Nov 2026, 18:47 UTC' },
    { label: 'Signed in with', value: 'GitHub' },
  ]),
  previewLine: 'Chrome on Windows 11, 29 Nov 2026, 18:47 UTC. Not you? Sign that device out.',
  footerNote: 'Sent to ama@northwind.test.',
  appUrl: 'http://localhost:3004/static',
} satisfies NewSignInEmailProps

export default NewSignInEmail

import type { CSSProperties, ReactNode } from 'react'
import { Body, Container, Head, Html, Img, Link, Preview, Section } from 'react-email'
import { DARK_CSS, FONT, LIGHT, LINKS, SIZE, fontCss } from './theme.js'

interface LayoutProps {
  preview?: string
  appUrl?: string
  appName?: string
  /** The small word at the right of the header: "Alert", "Invite", "Security". */
  label?: string
  /** "Sent because …", for the mails that say why; empty otherwise. */
  footerNote: string
  children: ReactNode
}

const small: CSSProperties = {
  margin: 0,
  fontSize: SIZE.foot,
  lineHeight: 1.7,
  color: LIGHT.faint,
}

export default function Layout({
  children,
  preview,
  appUrl,
  appName = 'AwaitStep',
  label,
  footerNote,
}: LayoutProps) {
  const origin = appUrl || LINKS.site
  return (
    <Html lang="en" dir="ltr">
      <Head>
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
        <style>{fontCss(origin) + DARK_CSS}</style>
      </Head>
      {preview && <Preview>{preview}</Preview>}
      {/* The background sits on the container: react-email moves a body's inline style to a cell the dark class can't reach. */}
      <Body className="ae-page" style={{ margin: 0 }}>
        <Container
          className="ae-page"
          style={{
            width: '100%',
            maxWidth: 600,
            margin: '0 auto',
            padding: '40px 24px 56px',
            backgroundColor: LIGHT.page,
            color: LIGHT.text,
            fontFamily: FONT,
          }}
        >
          <table
            role="presentation"
            width="100%"
            cellPadding={0}
            cellSpacing={0}
            style={{ margin: '0 0 34px' }}
          >
            <tbody>
              <tr>
                <td style={{ verticalAlign: 'middle' }}>
                  <Img
                    src={`${origin}/logo.png`}
                    width="64"
                    height="30"
                    alt={appName}
                    style={{ display: 'block', fontFamily: FONT, fontSize: 15, color: LIGHT.text }}
                  />
                </td>
                {label && (
                  <td
                    align="right"
                    className="ae-faint"
                    style={{
                      verticalAlign: 'middle',
                      fontFamily: FONT,
                      fontSize: SIZE.foot,
                      color: LIGHT.faint,
                    }}
                  >
                    {label}
                  </td>
                )}
              </tr>
            </tbody>
          </table>
          {children}
          <Section
            className="ae-line"
            style={{ marginTop: 72, paddingTop: 26, borderTop: `1px solid ${LIGHT.line}` }}
          >
            <p className="ae-faint" style={{ ...small, marginBottom: 7 }}>
              <Link
                className="ae-faint"
                href={LINKS.docs}
                style={{ color: LIGHT.faint, textDecoration: 'underline' }}
              >
                Docs
              </Link>
            </p>
            <p className="ae-faint" style={{ ...small, marginBottom: 7 }}>
              {footerNote}
            </p>
            <p className="ae-faint" style={small}>
              &copy; {'__YEAR__'} {appName}
            </p>
          </Section>
        </Container>
      </Body>
    </Html>
  )
}

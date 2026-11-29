import type { CSSProperties, ReactNode } from 'react'
import { Body, Container, Head, Html, Img, Link, Preview, Section } from 'react-email'
import { DARK_CSS, FONT, LIGHT, LINKS, SIZE, fontCss } from './theme.js'

interface LayoutProps {
  preview?: string
  appUrl?: string
  appName?: string
  /** "Sent to a@b.test."; empty when the address isn't known. */
  footerNote: string
  children: ReactNode
}

const small: CSSProperties = {
  margin: 0,
  fontSize: SIZE.small,
  lineHeight: 1.6,
  color: LIGHT.faint,
}

export default function Layout({
  children,
  preview,
  appUrl,
  appName = 'AwaitStep',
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
            maxWidth: 520,
            margin: '0 auto',
            padding: '40px 24px 48px',
            backgroundColor: LIGHT.page,
            color: LIGHT.text,
            fontFamily: FONT,
          }}
        >
          <table role="presentation" cellPadding={0} cellSpacing={0} style={{ margin: '0 0 40px' }}>
            <tbody>
              <tr>
                <td style={{ verticalAlign: 'middle' }}>
                  <Img
                    src={`${origin}/logo-email.png`}
                    width="28"
                    height="28"
                    alt=""
                    style={{ display: 'block' }}
                  />
                </td>
                <td
                  className="ae-text"
                  style={{
                    paddingLeft: 10,
                    verticalAlign: 'middle',
                    fontFamily: FONT,
                    fontSize: SIZE.body,
                    fontWeight: 500,
                    color: LIGHT.text,
                  }}
                >
                  {appName}
                </td>
              </tr>
            </tbody>
          </table>
          {children}
          <Section
            className="ae-line"
            style={{ marginTop: 48, paddingTop: 24, borderTop: `1px solid ${LIGHT.line}` }}
          >
            <p className="ae-faint" style={{ ...small, marginBottom: 6 }}>
              {footerNote}
            </p>
            <p className="ae-faint" style={small}>
              <Link
                className="ae-faint"
                href={LINKS.docs}
                style={{ color: LIGHT.faint, textDecoration: 'underline' }}
              >
                Docs
              </Link>
              <span style={{ paddingLeft: 16 }}>
                &copy; {'__YEAR__'} {appName}
              </span>
            </p>
          </Section>
        </Container>
      </Body>
    </Html>
  )
}

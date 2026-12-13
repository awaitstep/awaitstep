import type { CSSProperties, ReactNode } from 'react'
import { Link } from 'react-email'
import { LIGHT, SIZE } from './theme.js'

export function Headline({ children }: { children: ReactNode }) {
  return (
    <h1
      className="ae-text"
      style={{
        margin: '0 0 14px',
        fontSize: SIZE.head,
        lineHeight: 1.35,
        fontWeight: 500,
        color: LIGHT.text,
      }}
    >
      {children}
    </h1>
  )
}

/** Carries markup built by the fragment helpers: the value is a placeholder at build time. */
export function Raw({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: html }} />
}

/** The one sentence under the headline. */
export function Lead({ children, html }: { children?: ReactNode; html?: string }) {
  const style: CSSProperties = {
    margin: '0 0 24px',
    fontSize: SIZE.body,
    lineHeight: 1.68,
    color: LIGHT.muted,
  }
  if (html !== undefined) {
    return <p className="ae-muted" style={style} dangerouslySetInnerHTML={{ __html: html }} />
  }
  return (
    <p className="ae-muted" style={style}>
      {children}
    </p>
  )
}

export function PrimaryButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      className="ae-btn"
      href={href}
      style={{
        display: 'inline-block',
        padding: '12px 24px',
        borderRadius: 8,
        backgroundColor: LIGHT.brand,
        color: LIGHT.onBrand,
        fontSize: 15,
        fontWeight: 600,
        lineHeight: '20px',
        textDecoration: 'none',
      }}
    >
      {children}
    </Link>
  )
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      className="ae-link"
      href={href}
      style={{ color: LIGHT.link, fontWeight: 500, textDecoration: 'underline' }}
    >
      {children}
    </Link>
  )
}

/** The primary button with an optional quieter link beside it; `secondaryHtml` is markup built by the renderer, empty when absent. */
export function Actions({
  primary,
  secondaryHtml,
}: {
  primary: ReactNode
  secondaryHtml?: string
}) {
  return (
    <div style={{ margin: 0 }}>
      {primary}
      {secondaryHtml !== undefined && (
        <span
          style={{ marginLeft: 18, fontSize: 15 }}
          dangerouslySetInnerHTML={{ __html: secondaryHtml }}
        />
      )}
    </div>
  )
}

/** The quiet paragraph under the actions and details. */
export function Note({ children, html }: { children?: ReactNode; html?: string }) {
  const style: CSSProperties = {
    margin: '24px 0 0',
    fontSize: SIZE.small,
    lineHeight: 1.62,
    color: LIGHT.faint,
  }
  if (html !== undefined) {
    return <p className="ae-faint" style={style} dangerouslySetInnerHTML={{ __html: html }} />
  }
  return (
    <p className="ae-faint" style={style}>
      {children}
    </p>
  )
}

/** The lined note for the one thing to do when something is wrong. */
export function Callout({ lead, children }: { lead: string; children: ReactNode }) {
  return (
    <div
      className="ae-danger-line"
      style={{
        margin: '0 0 26px',
        padding: '2px 0 2px 16px',
        borderLeft: `2px solid ${LIGHT.danger}`,
      }}
    >
      <p
        className="ae-muted"
        style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: LIGHT.muted }}
      >
        <span className="ae-text" style={{ fontWeight: 600, color: LIGHT.text }}>
          {lead}
        </span>{' '}
        {children}
      </p>
    </div>
  )
}

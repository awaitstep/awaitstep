/** Light is the base; dark overrides it by class. The tokens are the email boards' own. */
export const LIGHT = {
  brand: '#BDDB00',
  onBrand: '#0A0A0A',
  page: '#FFFFFF',
  text: '#121212',
  muted: '#525252',
  faint: '#737373',
  line: '#DBDBDB',
  rail: '#F4F4F5',
  link: '#5B6B00',
  ok: '#007338',
  danger: '#BB061E',
} as const

export const DARK = {
  brand: '#E1FF41',
  page: '#0A0A0A',
  text: '#F5F5F5',
  muted: '#A4A4A4',
  faint: '#8C8C8C',
  line: '#232323',
  rail: '#1B1B1B',
  link: '#E1FF41',
  ok: '#4EBE7D',
  danger: '#EF6567',
} as const

export const FONT =
  "Satoshi, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"
export const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/** The text sizes a mail uses, in px: headline, sentence, row value, row label, note, footer. */
export const SIZE = {
  head: 20,
  body: 15.5,
  value: 14.5,
  label: 13.5,
  small: 13,
  foot: 12.5,
} as const

/** Where the links that leave the app lead. */
export const LINKS = {
  docs: 'https://docs.awaitstep.dev',
  quickstart: 'https://docs.awaitstep.dev/getting-started/',
  site: 'https://awaitstep.dev',
} as const

/** Satoshi for the clients that load a font; the rest fall back to the system face. `appUrl` is the web app's origin. */
export function fontCss(appUrl: string): string {
  return `
@font-face {
  font-family: Satoshi;
  src: url(${appUrl}/fonts/Satoshi-Variable.woff2) format('woff2');
  font-weight: 300 900;
  font-style: normal;
  font-display: swap;
}
`
}

/** Dark overrides, keyed by the `ae-*` classes the layout and fragments carry. Clients that drop `<style>` keep the light inline colors. */
export const DARK_CSS = `
@media (prefers-color-scheme: dark) {
  .ae-page { background-color: ${DARK.page} !important; color: ${DARK.text} !important; }
  .ae-text { color: ${DARK.text} !important; }
  .ae-muted { color: ${DARK.muted} !important; }
  .ae-faint { color: ${DARK.faint} !important; }
  .ae-link { color: ${DARK.link} !important; }
  .ae-ok { color: ${DARK.ok} !important; }
  .ae-danger { color: ${DARK.danger} !important; }
  .ae-line { border-color: ${DARK.line} !important; }
  .ae-btn { background-color: ${DARK.brand} !important; }
  .ae-rail { background-color: ${DARK.rail} !important; }
  .ae-ok-bg { background-color: ${DARK.ok} !important; }
  .ae-danger-bg { background-color: ${DARK.danger} !important; }
  .ae-line-bg { background-color: ${DARK.line} !important; }
  .ae-danger-line { border-color: ${DARK.danger} !important; }
}
`

/** Inline `style="…"` text for the HTML fragments built outside React. */
export function styleAttr(style: Record<string, string | number>): string {
  return Object.entries(style)
    .map(([key, value]) => `${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${value}`)
    .join(';')
}

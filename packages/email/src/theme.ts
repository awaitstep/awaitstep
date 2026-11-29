/** Light is the base; dark overrides it by class. */
export const LIGHT = {
  brand: '#E1FF41',
  onBrand: '#0A0A0A',
  page: '#FFFFFF',
  text: '#14161A',
  muted: '#4C535E',
  faint: '#69707B',
  line: '#EEF0F2',
  link: '#5B6B00',
} as const

export const DARK = {
  page: '#0D0E11',
  text: '#ECEDEE',
  muted: '#A2A8B0',
  faint: '#8A9099',
  line: '#1E2126',
  link: '#E1FF41',
} as const

export const FONT =
  "Satoshi, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"
export const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/** The three text sizes a mail uses, in px. */
export const SIZE = { head: 20, body: 15, small: 13 } as const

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
  .ae-line { border-color: ${DARK.line} !important; }
}
`

/** Inline `style="…"` text for the HTML fragments built outside React. */
export function styleAttr(style: Record<string, string | number>): string {
  return Object.entries(style)
    .map(([key, value]) => `${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${value}`)
    .join(';')
}

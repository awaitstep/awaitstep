/**
 * The pointer over the hero: a small fighter pointing up and left like an arrow, its nose the
 * click point, drawn in the page's colours. `raw` reads a colour token's value.
 */
export function shipCursor(raw: (name: string) => string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <g transform="rotate(-45 16 16) translate(0 2)">
      <path d="M13.5 25 L12 29 L14.5 27 Z M18.5 25 L20 29 L17.5 27 Z" fill="${raw('--warn')}"/>
      <path d="M16 1 L19 10 L19 15 L28 21 L28 24 L19 21 L18.5 25 L13.5 25 L13 21 L4 24 L4 21 L13 15 L13 10 Z"
        fill="${raw('--color-ink-2')}" stroke="${raw('--color-paper')}" stroke-width="1"/>
      <path d="M4 21 L13 15.5 L13 17.5 L4 23 Z M28 21 L19 15.5 L19 17.5 L28 23 Z" fill="${raw('--color-accent')}"/>
      <path d="M16 6 L17.5 10 L17.5 13 L14.5 13 L14.5 10 Z" fill="${raw('--tone-blue')}"/>
    </g>
  </svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 4 4, auto`
}

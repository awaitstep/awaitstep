// Puts the built local canvas page (apps/web, `build:local-canvas`) inside this
// package's dist, where `awaitstep dev` serves it from. The page is drawn with
// the dashboard's own components, so it is built there and only copied here.
import { cp, rm, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const from = fileURLToPath(new URL('../../../apps/web/dist-local-canvas', import.meta.url))
const to = fileURLToPath(new URL('../dist/canvas', import.meta.url))

const built = await stat(`${from}/index.html`).catch(() => null)
if (!built) {
  console.error(
    'The local canvas page is not built. Run: pnpm --filter @awaitstep/web build:local-canvas',
  )
  process.exit(1)
}
await rm(to, { recursive: true, force: true })
await cp(from, to, { recursive: true })

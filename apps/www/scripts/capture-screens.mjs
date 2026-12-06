/**
 * Re-shoots the dashboard screenshots the product pages use (src/assets/product/pages/), from a
 * running dashboard, signed in, in its dark theme, at 1440x900 and 2x.
 *
 *   AWAITSTEP_SESSION=<better-auth.session_token cookie value> BROWSER=/path/to/chrome \
 *   ORG=<org slug> PROJECT=<project slug> WORKSPACE=<workspace slug> \
 *   WORKFLOW=<a deployed workflow with runs> RUN=<one of its runs> \
 *   WAIT_WORKFLOW=<a workflow with a wait_for_purchase node and a purchased step> \
 *   node apps/www/scripts/capture-screens.mjs apps/www/scripts/screens.json apps/www/src/assets/product/pages
 *
 * APP is the dashboard's origin (default http://localhost:3000). Copy the cookie from the
 * browser's dev tools while signed in. `{NAME}` in a path is the environment variable NAME. Each
 * entry names the file, the path to open and optional actions: `{ "click": "<selector>" }` or
 * `{ "text": "<text>" }` to click, `{ "key": "Escape" }`, each followed by `wait` milliseconds.
 * A local address in the page's text is written as Cloud's: run addresses as
 * run.awaitstep.dev/run, everything else as app.awaitstep.dev.
 */
import { readFileSync, mkdirSync } from 'node:fs'
import puppeteer from 'puppeteer-core'

const [listPath, outDir] = process.argv.slice(2)
const session = process.env.AWAITSTEP_SESSION
const browserPath = process.env.BROWSER
if (!listPath || !outDir || !session || !browserPath) {
  console.error(
    'usage: AWAITSTEP_SESSION=… BROWSER=… node capture-screens.mjs <screens.json> <out dir>',
  )
  process.exit(1)
}
const fill = (path) =>
  path.replace(/\{([A-Z_]+)\}/g, (_, name) => {
    if (!process.env[name]) throw new Error(`${path}: set ${name}`)
    return process.env[name]
  })
const app = new URL(process.env.APP || 'http://localhost:3000')
const shots = JSON.parse(readFileSync(listPath, 'utf8'))
mkdirSync(outDir, { recursive: true })

const browser = await puppeteer.launch({
  executablePath:
    process.env.BROWSER || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--hide-scrollbars'],
})
await browser.setCookie({
  // better-auth prefixes its cookies with __Secure- on https.
  name: `${app.protocol === 'https:' ? '__Secure-' : ''}better-auth.session_token`,
  secure: app.protocol === 'https:',
  value: session,
  domain: app.hostname,
  path: '/',
  httpOnly: true,
})
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
for (const shot of shots) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 })
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
  try {
    await page.goto(new URL(fill(shot.url), app).toString(), {
      waitUntil: 'networkidle0',
      timeout: 45_000,
    })
    for (const action of shot.actions ?? []) {
      const selector = action.text ? `::-p-text(${action.text})` : action.click
      if (selector) {
        await page.waitForSelector(selector, { timeout: 10_000 })
        await page.click(selector)
      }
      if (action.key) await page.keyboard.press(action.key)
      await sleep(action.wait ?? 800)
    }
    await sleep(shot.wait ?? 1500)
    // React may split one string over several text nodes, so whole runs of text are rewritten.
    await page.evaluate(
      ({ origin, host }) => {
        const rewrite = (text) =>
          text
            .replaceAll(`${origin}/api/run`, 'https://run.awaitstep.dev/run')
            .replaceAll(`${host}/api/run`, 'run.awaitstep.dev/run')
            .replaceAll(origin, 'https://app.awaitstep.dev')
            .replaceAll(host, 'app.awaitstep.dev')
        for (const el of document.body.querySelectorAll('*')) {
          const nodes = [...el.childNodes]
          if (!nodes.length || nodes.some((n) => n.nodeType !== Node.TEXT_NODE)) continue
          if (el.textContent.includes(host)) el.textContent = rewrite(el.textContent)
        }
        for (const input of document.querySelectorAll('input, textarea'))
          if (input.value.includes(host)) input.value = rewrite(input.value)
      },
      { origin: app.origin, host: app.host },
    )
    await page.screenshot({ path: `${outDir}/${shot.name}.png` })
    console.log('ok', shot.name)
  } catch (error) {
    failed++
    console.error('failed', shot.name, error.message.split('\n')[0])
  }
  await page.close()
}
await browser.close()
process.exit(failed ? 1 : 0)

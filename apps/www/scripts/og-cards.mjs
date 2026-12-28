/**
 * Renders the site's share cards (public/og/<name>.png, 1200x630) as text cards: the wordmark,
 * the page's name (the home card: the hero's two lines) and one line, over the canvas dot grid.
 * The README banner (docs/images/banner.png) is not one of these: it is the promo picture made
 * with the product video.
 *
 *   BROWSER=/path/to/chrome node apps/www/scripts/og-cards.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

if (!process.env.BROWSER) {
  console.error('usage: BROWSER=/path/to/chrome node og-cards.mjs')
  process.exit(1)
}

const CARDS = [
  [
    'home',
    'Build &amp; run<br>durable <em>workflows</em>.',
    'Design them on a canvas or write them in TypeScript. Open source.',
  ],
  ['build', 'Build', 'Design it on a canvas. Write it in TypeScript.'],
  ['run', 'Deploy and run', 'Ship, roll back, and see every step of every run.'],
  ['api', 'API and agents', 'Scoped access keys, a REST API and agent skills.'],
  ['self-host', 'Self-host', 'Open source, on your own server.'],
]

const font = readFileSync(
  new URL('../../../packages/theme/src/fonts/Satoshi-Variable.woff2', import.meta.url),
).toString('base64')
const outDir = new URL('../public/og/', import.meta.url)

const html = (title, line) => `<!doctype html><html><head><style>
@font-face { font-family: Satoshi; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 300 900; }
* { margin: 0; box-sizing: border-box; }
body { position: relative; width: 1200px; height: 630px; overflow: hidden; background: #0a0a0a; color: #f5f5f5; font-family: Satoshi; }
.grid { position: absolute; inset: 0 0 0 38%; background-image: radial-gradient(#2a2a2a 1.3px, transparent 1.6px); background-size: 22px 22px; -webkit-mask-image: linear-gradient(to right, transparent, #000 40%); }
.mark { position: absolute; left: 80px; top: 78px; display: flex; align-items: center; gap: 14px; font-size: 30px; font-weight: 650; letter-spacing: -0.02em; }
.mark svg { width: 56px; height: 27px; fill: #e1ff41; }
h1 { position: absolute; left: 80px; top: 205px; font-size: 96px; font-weight: 600; line-height: 1.05; letter-spacing: -0.035em; }
h1 em { font-style: normal; color: #e1ff41; }
p { position: absolute; left: 80px; bottom: 80px; color: #bdbdbd; font-size: 28px; }
</style></head><body><div class="grid"></div>
<div class="mark"><svg viewBox="0 0 80 38"><rect width="52" height="10" rx="2"/><rect x="14" y="14" width="52" height="10" rx="2" opacity=".62"/><rect x="28" y="28" width="52" height="10" rx="2" opacity=".32"/></svg>AwaitStep</div>
<h1>${title}</h1><p>${line}</p></body></html>`

const browser = await puppeteer.launch({
  executablePath:
    process.env.BROWSER || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
})
const page = await browser.newPage()
await page.setViewport({ width: 1200, height: 630 })
for (const [name, title, line] of CARDS) {
  await page.setContent(html(title, line), { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: fileURLToPath(new URL(`${name}.png`, outDir)) })
  console.log('ok', name)
}
await browser.close()

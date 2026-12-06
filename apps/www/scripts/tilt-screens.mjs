/**
 * Gives flat dashboard screenshots the look of the home page's: the screen leans back 35 degrees,
 * its sides fade out and its lower part fades away, on a transparent ground, so the file sits on
 * any background with no CSS transform. Run it on the output of capture-screens.mjs:
 *
 *   BROWSER=/path/to/chrome node apps/www/scripts/tilt-screens.mjs <flat dir> <out dir> [name…]
 *
 * With names, only those files (without .png) are tilted.
 */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'

const [inDir, outDir, ...only] = process.argv.slice(2)
const browserPath = process.env.BROWSER
if (!inDir || !outDir || !browserPath) {
  console.error('usage: BROWSER=… node tilt-screens.mjs <flat dir> <out dir> [name…]')
  process.exit(1)
}

/** Measured from the home page's step screenshots (68f2afd6). */
const LOOK = {
  /** How far the screen leans back. */
  angle: 35,
  /** Viewing distance, as a multiple of the screen's width: smaller leans harder. */
  distance: 2.2,
  /** Each side fades over this share of the width. */
  side: 0.05,
  /** The fade to nothing starts this far down the screen. */
  fadeFrom: 0.5,
}

const names = readdirSync(inDir)
  .filter((f) => f.endsWith('.png'))
  .map((f) => f.slice(0, -4))
  .filter((n) => !only.length || only.includes(n))
mkdirSync(outDir, { recursive: true })

const browser = await puppeteer.launch({ executablePath: browserPath, headless: true })
const page = await browser.newPage()
let failed = 0
for (const name of names) {
  try {
    const file = readFileSync(join(inDir, `${name}.png`))
    // A PNG's width and height sit at bytes 16 and 20; the page must be sized before layout.
    await page.setViewport({
      width: Math.ceil(file.readUInt32BE(16) * 1.4),
      height: Math.ceil(file.readUInt32BE(20) * 1.2),
    })
    const src = `data:image/png;base64,${file.toString('base64')}`
    const box = await page.evaluate(
      async ({ src, look }) => {
        const img = new Image()
        img.src = src
        await img.decode()
        const w = img.naturalWidth
        const h = img.naturalHeight
        const side = `${look.side * 100}%`
        document.body.innerHTML = ''
        document.body.style.cssText = 'margin:0;background:transparent'
        const stage = document.createElement('div')
        stage.style.cssText = `width:${w * 1.4}px;height:${h * 1.2}px;display:grid;place-items:center;perspective:${w * look.distance}px`
        img.style.cssText = [
          `width:${w}px`,
          `height:${h}px`,
          `transform:rotateX(${look.angle}deg)`,
          `mask-image:linear-gradient(to right,transparent,#000 ${side},#000 calc(100% - ${side}),transparent),linear-gradient(#000 ${look.fadeFrom * 100}%,transparent)`,
          'mask-composite:intersect',
        ].join(';')
        stage.append(img)
        document.body.append(stage)
        const r = img.getBoundingClientRect()
        return { x: r.x, y: r.y, width: r.width, height: r.height }
      },
      { src, look: LOOK },
    )
    await page.screenshot({
      path: join(outDir, `${name}.png`),
      omitBackground: true,
      clip: {
        x: Math.floor(box.x),
        y: Math.floor(box.y),
        width: Math.ceil(box.width),
        height: Math.ceil(box.height),
      },
    })
    console.log('ok', name)
  } catch (error) {
    failed++
    console.error('failed', name, error.message.split('\n')[0])
  }
}
await browser.close()
process.exit(failed ? 1 : 0)

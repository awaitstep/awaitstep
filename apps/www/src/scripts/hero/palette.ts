import { Color, SRGBColorSpace } from 'three'

/**
 * The page's colour tokens, read for the scene. They are oklch, which three.js cannot parse, so
 * each is painted on a one-pixel canvas and read back as sRGB.
 */
export function readPalette(root: HTMLElement) {
  const css = getComputedStyle(root)
  const raw = (name: string) => css.getPropertyValue(name).trim()
  const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const color = (name: string) => {
    const value = raw(name)
    if (!pixel || !value) return new Color(0xffffff)
    pixel.clearRect(0, 0, 1, 1)
    pixel.fillStyle = value
    pixel.fillRect(0, 0, 1, 1)
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data
    return new Color().setRGB(r / 255, g / 255, b / 255, SRGBColorSpace)
  }
  return {
    raw,
    color,
    tone: {
      ship: color('--color-accent'),
      hull: color('--app-muted-ink'),
      cockpit: color('--tone-blue'),
      ok: color('--ok'),
      fail: color('--fail'),
      warn: color('--warn'),
      step: color('--tone-step'),
      timing: color('--tone-timing'),
      paper: color('--color-paper'),
      muted: color('--app-muted-ink'),
      star: color('--color-ink-2'),
    },
  }
}

export type Palette = ReturnType<typeof readPalette>

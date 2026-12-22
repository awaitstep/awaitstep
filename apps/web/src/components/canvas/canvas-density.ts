import { createContext, useContext } from 'react'
import type { CanvasDensity } from '../../stores/canvas-layout-store'

/** How the canvas around a node draws its steps. The Code and run previews keep the default. */
export const CanvasDensityContext = createContext<CanvasDensity>('detailed')

export function useCanvasDensity(): CanvasDensity {
  return useContext(CanvasDensityContext)
}

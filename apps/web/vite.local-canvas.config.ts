import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// The local canvas: one static page drawn with the dashboard's canvas
// components, for a program on the person's own computer to serve. It has no
// router, no server rendering and no session; it is built on its own.
export default defineConfig({
  root: fileURLToPath(new URL('./src/local-canvas', import.meta.url)),
  base: './',
  publicDir: false,
  plugins: [tailwindcss(), react()],
  build: {
    outDir: fileURLToPath(new URL('./dist-local-canvas', import.meta.url)),
    emptyOutDir: true,
  },
})

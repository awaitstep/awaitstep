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
  resolve: {
    // A node's settings are the dashboard's, which ask for the installed extensions. The page on
    // a person's computer has a self-hosted install's own and never a wrapping workspace's.
    alias: {
      'virtual:awaitstep/extensions': fileURLToPath(
        new URL('./src/self-host/extensions.ts', import.meta.url),
      ),
    },
  },
  build: {
    outDir: fileURLToPath(new URL('./dist-local-canvas', import.meta.url)),
    emptyOutDir: true,
  },
})

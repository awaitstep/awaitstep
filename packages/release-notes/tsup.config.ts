import { defineConfig } from 'tsup'
import { readReleaseNotes, RELEASE_NOTES_DIR, SELF_HOST_NOTES_DIR } from './src/read-fs'

// The notes are read once, here, and end up as plain data in `dist`: whatever
// imports it (a Node bundle, a Worker, tsx, a test) needs no loader and no
// disk. A fragment that does not parse fails the build; while watching it is
// reported and left out. A dev server shows a new fragment once it restarts.
export default defineConfig((options) => {
  const onInvalid = options.watch ? (error: Error) => console.error(error.message) : undefined
  return {
    entry: ['src/index.ts', 'src/self-host.ts'],
    format: ['esm'],
    dts: !process.env.NO_DTS,
    // Watch rebuilds run beside the app dev servers; cleaning dist here
    // makes them import a missing module at startup.
    clean: !options.watch,
    sourcemap: true,
    // Apart, so a hosted build never carries the self-hosted notes.
    splitting: false,
    define: {
      __CORE_NOTES__: JSON.stringify(readReleaseNotes(RELEASE_NOTES_DIR, onInvalid)),
      __SELF_HOST_NOTES__: JSON.stringify(readReleaseNotes(SELF_HOST_NOTES_DIR, onInvalid)),
    },
  }
})

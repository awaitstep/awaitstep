import { defineConfig } from 'tsup'

// Neither build cleans `dist`: they run side by side, and one would delete what the other wrote. The `build`
// script empties it first; a watch never does (the app dev servers beside it would import a missing module).
export default defineConfig([
  {
    entry: ['src/index.ts', 'src/codegen/generate.ts', 'src/oauth-permissions.ts'],
    format: ['esm'],
    dts: !process.env.NO_DTS,
    clean: false,
    sourcemap: true,
  },
  {
    // The run tracker as a module for a Worker that hosts trackers itself (a runner of many workflows): the
    // same source a deployed workflow's bundle carries. The bundle's alias for the rules is the SDK here
    // (`imports` in package.json), for this build and for whoever reads its types.
    entry: { 'run-tracker': 'src/runtime/tracker/run-tracker-object.ts' },
    format: ['esm'],
    tsconfig: 'src/runtime/tracker/tsconfig.json',
    dts: !process.env.NO_DTS,
    // The rules stay the SDK's own module: a host that journals with the SDK has one copy of them.
    external: ['cloudflare:workers', '#awaitstep/run-tracker/index'],
    clean: false,
    sourcemap: true,
  },
])

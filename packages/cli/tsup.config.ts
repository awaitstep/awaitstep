import { defineConfig } from 'tsup'

export default defineConfig((options) => ({
  entry: ['src/index.ts', 'src/cli.ts'],
  format: ['esm'],
  dts: !process.env.NO_DTS,
  // Watch rebuilds run beside the app dev servers; cleaning dist here
  // makes them import a missing module at startup.
  clean: !options.watch,
  sourcemap: true,
  // Only the provider's editor types are used: text, built in so the command needs none of the
  // provider's deploy tooling installed.
  noExternal: ['@awaitstep/provider-cloudflare'],
}))

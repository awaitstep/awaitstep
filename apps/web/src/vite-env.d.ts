/// <reference types="vite/client" />

// Resolved by `extensionsPlugin` (src/extensions/vite-plugin.ts).
declare module 'virtual:awaitstep/extensions' {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports -- an ambient module cannot `import` a relative path
  const extensions: readonly import('./extensions/types').WebExtension[]
  export default extensions
  /**
   * What `GET /api/instance` would answer, stated at build time by a package
   * whose instance is fixed: the dashboard then never asks. Absent (undefined)
   * means ask.
   */
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports -- as above
  export const instanceInfo: import('./extensions/instance-features').StatedInstance | undefined
  /** Outside origins the package's pages load from, for the page policy. Absent means none. */
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports -- as above
  export const contentSecurity: import('./extensions/types').ExtensionContentSecurity | undefined
}

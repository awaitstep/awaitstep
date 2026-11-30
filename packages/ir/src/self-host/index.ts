// `@awaitstep/ir/self-host`: what only a self-hosted install has (Instance
// settings). Never re-exported from the package's main entry, so nothing a
// hosted service imports reaches it.

export * from './instance-settings.js'
export * from './audit.js'

import { describe, it, expect, vi } from 'vitest'
import type { AppExtension } from '../types.js'
import {
  loadExtensionsPackage,
  type ExtensionsPackageLoader,
} from '../lib/extensions-package-fs.js'

const PACKAGE = '@awaitstep/test-extensions'
const LINKED_DIR = '/work/cloud/packages/extensions'
const LINKED = `${LINKED_DIR}/src/api.ts`
const INSTALLED_DIR = '/home/me/node_modules/@awaitstep/test-extensions'
const NONE = { extensions: [] }

/**
 * A loader whose package folder is `packageDir` (real path), resolving to the
 * entry `realPath`, which exports `exported` as its default.
 */
function loaderAt(
  realPath: string,
  exported: unknown,
  overrides: Partial<ExtensionsPackageLoader> & { packageDir?: string } = {},
): ExtensionsPackageLoader & { load: ReturnType<typeof vi.fn> } {
  return {
    findPackage: async () => '/work/cloud/node_modules/@awaitstep/test-extensions',
    resolve: () => `file://${realPath}`,
    realpath: async (path) =>
      path.startsWith('/work/cloud/node_modules/') ? (overrides.packageDir ?? LINKED_DIR) : path,
    load: vi.fn(async () => ({ default: exported })),
    ...overrides,
  } as ExtensionsPackageLoader & { load: ReturnType<typeof vi.fn> }
}

describe('loadExtensionsPackage', () => {
  it('finds a package installed up the tree, and refuses it when it is a registry copy', async () => {
    // hono is a real dependency here, so it sits in node_modules.
    await expect(loadExtensionsPackage('hono')).rejects.toThrow(/not linked from source/)
  })

  it('does not resolve or load anything when the package is absent', async () => {
    const resolve = vi.fn()
    const loader = loaderAt(LINKED, NONE, { findPackage: async () => null, resolve })
    await expect(loadExtensionsPackage(PACKAGE, loader)).resolves.toEqual({
      linked: false,
      extensions: [],
      disabled: [],
    })
    expect(resolve).not.toHaveBeenCalled()
    expect(loader.load).not.toHaveBeenCalled()
  })

  it.each([
    ['a symlink that lands in node_modules', LINKED, '/elsewhere/node_modules/pkg'],
    [
      'a folder under Node_Modules in another case',
      '/home/me/Node_Modules/pkg/index.js',
      '/home/me/Node_Modules/pkg',
    ],
    ['an installed package whose entry lands outside its folder', '/home/me/x.js', INSTALLED_DIR],
  ])('refuses %s', async (_, entry, packageDir) => {
    const loader = loaderAt(entry, NONE, { packageDir })
    await expect(loadExtensionsPackage(PACKAGE, loader)).rejects.toThrow(/not linked from source/)
    expect(loader.load).not.toHaveBeenCalled()
  })

  it('loads the default export of a package linked from source', async () => {
    const extensions: AppExtension[] = [{ id: 'one' }, { id: 'two' }]
    const resolve = vi.fn(() => `file://${LINKED}`)
    const loader = loaderAt(LINKED, { extensions }, { resolve })
    await expect(loadExtensionsPackage(PACKAGE, loader)).resolves.toEqual({
      linked: true,
      extensions,
      disabled: [],
    })
    expect(resolve).toHaveBeenCalledWith(`${PACKAGE}/api`)
    expect(loader.load).toHaveBeenCalledWith(`file://${LINKED}`)
  })

  it('refuses a copy installed under node_modules without resolving or running it', async () => {
    const resolve = vi.fn(() => `file://${INSTALLED_DIR}/index.js`)
    const loader = loaderAt(`${INSTALLED_DIR}/index.js`, NONE, {
      packageDir: INSTALLED_DIR,
      resolve,
    })
    await expect(loadExtensionsPackage(PACKAGE, loader)).rejects.toThrow(/not linked from source/)
    expect(resolve).not.toHaveBeenCalled()
    expect(loader.load).not.toHaveBeenCalled()
  })

  it('refuses a linked package whose entry is outside its folder or in its own node_modules', async () => {
    for (const entry of ['/work/other/index.ts', `${LINKED_DIR}/node_modules/evil/index.js`]) {
      const loader = loaderAt(entry, NONE)
      await expect(loadExtensionsPackage(PACKAGE, loader)).rejects.toThrow(/not linked from source/)
      expect(loader.load).not.toHaveBeenCalled()
    }
  })

  it('throws when an installed package cannot be resolved, rather than running without it', async () => {
    const broken = Object.assign(new Error(`Cannot find module '/work/cloud/src/index.ts'`), {
      code: 'ERR_MODULE_NOT_FOUND',
    })
    const loader = loaderAt(LINKED, NONE, {
      resolve: () => {
        throw broken
      },
    })
    await expect(loadExtensionsPackage(PACKAGE, loader)).rejects.toBe(broken)
  })

  it('throws when an installed package fails to load', async () => {
    const loader = loaderAt(LINKED, NONE, {
      load: async () => {
        throw new Error('SyntaxError in extension')
      },
    })
    await expect(loadExtensionsPackage(PACKAGE, loader)).rejects.toThrow(/SyntaxError/)
  })

  it('refuses a default export that is not a well-formed extensions object, the old bare list included', async () => {
    const invalid = [
      [],
      { id: 'one' },
      null,
      { extensions: {} },
      { extensions: [], disabled: 'playground' },
      { extensions: [], oauthReturnPath: 42 },
      { extensions: [], database: 'sqlite' },
      { extensions: [], database: true },
      { extensions: [], makeFirstPlace: {} },
    ]
    for (const exported of invalid) {
      await expect(loadExtensionsPackage(PACKAGE, loaderAt(LINKED, exported))).rejects.toThrow(
        /must export \{ extensions: \[\.\.\.\], disabled\?: \[\.\.\.\], oauthReturnPath\?: '\/…', database\?: 'postgres', makeFirstPlace\?: function, assistant\?: object, agentApps\?: object \}/,
      )
    }
  })

  it('returns the OAuth return path, and refuses one that is not a web app path', async () => {
    const named = loaderAt(LINKED, {
      extensions: [],
      oauthReturnPath: '/{org}/integrations',
    })
    await expect(loadExtensionsPackage(PACKAGE, named)).resolves.toEqual({
      linked: true,
      extensions: [],
      disabled: [],
      oauthReturnPath: '/{org}/integrations',
    })
    const offsite = loaderAt(LINKED, { extensions: [], oauthReturnPath: '//evil.test/{org}' })
    await expect(loadExtensionsPackage(PACKAGE, offsite)).rejects.toThrow(/is not valid/)
  })

  it('marks a package that runs on Postgres only', async () => {
    const pg = loaderAt(LINKED, { extensions: [], database: 'postgres' })
    await expect(loadExtensionsPackage(PACKAGE, pg)).resolves.toEqual({
      linked: true,
      extensions: [],
      disabled: [],
      postgresOnly: true,
    })
  })

  it('returns the switched-off features, each once, in list order', async () => {
    const loader = loaderAt(LINKED, {
      extensions: [],
      disabled: ['connections.apiTokens', 'playground', 'connections.ui'],
    })
    await expect(loadExtensionsPackage(PACKAGE, loader)).resolves.toEqual({
      linked: true,
      extensions: [],
      disabled: ['playground', 'connections.ui', 'connections.apiTokens'],
    })
  })

  it('refuses an unknown switch name rather than starting with the feature on', async () => {
    const loader = loaderAt(LINKED, { extensions: [], disabled: ['playgrond'] })
    await expect(loadExtensionsPackage(PACKAGE, loader)).rejects.toThrow(
      /Unknown feature switch "playgrond"/,
    )
  })
})

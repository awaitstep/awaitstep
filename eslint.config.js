import eslint from '@eslint/js'
import tseslint from 'typescript-eslint'
import unusedImports from 'eslint-plugin-unused-imports'

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/.turbo/**'],
  },
  {
    plugins: {
      'unused-imports': unusedImports,
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'unused-imports/no-unused-imports': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  // Prevent Node-only APIs from leaking into shared code. Only entry files
  // and files explicitly suffixed with -fs are allowed to use node: imports
  // or child_process. This ensures the codebase stays Workers-compatible.
  {
    files: ['apps/api/src/**/*.ts', 'apps/web/src/**/*.ts', 'packages/*/src/**/*.ts'],
    ignores: [
      '**/entry/**',
      '**/*-fs.ts',
      '**/__tests__/**',
      '**/scripts/**',
      'apps/web/src/worker.ts',
      'apps/web/src/lib/cf-context.ts',
      'packages/node-cli/**',
      // A command-line tool: reading and writing the developer's disk is its job.
      'packages/cli/**',
      'packages/provider-cloudflare/**',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['node:*'],
              message: 'node: imports are only allowed in entry files and *-fs.ts files',
            },
            { group: ['child_process'], message: 'child_process is only allowed in entry files' },
          ],
        },
      ],
    },
  },
  // A self-hosted install's own features stay out of every other build: core
  // code never imports a `self-host` module. Only the self-hosted entry
  // points do (and the web build's fallback, in vite.config.ts). A separate
  // rule from no-restricted-imports, which later blocks replace per file.
  {
    files: [
      'apps/api/src/**/*.{ts,tsx}',
      'apps/web/src/**/*.{ts,tsx}',
      'packages/*/src/**/*.{ts,tsx}',
    ],
    ignores: [
      '**/self-host/**',
      '**/__tests__/**',
      'apps/api/src/entry/serve.ts',
      // The self-host entry's setup, shared by its main process and workers.
      'apps/api/src/entry/serve-setup.ts',
      'apps/api/src/entry/dev.ts',
      'apps/api/src/entry/worker.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          'ImportDeclaration',
          'ImportExpression',
          'ExportNamedDeclaration',
          'ExportAllDeclaration',
        ].map((node) => ({
          selector: `${node}[source.value=/self-host/]`,
          message:
            'Only the self-hosted entry points import self-host code: a hosted build must not bundle it.',
        })),
      ],
    },
  },
  // A workflow's pages call the API through the client bound to their URL's
  // project (`useApi()` / `useQueries()`), never the module client, which
  // follows the old switcher. Repeats the node: patterns: a later
  // no-restricted-imports replaces the earlier one for these files.
  {
    files: [
      'apps/web/src/components/{canvas,ide,workflow-detail,deploy,monitoring,overview,workflows}/**/*.{ts,tsx}',
      'apps/web/src/components/dashboard/use-workflow-actions.ts',
      'apps/web/src/hooks/**/*.{ts,tsx}',
    ],
    ignores: ['**/__tests__/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['node:*'],
              message: 'node: imports are only allowed in entry files and *-fs.ts files',
            },
            { group: ['child_process'], message: 'child_process is only allowed in entry files' },
            {
              group: ['**/lib/api-client'],
              importNames: ['api', 'projectUrl'],
              message: 'Use useApi() so calls follow the URL’s project, not the switcher’s.',
            },
            {
              group: ['**/lib/queries'],
              importNames: ['queries'],
              message: 'Use useQueries() so calls follow the URL’s project, not the switcher’s.',
            },
          ],
        },
      ],
    },
  },
)

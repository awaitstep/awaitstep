# Type checking

The editor type-checks code. `source/check`, deploy and test sessions do not.
The check's `checked` list has no type check, a deploy only strips types, and a
type error can therefore pass every API gate and still show in the Code view.
Read this when a change touches TypeScript, when the user asks whether code is
type-safe, or when a handler or step example needs typing.

## What the editor checks

- **The editor** is Monaco's TypeScript service. In Code view the workflow's
  project files and generated files form one program, and the Problems list
  shows the diagnostics. In the canvas, step-code editors get the same service
  and the generated per-workflow declarations, but no project-wide problems.
- **The base compiler options** are fixed: target ES2022, lib ES2022 +
  WebWorker (`webworker`, `webworker.iterable`, `webworker.asynciterable`),
  module ESNext, `moduleResolution` Bundler, `resolveJsonModule` and
  `allowArbitraryExtensions` on, `allowJs` on, `checkJs` off, `strict` off,
  `noEmit` on and `moduleDetection: force`. A JSON project file is declared as
  `<name>.d.json.ts` from its contents, so `import data from '#app/data/x.json'`
  is typed.
- **Resolution** maps `#app/*`, `#awaitstep/*` and `#modules/*` to the
  workflow's files (and Library modules) the way the deploy's `imports` does.
  The Cloudflare runtime and binding types load when the project uses
  Cloudflare syntax (`#awaitstep/cloudflare` or `cloudflare:*`); npm packages
  get declarations from the type registry.
- **The generated workflow types** declare a global `Env` (from the workflow's
  variables, `runtime.env` declarations and bindings), one typed `const` per
  node output, and the step scope names. `source/check` never sees these.

## `tsconfig.json`

A root `tsconfig.json` or `jsconfig.json` is optional (the starter is
`{ "compilerOptions": {} }`). Only these strictness switches are read from it:

`strict`, `noImplicitAny`, `strictNullChecks`, `strictFunctionTypes`,
`strictPropertyInitialization`, `noImplicitReturns`, `noImplicitOverride`,
`noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`,
`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `checkJs`.

Its `paths`, `lib`, `types`, `module`, `include` and the rest are ignored:
the workspace owns those so the generated modules and Workers types stay in the
program. Set `strict` here when the user wants the editor to enforce it; it
changes only what the editor reports, never a deploy or a test session.

## What an agent can and cannot report

- There is no API or CLI type-check call. `POST /source/check` is not one,
  and `checked` will not list `types`.
- Write the contract types explicitly anyway (see the step-code reference in
  `awaitstep-workflows`): `env: Env`, `event` typed with the generated
  `Inputs` where a Trigger node exists, and a local type for the upstream
  `inputs` the step reads. Do not rely on the editor to catch a mistake you can
  see by reading the code.
- When you report a result, say `source/check` passed, not that the code is
  type-safe. If the user's editor shows an error, treat it as real: the type
  service sees the same files and generated declarations described here.

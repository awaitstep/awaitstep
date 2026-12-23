# AwaitStep — Claude Code Rules

Team process (reviews, approvals, planning in Shortcut, issues, QA notes, shared code style)
lives in the private AwaitStep office and is imported below. Without office access the import is
skipped; the rules in this file still hold.

@~/apps/awaitstep-office/rules/team.md

## E2E recipe (backend steps that add or change endpoints)

- A `sonnet` subagent builds the Docker image from the host dist, brings up the container(s) and
  exercises every new or changed endpoint with real HTTP calls on both dialects, following the
  Docker e2e recipe in the AwaitStep reference (`/new-story` says where it lives).

## Git

- Branch from `dev`; never commit directly to `main` or `dev`. All pull requests target `dev`, not `main`.
- **Commit prefixes decide what gets released (release-please).** A `feat:`, a `fix:` or anything breaking (`!`, or `BREAKING CHANGE:` in the body) opens the next release and appears in its changelog. `chore:`, `refactor:`, `docs:`, `ci:`, `perf:` and `test:` ship with that release but open none on their own, unless breaking or carrying a `Release-As:` line. Use `feat:` only for genuinely new user-facing features. Bug fixes, improvements to existing features, refactors, and internal changes should use `fix:`, `refactor:`, `chore:`, or `perf:`.
- **The version is a beta counter.** `release-please-config.json` sets `"versioning": "prerelease"`. While the version on `main` is `2.0.0-beta.N`, every release raises only the counter (`2.0.0-beta.1`, `2.0.0-beta.2`, …), whatever the prefix. Once it has moved past `X.0.0` (say `2.0.1-beta.0`), a `fix:` still raises the counter, a `feat:` moves the minor (`2.1.0-beta.0`) and a breaking change the major. Betas are cut on `main` by release-please only; the manual Pre-release workflow on `dev` cuts `alpha` builds.
- **Stable promotion is automatic and leaves release-please in step.** `promote-release.yml` promotes the latest beta on `main` once it is 72 hours old (a manual run promotes immediately). It tags the beta's commit as stable, requires the beta image's signature and retags that same digest for the stable version, `latest` and `stable`, then writes the stable changelog, manifest and package versions and closes any open release pull request. There is no hand bump or `Release-As` follow-up: release-please starts the next beta from the stable version. Stable images are never rebuilt.

## Code Quality

- Run `pnpm build` and `pnpm test:affected` before considering any task complete. Fix failures before moving on. It runs only the tests your changes reach (changed test files plus tests importing changed files) and skips `packages/db`. Do not run the full `pnpm test` or the db suite locally: CI runs them. A pull request to `dev` runs the tests of the packages it changes and of every package that depends on them (db included when it changes); a pull request to `main` runs the full suite (`.github/workflows/ci.yml` lists the paths that skip tests altogether). Run `pnpm test:affected --with-db` only when the user asks.
- Run `pnpm lint` after writing new code. Fix lint errors immediately, don't leave them for later.
- Never leave `console.log` debugging statements in committed code. Use proper logging if needed.
- Prefer explicit types over `any`. If `any` is truly unavoidable, use `// eslint-disable-next-line` with a comment explaining why.
- Never inline multi-statement functions or conditional logic in JSX props. Extract them to named handler functions (e.g. `handleClose`, `handleSave`) defined above the return statement.
- **`useEffect` is the last resort — not the default.** If you can compute something from props/state/loader data, do it in the component body or `useMemo`. If you're syncing stores from loader data, do it synchronously before render. Only use `useEffect` for genuine side effects that must happen after paint (DOM measurements, subscriptions, timers). Read: https://react.dev/learn/you-might-not-need-an-effect

## UI Components

- **The shared kit first.** `apps/web/src/components/ui/` is where every primitive lives — `Button`, `Input`, `Textarea`, `Select`, `FormField`, `Label`, `Switch`, `SegmentedTabs`, `Tabs`, `Dialog`, `Tooltip`, and the rest. Before writing markup for a control, find and use the component that already exists.
- **One-off controls.** If the kit has no equivalent, add the generic control to `apps/web/src/components/ui/` when it can be reused; keep a truly one-off layout inline in the feature component. Never re-implement a kit primitive with raw elements in feature code, and never restyle a feature with ad-hoc markup where a kit component fits.
- **Feature components compose, they do not redefine.** Domain shapes (a labelled field row, a settings row) belong in a feature component built from kit parts.

## API Endpoints

- When adding a new publicly exposed API endpoint, always add a corresponding entry to the playground endpoint catalog (`apps/web/src/lib/playground-endpoints.ts`) and update the API reference docs (`docs/api-reference.md`).

## Architecture

- All shared types and interfaces belong in their respective package (`@awaitstep/ir`, `@awaitstep/codegen`, etc.) — never duplicate type definitions across packages.
- Packages must not have circular dependencies. Dependency flow: `ir` → `codegen` → `provider-*`. Both `db` and `auth` are standalone.
- Every public function/type in a package must be re-exported from the package's `src/index.ts` barrel file.
- New packages follow the existing pattern: `package.json` (with build/test/lint/type-check scripts), `tsconfig.json` (extending tooling/tsconfig), `src/index.ts`.
- App code must be runtime-agnostic — no `process.env`, Node-specific APIs, or platform-specific code in app logic. All config is injected via dependency injection. Entry points (e.g. `serve.ts` for Node, Workers entry for CF) are the only files that read environment variables and initialize platform-specific resources (DB connections, etc.). The app factory (`createApp`) receives everything it needs as parameters.
- Provider-specific logic (API calls, credential checks, deploy validation) must live in `packages/provider-[name]`, never in API routes or app code. API routes call methods on the `WorkflowProvider` interface — adding a new provider should only require a new provider package.
- **This repo is the base AwaitStep Cloud is built on.** Cloud lives in a separate repo (stories labelled `cloud` in Shortcut) that wraps this one and reuses most of it (the API, the dashboard, code generation, the Cloudflare provider's build) for a runtime of its own. General code here must stay open to being extended from outside, without being copied:
  - When a function assumes something only this edition has (a real Cloudflare account to deploy to, a Worker per workflow, one fixed way to resolve a name), take that as an option, an injected dependency or a flag on the interface it already receives, with today's behaviour as the default.
  - Keep the opening generic: name nothing of Cloud in code or comments, and never put Cloud's own logic here. Describe the case, not the caller ("a deployer that puts nothing on an account").
  - A step added inside a long function is how this usually breaks: a new API call at the end of `deploy`, a new field a caller must now supply. Before adding one, ask whether a caller with its own deployer, no account, or its own data would still work, and add the option in the same change.
  - **Anything a wrapper reuses must be replaceable, not only configurable.** Some interfaces here can't work as they are under a different runtime (no account, no Worker per workflow, its own storage or runner), so a wrapper has to swap the implementation, not just pass a flag. Code against an interface and receive the implementation by injection (`createApp` deps, providers, runners, stores); build defaults with factories that accept overrides of single methods; export the default implementation's building blocks so a wrapper can reuse most of it and replace one part. Never construct a concrete implementation inside shared code, keep it in a module-level singleton, or import it directly where an injected one could be used.
  - When you add or change such an interface, check that a caller with its own implementation still compiles and runs without copying oss code, and keep the default behaviour unchanged.
- Route files (`routes/**/*.tsx`) are thin orchestrators — they define the `Route`, render a layout skeleton, and compose sub-components. Business logic, mutations, queries, and non-trivial UI belong in `/components/<domain>/` sub-components. A route file should rarely exceed ~80 lines. Sub-components access Zustand stores directly rather than receiving data through prop drilling from the page.

## Registry Nodes

- **Multi-version nodes use the overrides method — never duplicate `node.json` across versions.** Shared config lives in `registry/nodes/<id>/base.json`; each version contributes a small `registry/nodes/<id>/<version>/overrides.json` with only `version`, `description`, and any fields that change. The canonical example is `registry/nodes/google-gemini/`. Match its file structure 1:1 when bumping or adding a version.
- Templates are per-version (`<version>/template.ts` or `<version>/templates/<provider>.ts`) — there is no template inheritance. Copy from the previous version and apply the change.
- **Every node has `base.json` + per-version `overrides.json`; the latest version carries `docsUrl` and the current retry metadata in its `overrides.json`.** Do not put `version` or `description` in `base.json`; older versions stay frozen.
- Validate the registry without generating anything: `pnpm --filter @awaitstep/registry validate`. It checks merge/semver, definition schema, action/config/env agreement, template parsing, imports, forbidden APIs, and output shapes. The PR workflow runs it plus the registry tests.
- **Never run `registry/scripts/build-index.ts` locally.** CI (`.github/workflows/registry-index.yml`) regenerates `<version>/node.json` and `registry/index.json` on push to `main` and opens an auto-merge PR. Do NOT stage `node.json` or `index.json` — only `base.json`, `overrides.json`, and templates.
- For step-by-step guidance when versioning a node, use the `/version-node` skill.

## Page Data (HIGHEST PRIORITY)

- **Every page gets the data it renders, no more.** Before a page or component fetches anything, write down what it shows; the request returns exactly that shape. Violations are treated as bugs.
- **This section applies to every page, sheet, dialog and panel that reads from the backend**, existing ones included. A page may split its data into several sub-requests, one per section; each pulls only what its section renders.
- **One endpoint, one purpose.** A read endpoint serves one component or page section and is named for that use. Never borrow another screen's endpoint because it happens to contain the field you need, and never widen an endpoint for a second consumer: add a new one, however many there end up being. The same section drawn on two screens is one use and shares its endpoint.
- **Reuse happens on the backend, never in the frontend.** Endpoints that need the same data share SQL fragments, query builders, access checks and row mappers behind them. The frontend never assembles a view by joining several responses, never picks fields out of a wider one, and never shares a query key between components that need different shapes.
- **Nothing is fetched until it is needed.** A component owns its read and makes it when it renders. Shared wrappers (page frames, providers, "overview" hooks) never load data on behalf of children that may not use it: no bag-of-everything render props, no provider that loads a catalogue for one lookup, no `enabled`/`withX` flags to switch off parts of a shared loader.
- **Split by lifetime as well as by section.** Data that changes (a run's status, polled or streamed) and data that does not (its version's graph) are separate endpoints, so refreshing one never resends the other. Sections whose reads are independent load in parallel: an endpoint takes the ids the URL already has and resolves the rest in its own joins, rather than waiting for another response to supply an id.
- **Dashboard endpoints are not the public API.** An endpoint shaped for a screen gets no `key(...)` mapping in `routes/index.ts`, so no API key reaches it, and can change with that screen. Resource endpoints that API keys can call keep a stable contract, are documented, and are not used as a screen's data source; both call the same backend code.
- **Never fetch a list to show a count, a sum, or "the first few".** A stat card, badge or "N items · first 2 chips" summary is served by an endpoint that computes it in SQL (`COUNT`, `SUM`, `LIMIT n`) — e.g. a page's `…/summary` or `…/stats` endpoint — not by `list.length` or `list.slice(0, 2)` on the client.
- **Send only what shows at this moment.** Closed things send their marker, not their content: the rail's Inbox badge and What's new dot are one request and one statement answering `{ unread, whatsNew }`; opening Inbox fetches the notifications, opening What's new fetches the notes. Work out markers (counts, "is there anything new") on the backend, never by sending the data behind them.
- **One summary request per page section, not one request per source.** When a section combines several sources (members + keys + variables + shared items), one endpoint builds the whole section in one statement (subqueries / `json_object`), per "Database Queries" below.
- **Full lists are fetched only where the full list is rendered**, and then paginated. The list endpoint stays for the list page; it is not reused as a counter elsewhere.
- **A page that renders the list can count it.** When the same screen shows both the list and its count (a table plus "N active", filter-pill counts over the loaded rows), fetch the list once and derive the count from it; no separate stats request.
- **A count on the page, the list behind a click → split them.** When the page shows only the count and the items appear in a modal, popover, inactive tab or sub-screen, the count comes with the page's own data (its summary endpoint), and the full list is fetched by the modal/tab/sub-screen when it opens (`enabled: open`).
- **No app-wide fetches on mount.** Shell/layout code (top bar, sidebar, wrappers) fetches only what the shell itself renders; lists a popover or switcher shows are fetched when it opens.
- **Responses carry only what the viewer may see.** Select explicit columns — never return whole rows (`select()` / `returning()` with no column list, spreading a db row into JSON). Secrets and secret-derived values (credential values, key hashes, encrypted blobs, secret env values) never leave the API; other people's personal data (emails, IPs, sessions) is sent only where the viewer's role allows; scope (org/project/workspace membership) is enforced in the query's joins and `WHERE`, never by filtering a wider result in JS.
- When reviewing a page, check its network log against what it renders — a response field the page never reads is a finding.

## Database Queries (HIGHEST PRIORITY)

- **NEVER chain sequential `await` calls when a single SQL query can do the same work.** If you need data from table A to query table B, use a JOIN — not two round trips. This applies to validation checks (e.g. "fetch project then check membership") — combine them into one query with `INNER JOIN`. Violations of this rule are treated as bugs.
- Prefer Drizzle's `.select().from().innerJoin().where()` chain over raw SQL. Use raw `sql` template literals only when the query builder can't express the query.
- Filter at the SQL layer (`WHERE`, `LIMIT`, `MAX`) — never fetch all rows and filter/reduce in JS.
- **Do every transformation on the SQL side when it can be done there.** If the caller needs a JSON structure, build it in the statement (`json_object` / `json_group_array`, `json_build_object` / `json_agg`) so JS does no shaping work. Checks go the same way: "does this workflow belong to that workspace, and is the requester in the organization that owns it" is one statement with the checks in its joins and `WHERE`, never several queries judged in JS.
- **A write that depends on what was just read is one atomic unit, guarded in SQL.** Read-check-write in JS races: two requests both pass the check and the second silently overwrites the first. Put the check in the write itself (`UPDATE … WHERE ir = <the value you compared>`, `INSERT … SELECT … WHERE`, a unique index that makes the loser fail) and run statements that must land together through `atomically` / `atomicallyReturning` (`packages/db/src/adapters/atomic.ts`), which picks a transaction or D1's `batch` per driver (D1 has no interactive transactions, so never `await` between reads and writes expecting isolation). Treat a guard that matched no row as a conflict and say so to the caller. The model is the workflow version save (`apps/api/src/lib/version-save.ts`, `packages/db/src/adapters/version-saves.ts`): the canvas IR is written only if the row still holds the IR the save compared, a new version number loses to a concurrent one on the unique index, and the files, usage and call rows that follow are guarded on the version still holding that text. Apply it to every save, counter, status change and "only one may…" rule.

## Testing

- **Test business logic and critical paths, nothing else.** Write a test when breaking the code would lose someone's work, corrupt saved data, break a deploy or a run, let someone see or do what they shouldn't, or count a limit or a charge wrongly. That means: IR validation and migration, generated code, provider deploy logic, save, draft and pending-edit flows, runs and schedules, sign-in and session, API keys, scope and isolation, limits and billing, and the database queries that enforce access.
- **No tests for anything else:** dev tooling and scripts (dev servers, tunnels, local helpers), build and CI glue, the marketing site, docs, loading skeletons, layout, copy, toasts, settings pages, navigation, the shell, kit components, banners, and formatters or thin wrappers with no rules of their own. Check these by running them (the command, the build, a browser) and say how in the QA notes.
- A new module gets a test file only when it holds logic of the first kind. "Every module has a test" is not a rule here.
- A review finding gets a regression test only when the bug is in business logic or a critical path. Otherwise fix it and say how the fix was checked.
- When a change touches an area, delete its tests that don't meet this rule; don't update them to keep them passing.
- Tests should be self-contained — no test should depend on another test's side effects or execution order.
- Use descriptive test names that explain the expected behavior, not the implementation.
- **UI tests (`.test.tsx`, DOM) only in critical areas:** save, draft and pending-edit flows (lost work); canvas and Code edits that change the saved graph or generated code; deploy; sign-in/sign-out and session; key creation; scope and isolation. Everything else (settings pages, navigation, shell, kit components, banners, layout, copy, toasts) gets no UI test. Put the logic in a plain `.ts` module and unit-test that instead.
- A test protects behaviour someone would notice breaking. One test per behaviour, with `it.each` tables over one test per input; never the same behaviour tested again at a second level.

## Release Notes (What's new)

- What's new and the changelog show **only what matters, grouped by month**, never the commit log. A note is written only for a **major product feature** (something new people will use, or a change that reshapes how they use something they already know) or a **critical fix** (lost work, a broken deploy or run, security, data shown to the wrong person). Everything else gets **no** note: improvements, hints, limits, refusals on save, internal hardening and smaller fixes. GitHub's release notes already list every change.
- **Read the month first.** Before writing a note, read the current month's notes. A change to a feature already noted this month goes into that note (a sentence or a point), not a new one. A month shows **at most 8 notes** (app and self-host together; the release-notes tests fail above 8): when it is full, a new note goes in only if it matters more than the month's weakest note, which is then removed. Otherwise no note.
- **One change per note:** the title names the change, the body is one or two sentences. The note is a fragment in `apps/web/release-notes/<slug>.md` (copy `_template.md.example`); its `kind` picks its form: `launch` (screenshot, paragraph, 2–4 `- ` points with optional **bold leads**, link), `feature` (paragraph and link), `short` (one or two sentences, no picture, tagged `improved` or `fixed` only). **Launches are rare: at most 2 a month**, for the month's biggest changes (the release-notes tests check it); everything else new is a `feature`. A launch always has a screenshot; a feature adds one only when the picture shows something the text can't. Screenshots are a `.webp` under 200 KB in `apps/web/public/whats-new/`, with `imageAlt:`, and no real names, emails or keys in frame; the release-notes tests check this.
- Date a note when the work landed (the commit that completed it), not when the note was written; its month comes from that date (UTC). The file name is the note's id — never rename it once shipped. What's new bundles the newest whole months within 20 notes.

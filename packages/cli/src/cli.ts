#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { emitKeypressEvents } from 'node:readline'
import { createInterface } from 'node:readline/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { lowercaseAll } from './lowercase.js'
import { drawChecklist, pressKey, readKey, type Checklist, type ChecklistRow } from './checklist.js'
import { canvasWorkflows, startCanvasServer } from './canvas-server.js'
import {
  bringLibraryAll,
  checkAll,
  fetchAll,
  localWorkflows,
  pullAll,
  newWorkflow,
  pushAll,
  statusAll,
  type LibraryLine,
} from './commands.js'
import { CONFIG_FILE, parseConfig, type CliConfig, workflowsRoot } from './config.js'
import { InstanceError, httpInstance, type Instance } from './instance.js'
import { projectChoices, readNames, readPick, withProjects } from './projects-pick.js'
import { readWorkflowDir, refuseLinks } from './workflow-dir.js'
import {
  authorizationUrl,
  discover,
  exchangeCode,
  needsRefresh,
  newChallenge,
  readCallback,
  refreshTokens,
  registerClient,
  type Fetch,
} from './sign-in.js'
import { readCommandLine } from './command-line.js'
import { commandHelp, groupHelp, overview } from './help.js'
import { readTokens, removeTokens, tokenFile, writeTokens } from './token-store.js'
import { NO_PROGRESS, plain, startProgress, type Step } from './progress.js'
import { createRemoteNodeRegistry, findingNodeName } from '@awaitstep/ir'
import { DEFAULT_REGISTRY_URL } from '@awaitstep/storage'
import {
  LOCK_FILE,
  addNode,
  installLocked,
  installedBundle,
  keepCanvas,
  lastCanvas,
  localDefinitions,
  readLock,
  writeLock,
  nodesBehind,
  nodesToInstall,
  readNodeSpec,
  removeNode,
  type NodeLock,
  type NodeOutcome,
} from './nodes.js'
import {
  TYPES_DIR,
  writeEditorTypes,
  writeWorkflowTypes,
  type EditorTypesResult,
} from './editor-types.js'

/** Drawn while a command talks to the instance; only on a terminal, and never into piped output. */
const progress =
  process.stderr.isTTY && process.env.TERM !== 'dumb'
    ? startProgress(process.stderr, !process.env.NO_COLOR)
    : NO_PROGRESS
// Output piped into a program that stops reading (`| head`): the command still finishes its
// work and keeps its exit code, it only has no one left to tell.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error
})
const say = (line: string) => {
  progress.done()
  process.stdout.write(plain(line) + '\n')
}
const fail = (line: string): never => {
  progress.done()
  process.stderr.write(plain(line) + '\n')
  process.exit(1)
}

/** The config file of this folder or the nearest one above it. */
async function loadConfig(): Promise<{ config: CliConfig; root: string; file: string }> {
  let dir = process.cwd()
  for (;;) {
    const text = await readFile(join(dir, CONFIG_FILE), 'utf8').catch(() => null)
    if (text !== null) {
      const parsed = parseConfig(text)
      if ('problems' in parsed) return fail(parsed.problems.join('\n'))
      const root = workflowsRoot(dir, parsed.config.dir)
      if (!root) return fail(`${CONFIG_FILE}: dir must be a folder inside your repository`)
      // The folder is inside the repository in fact, not only by name.
      await refuseLinks(dir, root)
      return { config: parsed.config, root, file: join(dir, CONFIG_FILE) }
    }
    const up = dirname(dir)
    if (up === dir)
      return fail(
        `No ${CONFIG_FILE} here or in a folder above. Run \`awaitstep init\` at the root of your repository to create it.`,
      )
    dir = up
  }
}

const CANT_KEEP = 'AwaitStep can’t keep this kind of file'
const NOT_PUSHED = 'modules/ is for Library copies, which are never pushed'
const configHome = () => process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config')
const http: Fetch = (input, init) => fetch(input, init)

/**
 * Waits for the browser to come back to this computer: on the port an earlier
 * sign-in used when it is free, so the instance sees the same app, else on
 * one of the system's choosing. Only the answer to this sign-in ends the wait.
 */
function listenForCallback(
  expected: { state: string; issuer: string },
  earlier?: string,
): Promise<{ redirectUri: string; code: Promise<string> }> {
  return new Promise((ready, refuse) => {
    let arrived: (code: string) => void
    let failed: (error: Error) => void
    const code = new Promise<string>((done, fail) => {
      arrived = done
      failed = fail
    })
    const server = createServer((req, res) => {
      if (!req.url?.startsWith('/callback')) return res.writeHead(404).end()
      const answer = readCallback(req.url, expected.state, expected.issuer)
      if (answer.kind === 'ignore') return res.writeHead(400).end()
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(
        answer.kind === 'code'
          ? 'Signed in. You can close this tab and go back to the terminal.'
          : `${answer.message}. Go back to the terminal.`,
      )
      server.close()
      if (answer.kind === 'code') arrived(answer.code)
      else failed(new Error(answer.message))
    })
    const earlierPort = earlier ? Number(new URL(earlier).port) : 0
    const listen = (port: number) => server.listen(port, '127.0.0.1')
    server.on('error', (error) => {
      // The earlier port is in use: any free one, as a new app.
      if (server.listening || earlierPort === 0) return refuse(error)
      server.removeAllListeners('error').on('error', refuse)
      listen(0)
    })
    server.on('listening', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      ready({ redirectUri: `http://127.0.0.1:${port}/callback`, code })
    })
    listen(earlierPort)
  })
}

function openBrowser(url: string) {
  if (!/^https?:$/.test(new URL(url).protocol)) return
  const command =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  // Best effort, and not waited for: the address is printed too.
  spawn(command, [url], { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref()
}

const LOGIN_WAIT_MS = 5 * 60_000

/** Null after `ms`, without keeping the command alive for it. */
const timeout = (ms: number) =>
  new Promise<null>((done) => setTimeout(() => done(null), ms).unref())

/** Signs in. Answers whether the instance saw the app it already knew (its earlier access is then replaced). */
async function login(config: CliConfig): Promise<{ sameApp: boolean }> {
  const file = tokenFile(configHome(), config.instance)
  const earlier = await readTokens(file)
  const endpoints = await discover(http, config.instance)
  const { verifier, challenge, state } = newChallenge()
  const { redirectUri, code } = await listenForCallback(
    { state, issuer: endpoints.issuer },
    earlier?.redirectUri,
  )
  const sameApp = earlier?.redirectUri === redirectUri
  const clientId = sameApp ? earlier.clientId : await registerClient(http, endpoints, redirectUri)
  const url = authorizationUrl(endpoints, {
    instance: config.instance,
    clientId,
    redirectUri,
    challenge,
    state,
  })
  say(`Open this address to sign in and choose what this computer may reach:\n\n  ${url}\n`)
  openBrowser(url)
  const answer = await Promise.race([code, timeout(LOGIN_WAIT_MS)])
  if (answer === null) {
    // An instance that forgot this app shows an error in the browser and never comes back.
    if (sameApp) await writeTokens(file, { ...earlier, redirectUri: undefined })
    return fail(
      `No answer from the browser after ${LOGIN_WAIT_MS / 60_000} minutes. Run \`awaitstep login\` again.`,
    )
  }
  const tokens = await exchangeCode(http, endpoints, {
    instance: config.instance,
    clientId,
    redirectUri,
    code: answer,
    verifier,
  })
  await writeTokens(file, tokens)
  say(`Signed in to ${config.instance}.`)
  return { sameApp }
}

function signedIn(config: CliConfig): Instance {
  const file = tokenFile(configHome(), config.instance)
  return httpInstance({
    instance: config.instance,
    fetch: http,
    async accessToken() {
      const tokens = await readTokens(file)
      if (!tokens) throw new Error('Not signed in. Run `awaitstep login`')
      if (!needsRefresh(tokens)) return tokens.accessToken
      try {
        const fresh = await refreshTokens(
          http,
          await discover(http, config.instance),
          config.instance,
          tokens,
        )
        await writeTokens(file, fresh)
        return fresh.accessToken
      } catch (error) {
        // Another command renewed at the same moment and holds the new token: use that one.
        const now = await readTokens(file)
        if (now && now.accessToken !== tokens.accessToken && !needsRefresh(now)) {
          return now.accessToken
        }
        throw error
      }
    },
  })
}

/** The way on when both sides changed: git keeps the edits while the instance's copy comes in. */
const TAKE_THEIRS =
  'Commit your edits with git and run `awaitstep pull --force`. Then bring your edits back with git and push again'
const KEEP_EDITS =
  'you have edits here. Push them, or commit them with git and run `awaitstep pull --force` to take the instance’s copy'

/** The organization, each project under it, each workspace under its project: rows come in no fixed order. */
async function showReach(instance: Instance) {
  const { places } = await instance.reach()
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  const of = (kind: string) => places.filter((place) => place.kind === kind).sort(byName)
  for (const place of of('organization')) say(`${place.name} (organization, ${place.slug})`)
  for (const place of of('project')) say(`  ${place.name} (project, ${place.slug})`)
  for (const place of of('workspace')) {
    say(`  ${place.name} (workspace, ${place.projectSlug}/${place.slug})`)
  }
}

/**
 * Asks which of the projects the sign-in reaches this repository works with,
 * and writes the answer into the config file. With one project, or where
 * nobody can answer (a script), nothing is asked and nothing changes.
 */
async function pickProjects(
  instance: Instance,
  config: CliConfig,
  file: string,
  asked: boolean,
  named?: { names: string[] } | 'all',
) {
  const choices = projectChoices((await instance.reach()).places)
  if (choices.length === 0)
    return say('This sign-in can’t reach any project. Run `awaitstep login` to choose again.')
  const save = async (picked: string[] | undefined) => {
    await writeFile(file, withProjects(await readFile(file, 'utf8'), picked))
    say(
      picked
        ? `Saved in ${CONFIG_FILE}: ${picked.join(', ')}. Run \`awaitstep pull\` to get their workflows.`
        : `Saved in ${CONFIG_FILE}: every project this sign-in can reach. Run \`awaitstep pull\` to get their workflows.`,
    )
  }
  if (named === 'all') return save(undefined)
  if (named) {
    const read = readNames(named.names, choices)
    if ('unknown' in read) {
      return fail(
        `This sign-in can’t reach ${read.unknown.join(', ')}. It can reach: ${choices.map((choice) => choice.path).join(', ')}`,
      )
    }
    return save(read.paths)
  }
  const now = config.projects
  const mark = (path: string) => (!now || now.includes(path) ? '*' : ' ')
  if (!process.stdin.isTTY || (choices.length === 1 && !asked)) {
    if (asked)
      for (const choice of choices) say(`${mark(choice.path)} ${choice.name}  (${choice.path})`)
    return
  }
  if (process.stdout.isTTY && process.env.TERM !== 'dumb') {
    say('Tick the projects this repository uses:')
    const rows = await askChecklist(
      choices.map((choice) => ({ name: plain(choice.name), detail: `(${plain(choice.path)})` })),
      new Set(choices.flatMap((choice, row) => (!now || now.includes(choice.path) ? [row] : []))),
    )
    if (!rows) return
    // Every row ticked means every project, also one the sign-in reaches later.
    return save(rows.length === choices.length ? undefined : rows.map((row) => choices[row]!.path))
  }
  say('Projects this sign-in can reach. * marks the ones this repository uses:')
  choices.forEach((choice, index) => {
    say(`  ${mark(choice.path)} ${index + 1}. ${choice.name}  (${choice.path})`)
  })
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    for (;;) {
      const answer = readPick(
        await prompt.question(
          'Type numbers, such as "1 2", or "all". Press Enter to change nothing: ',
        ),
        choices,
      )
      if (answer.kind === 'unreadable') {
        say(answer.message)
        continue
      }
      if (answer.kind === 'kept') return
      return await save(answer.kind === 'all' ? undefined : answer.paths)
    }
  } finally {
    prompt.close()
  }
}

/**
 * A list to tick with the keyboard, drawn in place. Gives the ticked rows, or null when the
 * person leaves it (Esc, q, Ctrl+C): then nothing changes.
 */
function askChecklist(rows: readonly ChecklistRow[], ticked: ReadonlySet<number>) {
  const { stdin, stdout } = process
  const colour = !process.env.NO_COLOR
  let list: Checklist = { at: 0, ticked }
  let drawn = 0
  const draw = () => {
    const lines = drawChecklist(list, rows, colour, {
      columns: stdout.columns ?? 80,
      rows: stdout.rows ?? 24,
    })
    // Back to the list's first line, then over what was drawn before.
    stdout.write(`${drawn > 0 ? `\u001b[${drawn}A` : ''}\u001b[0J${lines.join('\n')}\n`)
    drawn = lines.length
  }
  return new Promise<number[] | null>((done) => {
    const onKey = (_text: string | undefined, key: { name?: string; ctrl?: boolean }) => {
      const pressed = readKey(key?.name, key?.ctrl)
      if (!pressed) return
      const step = pressKey(list, pressed, rows.length)
      if (step.kind === 'list') {
        list = step.list
        return draw()
      }
      finish(step.kind === 'picked' ? step.rows : null)
    }
    // The terminal went away mid-list: the same as leaving it.
    const onEnd = () => finish(null)
    // Stopped from outside: the cursor comes back before the command goes.
    const onStop = () => {
      stdout.write('\u001b[?25h')
      process.exit(143)
    }
    const finish = (rows: number[] | null) => {
      stdin.off('keypress', onKey).off('end', onEnd)
      stdout.off('resize', draw)
      process.off('SIGTERM', onStop).off('SIGHUP', onStop)
      stdin.setRawMode(false)
      stdin.pause()
      stdout.write('\u001b[?25h')
      done(rows)
    }
    emitKeypressEvents(stdin)
    stdin.setRawMode(true)
    stdin.resume()
    stdout.write('\u001b[?25l')
    stdin.on('keypress', onKey).once('end', onEnd)
    stdout.on('resize', draw)
    process.once('SIGTERM', onStop).once('SIGHUP', onStop)
    draw()
  })
}

function showStep(shown: (dir: string) => string) {
  return (step: Step) => {
    if (step.doing === 'reading') return progress.show({ before: 'Reading your projects…' })
    if (step.doing === 'listing') {
      return progress.show({ before: 'Reading ', path: step.path, after: '…' })
    }
    const verb = { pulling: 'Pulling', pushing: 'Pushing', checking: 'Checking' }[step.doing]
    const count = step.of && step.of > 1 ? ` (${step.at} of ${step.of})` : ''
    progress.show({ before: `${verb} `, path: shown(step.dir), after: `${count}…` })
  }
}

async function lockOf(configDir: string): Promise<NodeLock> {
  const read = await readLock(configDir)
  return 'problem' in read ? fail(read.problem) : read.lock
}

/** The one thing to say about the editor's types: a settings file of the person's own stands where the CLI's would go. */
function sayTypes(result: EditorTypesResult, shown: (dir: string) => string) {
  if (result.rootWritten || result.workflows === 0) return
  say(
    `note     ${shown(result.rootFile)} is your own, so it was left as it is. To get types in your editor, add each workflow’s folder in ${TYPES_DIR}/workflows to its “references”`,
  )
}

/** The types after a pull or fetch: what it did stands, so a problem here is a note, never a failure. */
async function sayTypesAfter(configDir: string, root: string, shown: (dir: string) => string) {
  try {
    sayTypes(await writeEditorTypes(configDir, root), shown)
  } catch (error) {
    say(
      `note     couldn’t write the types for your editor (${error instanceof Error ? error.message : String(error)}). Run \`awaitstep types\` to try again`,
    )
  }
}

/** What a pull or fetch brought from the Library for each workflow, and what it couldn't. */
function sayLibrary(lines: readonly LibraryLine[], shown: (dir: string) => string) {
  for (const line of lines) {
    const dir = shown(line.dir)
    if (line.modules.length > 0) say(`library  ${dir}  modules: ${line.modules.join(', ')}`)
    if (line.nodes.length > 0) say(`library  ${dir}  custom nodes: ${line.nodes.join(', ')}`)
    for (const note of line.notes) say(`note     ${dir}  ${note}`)
  }
}

function sayNode(outcome: NodeOutcome) {
  const name = `${outcome.id}${outcome.version ? ` ${outcome.version}` : ''}`
  if (outcome.kind === 'installed') {
    return say(`installed  ${name}${outcome.from ? `  (was ${outcome.from})` : ''}`)
  }
  if (outcome.kind === 'same') return say(`same       ${name}`)
  process.exitCode = 1
  if (outcome.kind === 'unknown') return say(`unknown    ${name}  (the registry doesn’t list it)`)
  if (outcome.kind === 'differs') {
    return say(
      `refused    ${name}  (the registry’s copy doesn’t match ${LOCK_FILE}. If you trust the new copy, run \`awaitstep node rm ${outcome.id}\`, then \`awaitstep node add ${outcome.id}@${outcome.version}\`)`,
    )
  }
  say(`failed     ${name}  (${outcome.message})`)
}

const NONE_PULLED =
  'No workflows here yet. Run `awaitstep pull` to copy yours, or `awaitstep new <name>` to start one.'
const nonePulled = async (root: string) => (await localWorkflows(root)).length === 0

/** The version in the package this program was installed from. */
async function ownVersion(): Promise<string> {
  const text = await readFile(new URL('../package.json', import.meta.url), 'utf8')
  return (JSON.parse(text) as { version: string }).version
}

/** Writes the config file in this folder, asking for the instance's address when none was given. */
async function init(given: string | undefined) {
  const file = join(process.cwd(), CONFIG_FILE)
  // Anything of that name counts, also a folder or a link that leads nowhere.
  if (await lstat(file).catch(() => null)) {
    return fail(`${CONFIG_FILE} is already here. Edit it, or delete it to start again.`)
  }
  // A folder inside a repository that has its file would get a second one, read in place of the first.
  for (let dir = dirname(process.cwd()); ; dir = dirname(dir)) {
    if (await lstat(join(dir, CONFIG_FILE)).catch(() => null)) {
      return fail(
        `${join(dir, CONFIG_FILE)} already covers this folder, so you can run commands here. To start again, delete that file.`,
      )
    }
    if (dirname(dir) === dir) break
  }
  let typed = given
  if (!typed) {
    if (!process.stdin.isTTY)
      return fail('Add the address of your instance: `awaitstep init https://…`')
    const ask = createInterface({ input: process.stdin, output: process.stdout })
    typed = (await ask.question('Address of your AwaitStep instance: ')).trim()
    ask.close()
  }
  // An address typed without its start is https, or http for an instance on this computer.
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(typed)
  // One that names its own start is kept as typed, so another kind (ftp://) is refused, not prefixed.
  const instance = typed.includes('://') ? typed : `${local ? 'http' : 'https'}://${typed}`
  const parsed = parseConfig(JSON.stringify({ instance }))
  if ('problems' in parsed) return fail(parsed.problems.join('\n'))
  await writeFile(file, JSON.stringify({ instance: parsed.config.instance }, null, 2) + '\n', {
    flag: 'wx',
  })
  say(`Created ${CONFIG_FILE} for ${parsed.config.instance}. Run \`awaitstep login\` to sign in.`)
}

async function main() {
  const line = readCommandLine(process.argv.slice(2))
  if ('problem' in line) {
    return fail(
      `${line.problem}\nRun \`awaitstep ${line.about ? `${line.about} --help` : 'help'}\` to see ${line.about ? 'how to use it' : 'every command'}.`,
    )
  }
  const { command, args } = line
  if (command === 'help') {
    const { topic } = line
    if (!topic) return say(overview())
    return say(
      topic === 'project' || topic === 'workflow' || topic === 'node'
        ? groupHelp(topic)
        : commandHelp(topic),
    )
  }
  if (command === 'version') return say(await ownVersion())
  if (command === 'init') return init(args[0])
  const { config, root, file } = await loadConfig()
  const shown = (dir: string) => relative(process.cwd(), dir) || '.'

  const configDir = dirname(file)
  const registry = () =>
    createRemoteNodeRegistry({ baseUrl: config.registry ?? DEFAULT_REGISTRY_URL })

  switch (command) {
    case 'node-add': {
      const specs = args.map(readNodeSpec)
      const bad = specs.find((spec) => 'problem' in spec)
      if (bad && 'problem' in bad) return fail(bad.problem)
      const from = registry()
      let lock = await lockOf(configDir)
      for (const spec of specs) {
        if ('problem' in spec) continue
        progress.show({ before: `Installing ${spec.id}…` })
        const result = await addNode(from, configDir, lock, spec)
        if (result.lock !== lock) {
          lock = result.lock
          await writeLock(configDir, lock)
        }
        sayNode(result.outcome)
      }
      await writeWorkflowTypes(configDir)
      return
    }
    case 'node-install': {
      const lock = await lockOf(configDir)
      const outcomes = await installLocked(registry(), configDir, lock, (id, at, of) =>
        progress.show({ before: `Installing ${id} (${at} of ${of})…` }),
      )
      await writeWorkflowTypes(configDir)
      if (outcomes.length === 0) return say(`No nodes in ${LOCK_FILE}.`)
      for (const outcome of outcomes) sayNode(outcome)
      return
    }
    case 'node-ls': {
      const lock = await lockOf(configDir)
      const ids = Object.keys(lock.nodes).sort()
      if (ids.length === 0)
        return say('No nodes installed. Add one with `awaitstep node add <id>`.')
      for (const id of ids) {
        const entry = lock.nodes[id]!
        const here = await installedBundle(configDir, id, entry)
        say(
          `${id} ${entry.version}${here ? `  ${here.definition.name}` : '  (not on this computer: run `awaitstep node install`)'}`,
        )
      }
      return
    }
    case 'node-rm': {
      let lock = await lockOf(configDir)
      for (const id of args) {
        const result = await removeNode(configDir, lock, id)
        if (!result.removed) {
          process.exitCode = 1
          say(`unknown    ${id}  (not installed)`)
          continue
        }
        lock = result.lock
        await writeLock(configDir, lock)
        say(`removed    ${id}`)
      }
      await writeWorkflowTypes(configDir)
      return
    }
    case 'login': {
      const earlier = await readTokens(tokenFile(configHome(), config.instance))
      const { sameApp } = await login(config)
      if (earlier && !sameApp) {
        say(
          'This computer’s earlier sign-in still has access. Disconnect it on the instance: Your account → Connected apps.',
        )
      }
      await pickProjects(signedIn(config), config, file, false)
      return
    }
    case 'logout':
      await removeTokens(tokenFile(configHome(), config.instance))
      return say(
        'Signed out on this computer. To end its access too, disconnect it on the instance: Your account → Connected apps.',
      )
    case 'project-ls':
      return showReach(signedIn(config))
    case 'project-use':
      return pickProjects(
        signedIn(config),
        config,
        file,
        true,
        line.all ? 'all' : args.length > 0 ? { names: args } : undefined,
      )
    case 'workflow-new': {
      const started = await newWorkflow(root, {
        name: args[0]!,
        kind: line.function ? 'script' : 'workflow',
        ...(args[1] && { folder: resolve(args[1]) }),
        from: process.cwd(),
        now: new Date().toISOString(),
      })
      if (started.kind === 'in-use') {
        return fail(`${shown(started.dir)} already has files in it. Pick another name.`)
      }
      if (started.kind === 'not-a-workspace') {
        return fail(
          `${shown(started.folder)} isn’t a workspace folder. Use one like ${shown(root)}/<organization>/<project>/<workspace>.`,
        )
      }
      if (started.kind === 'which-workspace') {
        const example = `awaitstep new "${args[0]}"`
        const layout = `${shown(root)}/<organization>/<project>/<workspace>`
        if (started.folders.length === 0) {
          return fail(
            `No workspace folder here yet. Run \`awaitstep pull\` first, or add the folder after the name:\n  ${example} ${layout}`,
          )
        }
        return fail(
          [
            'Add the folder of the workspace it goes in. The ones here:',
            ...started.folders.map((folder) => `  ${shown(folder)}`),
            `For example: ${example} ${shown(started.folders[0]!)}`,
          ].join('\n'),
        )
      }
      say(`started  ${shown(started.dir)}`)
      say('  workflow.ts            the workflow: its nodes, in the order they run')
      say('  steps/first-step.ts    the code of its first step')
      say('Nothing is on the instance yet. `awaitstep push` creates it there.')
      await sayTypesAfter(configDir, root, shown)
      return
    }
    case 'workflow-status': {
      const lines = await statusAll(root)
      if (lines.length === 0) {
        return say((await nonePulled(root)) ? NONE_PULLED : 'Nothing changed since the last pull.')
      }
      for (const line of lines) {
        say(
          `${shown(line.dir)}${line.started ? '  (new: `awaitstep push` creates it on the instance)' : ''}`,
        )
        if (line.problem) say(`  ${line.problem}`)
        for (const path of line.changed) say(`  changed  ${path}`)
        for (const path of line.added) say(`  added    ${path}`)
        for (const path of line.removed) say(`  removed  ${path}`)
        for (const path of line.ignored ?? []) {
          say(`  ignored  ${path}  (${CANT_KEEP})`)
        }
        for (const path of line.copies ?? []) say(`  ignored  ${path}  (${NOT_PUSHED})`)
      }
      return
    }
    case 'workflow-check': {
      const lock = await lockOf(configDir)
      const definitions = await localDefinitions(configDir, lock)
      const lines = await checkAll(root, definitions, args[0] && resolve(args[0]))
      if (lines.length === 0) return say('No workflows to check. Run `awaitstep pull` first.')
      for (const line of lines) {
        const errors = line.findings.filter((finding) => !finding.warning)
        if (line.problem || errors.length > 0) process.exitCode = 1
        const word = line.problem || errors.length > 0 ? 'problems' : 'ok      '
        say(`${word} ${shown(line.dir)}`)
        if (line.problem) say(`  ${line.problem}`)
        for (const finding of line.findings) {
          const where = [finding.file, findingNodeName(finding), finding.path]
            .filter(Boolean)
            .join(' › ')
          say(`  ${finding.warning ? 'warning' : 'error  '}  ${where}: ${finding.message}`)
        }
      }
      return
    }
    case 'workflow-lowercase': {
      const lines = await lowercaseAll(root, resolve(args[0]!))
      for (const line of lines) {
        if (line.problem) {
          process.exitCode = 1
          say(`problems ${shown(line.dir)}`)
          say(`  ${line.problem}`)
          continue
        }
        if (line.already) {
          say(`ok       ${shown(line.dir)}  (already uses lowercase names)`)
          continue
        }
        say(`changed  ${shown(line.dir)}`)
        for (const one of line.renamed) say(`  ${one.name}: ${one.from} is now ${one.to}`)
        if (line.renamed.length === 0)
          say('  No names to change. New nodes now get lowercase names too.')
        for (const one of line.unsure) say(`  review   ${one.name}: ${one.message}`)
      }
      if (lines.some((line) => line.written.length > 0)) {
        say('Nothing changed on the instance yet. Run `awaitstep check`, then `awaitstep push`.')
        // The types name each node as code reads it: written again for the new names.
        await sayTypesAfter(configDir, root, shown)
      }
      return
    }
    case 'workflow-types': {
      const result = await writeEditorTypes(configDir, root)
      if (result.workflows === 0)
        return say('No workflows to write types for. Run `awaitstep pull` first.')
      say(
        `Wrote the types for ${result.workflows === 1 ? '1 workflow' : `${result.workflows} workflows`}.`,
      )
      sayTypes(result, shown)
      return
    }
    case 'workflow-dev': {
      const only = args[0] && resolve(args[0])
      if ((await canvasWorkflows(root, only)).length === 0) {
        return fail('No workflows to show. Run `awaitstep pull` first.')
      }
      const definitions = await localDefinitions(configDir, await lockOf(configDir))
      const canvas = await startCanvasServer({
        root,
        ...(only && { only }),
        folder: basename(configDir),
        definitions,
        assets: fileURLToPath(new URL('./canvas', import.meta.url)),
        before: (await lastCanvas(configDir)) ?? undefined,
      })
      await keepCanvas(configDir, { port: canvas.port, key: canvas.key })
      say(`The canvas is open at ${canvas.url}`)
      say('Press Ctrl+C to stop.')
      openBrowser(canvas.url)
      // Runs until it is stopped: the page reads the files through it.
      await new Promise<void>((done) => {
        process.once('SIGINT', done)
        process.once('SIGTERM', done)
      })
      await canvas.close()
      return
    }
    case 'workflow-fetch': {
      if (await nonePulled(root)) return say(NONE_PULLED)
      const instance = signedIn(config)
      const lines = await fetchAll(instance, root, showStep(shown))
      const told = lines.filter((line) => line.behind || line.problem)
      if (told.length === 0) say('None of your pulled workflows changed on the instance.')
      for (const line of told) {
        if (line.problem) say(`${shown(line.dir)}  couldn’t be checked: ${line.problem}`)
        else say(`${shown(line.dir)}  changed on the instance${line.local ? ' and here' : ''}`)
      }
      if (lines.some((line) => line.problem)) process.exitCode = 1
      // The Library's copies are the instance's, never the workflow's own files: brought up to date here too.
      progress.show({ before: 'Reading the Library…' })
      const reachable = lines.filter((line) => !line.problem).map((line) => line.dir)
      sayLibrary(await bringLibraryAll(instance, root, configDir, reachable), shown)
      await sayTypesAfter(configDir, root, shown)
      return
    }
    case 'workflow-pull': {
      let lock = await lockOf(configDir)
      const instance = signedIn(config)
      const { lines, nowhere } = await pullAll(instance, root, {
        force: line.force,
        onStep: showStep(shown),
        ...(config.projects && { projects: config.projects }),
      })
      if (nowhere) {
        return say(
          config.projects
            ? `Nothing to pull: this sign-in can’t reach the projects in ${CONFIG_FILE}. Run \`awaitstep project use\` to pick others, or \`awaitstep login\` to change what it can reach.`
            : 'Nothing to pull: this sign-in can’t reach any project or workspace. Run `awaitstep login` to choose again.',
        )
      }
      if (lines.length === 0) return say('No workflows to pull.')
      for (const line of lines) {
        const dir = shown(line.dir)
        if (line.outcome === 'pulled') say(`pulled   ${dir}`)
        if (line.outcome === 'empty') say(`skipped  ${dir}  (nothing saved on the instance yet)`)
        if (line.outcome === 'local-changes') say(`kept     ${dir}  (${KEEP_EDITS})`)
        if (line.outcome === 'no-state') {
          say(
            `kept     ${dir}  (state.json is missing or damaged. Restore it from git, or run \`awaitstep pull --force\` to take the instance’s copy)`,
          )
        }
        if (line.outcome === 'name-taken') {
          say(
            `skipped  ${dir}  (it has a project file named ${line.message}, a name the CLI needs itself. Rename it on the instance)`,
          )
        }
        if (line.outcome === 'failed') {
          process.exitCode = 1
          say(`failed   ${dir}  (${line.message})`)
        }
      }
      // The nodes the pulled workflows use, installed here too so the files can be checked offline.
      const graphs = []
      for (const line of lines) {
        if (line.outcome !== 'pulled') continue
        graphs.push((await readWorkflowDir(line.dir)).files.graph)
      }
      for (const behind of nodesBehind(graphs, lock)) {
        say(
          `note     a pulled workflow uses ${behind.id} ${behind.uses}, but ${LOCK_FILE} has ${behind.has}. To move to it: \`awaitstep node add ${behind.id}@${behind.uses}\``,
        )
      }
      const from = registry()
      for (const spec of nodesToInstall(graphs, lock)) {
        progress.show({ before: `Installing ${spec.id}…` })
        const result = await addNode(from, configDir, lock, spec)
        // One the registry doesn't list is the organization's own: nothing to install.
        if (result.outcome.kind === 'unknown') continue
        if (result.lock !== lock) {
          lock = result.lock
          await writeLock(configDir, lock)
        }
        if (result.outcome.kind === 'installed') sayNode(result.outcome)
        else if (result.outcome.kind === 'failed') {
          say(`note     couldn’t install ${spec.id} ${spec.version} (${result.outcome.message})`)
        }
      }
      // What the workflows use from the organization's Library, brought beside them.
      progress.show({ before: 'Reading the Library…' })
      const pulled = lines.filter((line) => line.outcome === 'pulled').map((line) => line.dir)
      sayLibrary(
        await bringLibraryAll(instance, root, configDir, pulled, {
          ...(line.force && { force: true }),
        }),
        shown,
      )
      await sayTypesAfter(configDir, root, shown)
      return
    }
    case 'workflow-push': {
      if (!args[0] && (await nonePulled(root))) return say(NONE_PULLED)
      const lines = await pushAll(
        signedIn(config),
        root,
        args[0] && resolve(args[0]),
        showStep(shown),
      )
      if (lines.length === 0) return say('Nothing to push.')
      for (const line of lines) {
        const dir = shown(line.dir)
        if (line.outcome === 'pushed') {
          say(`${line.created ? 'created' : 'pushed '}  ${dir}`)
          for (const path of line.ignored ?? []) say(`  ignored  ${path}  (${CANT_KEEP})`)
        } else if (line.outcome === 'nothing-to-push') say(`same     ${dir}`)
        else {
          process.exitCode = 1
          const reason =
            line.outcome === 'moved-on'
              ? `${line.message}. ${TAKE_THEIRS}`
              : (line.message ?? 'these files aren’t a valid workflow')
          const word =
            line.outcome === 'partly'
              ? 'partly '
              : line.outcome === 'failed'
                ? 'failed '
                : 'refused'
          say(`${word}  ${dir}  (${reason})`)
          if (line.landed?.length) say(`  saved before that: ${line.landed.join(', ')}`)
          for (const detail of line.details ?? []) {
            say(`  ${[detail.nodeId, detail.path].filter(Boolean).join(' ')}: ${detail.message}`)
          }
        }
        for (const path of line.copies ?? []) say(`  ignored  ${path}  (${NOT_PUSHED})`)
      }
      return
    }
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  fail(error instanceof InstanceError ? `${message} (${error.status})` : message)
})

#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fetchAll, pullAll, pushAll, statusAll } from './commands.js'
import { CONFIG_FILE, parseConfig, type CliConfig } from './config.js'
import { InstanceError, httpInstance, type Instance } from './instance.js'
import {
  authorizationUrl,
  codeFromCallback,
  discover,
  exchangeCode,
  needsRefresh,
  newChallenge,
  refreshTokens,
  registerClient,
  type Fetch,
} from './sign-in.js'
import { readTokens, removeTokens, tokenFile, writeTokens } from './token-store.js'

const USAGE = `Usage: awaitstep <command>

  login            Sign this computer in to the instance in ${CONFIG_FILE}
  logout           Forget the sign-in on this computer
  projects         The organization, projects and workspaces this sign-in reaches
  manage-projects  Choose again what this sign-in reaches; approving replaces the choice
  status           What changed locally since the last pull (contacts nothing)
  fetch            Which workflows changed on the instance (changes no file)
  pull [--force]   Bring every workflow into its folder; --force overwrites local edits
  push [folder]    Save local changes to the instance
`

const say = (line: string) => process.stdout.write(line + '\n')
const fail = (line: string): never => {
  process.stderr.write(line + '\n')
  process.exit(1)
}

/** The config file of this folder or the nearest one above it. */
async function loadConfig(): Promise<{ config: CliConfig; root: string }> {
  let dir = process.cwd()
  for (;;) {
    const text = await readFile(join(dir, CONFIG_FILE), 'utf8').catch(() => null)
    if (text !== null) {
      const parsed = parseConfig(text)
      if ('problems' in parsed) return fail(parsed.problems.join('\n'))
      return { config: parsed.config, root: resolve(dir, parsed.config.dir) }
    }
    const up = dirname(dir)
    if (up === dir)
      return fail(`No ${CONFIG_FILE} here or above. Create one with {"instance": "https://…"}`)
    dir = up
  }
}

const configHome = () => process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config')
const http: Fetch = (input, init) => fetch(input, init)

/** Waits for the browser to come back to this computer, on a port of the system's choosing. */
function listenForCallback(): Promise<{ redirectUri: string; callback: Promise<string> }> {
  return new Promise((ready) => {
    let arrived: (url: string) => void
    const callback = new Promise<string>((done) => (arrived = done))
    const server = createServer((req, res) => {
      if (!req.url?.startsWith('/callback')) return res.writeHead(404).end()
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Signed in. You can close this tab and go back to the terminal.')
      server.close()
      arrived(req.url)
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      ready({ redirectUri: `http://127.0.0.1:${port}/callback`, callback })
    })
  })
}

function openBrowser(url: string) {
  const command =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  // Best effort: the address is printed too.
  spawn(command, [url], { stdio: 'ignore', detached: true }).on('error', () => {})
}

async function login(config: CliConfig) {
  const endpoints = await discover(http, config.instance)
  const { redirectUri, callback } = await listenForCallback()
  const clientId = await registerClient(http, endpoints, redirectUri)
  const { verifier, challenge, state } = newChallenge()
  const url = authorizationUrl(endpoints, {
    instance: config.instance,
    clientId,
    redirectUri,
    challenge,
    state,
  })
  say(`Open this address to sign in and choose what this computer may reach:\n\n  ${url}\n`)
  openBrowser(url)
  const code = codeFromCallback(await callback, state)
  const tokens = await exchangeCode(http, endpoints, {
    instance: config.instance,
    clientId,
    redirectUri,
    code,
    verifier,
  })
  await writeTokens(tokenFile(configHome(), config.instance), tokens)
  say(`Signed in to ${config.instance}.`)
}

function signedIn(config: CliConfig): Instance {
  const file = tokenFile(configHome(), config.instance)
  return httpInstance({
    instance: config.instance,
    fetch: http,
    async accessToken() {
      const tokens = await readTokens(file)
      if (!tokens) throw new Error('Not signed in: run `awaitstep login`')
      if (!needsRefresh(tokens)) return tokens.accessToken
      const fresh = await refreshTokens(
        http,
        await discover(http, config.instance),
        config.instance,
        tokens,
      )
      await writeTokens(file, fresh)
      return fresh.accessToken
    },
  })
}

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

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!command || command === 'help' || command === '--help') return say(USAGE)
  const { config, root } = await loadConfig()
  const shown = (dir: string) => relative(process.cwd(), dir) || '.'

  switch (command) {
    case 'login':
      return login(config)
    case 'logout':
      await removeTokens(tokenFile(configHome(), config.instance))
      return say('Signed out on this computer. The access itself is removed under Connected apps.')
    case 'projects':
      return showReach(signedIn(config))
    case 'manage-projects': {
      // What it reaches today, when it is signed in at all; then the choice again.
      const tokens = await readTokens(tokenFile(configHome(), config.instance))
      if (tokens) {
        say('This sign-in reaches:')
        await showReach(signedIn(config)).catch(() => say('  (could not be read)'))
        say('')
      }
      await login(config)
      return showReach(signedIn(config))
    }
    case 'status': {
      const lines = await statusAll(root)
      if (lines.length === 0) return say('Nothing changed since the last pull.')
      for (const line of lines) {
        say(shown(line.dir))
        for (const path of line.changed) say(`  changed  ${path}`)
        for (const path of line.added) say(`  added    ${path}`)
        for (const path of line.removed) say(`  removed  ${path}`)
      }
      return
    }
    case 'fetch': {
      const lines = await fetchAll(signedIn(config), root)
      const behind = lines.filter((line) => line.behind)
      if (behind.length === 0) return say('Everything here is what the instance has.')
      for (const line of behind) {
        say(`${shown(line.dir)}  changed on the instance${line.local ? ', and here' : ''}`)
      }
      return
    }
    case 'pull': {
      const lines = await pullAll(signedIn(config), root, { force: args.includes('--force') })
      for (const line of lines) {
        if (line.outcome === 'pulled') say(`pulled   ${shown(line.dir)}`)
        if (line.outcome === 'empty')
          say(`skipped  ${shown(line.dir)}  (nothing saved on the instance yet)`)
        if (line.outcome === 'local-changes') {
          say(`kept     ${shown(line.dir)}  (it has local changes; push them, or pull --force)`)
        }
      }
      return
    }
    case 'push': {
      const lines = await pushAll(signedIn(config), root, args[0] && resolve(args[0]))
      if (lines.length === 0) return say('Nothing to push.')
      let refused = false
      for (const line of lines) {
        if (line.outcome === 'pushed') say(`pushed   ${shown(line.dir)}`)
        else if (line.outcome === 'nothing-to-push') say(`same     ${shown(line.dir)}`)
        else {
          refused = true
          const why =
            line.outcome === 'moved-on'
              ? 'someone saved it on the instance since your pull; pull, then push again'
              : (line.message ?? 'the files do not make a workflow')
          say(`refused  ${shown(line.dir)}  (${why})`)
          for (const detail of line.details ?? []) {
            say(`  ${[detail.nodeId, detail.path].filter(Boolean).join(' ')}: ${detail.message}`)
          }
        }
      }
      if (refused) process.exitCode = 1
      return
    }
    default:
      return fail(`Unknown command: ${command}\n\n${USAGE}`)
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  fail(error instanceof InstanceError ? `${message} (${error.status})` : message)
})

import { describe, expect, it } from 'vitest'
import { readCommandLine } from '../command-line.js'

const read = (line: string) => readCommandLine(line.split(' ').filter(Boolean))

describe('reading the command line', () => {
  it.each([
    ['', 'help'],
    ['help', 'help'],
    ['pull --help', 'help'],
    ['project -h', 'help'],
    ['login', 'login'],
    ['logout', 'logout'],
    ['project ls', 'project-ls'],
    ['project list', 'project-ls'],
    ['project use', 'project-use'],
    ['workflow status', 'workflow-status'],
    ['status', 'workflow-status'],
    ['workflow check', 'workflow-check'],
    ['check', 'workflow-check'],
    ['workflow dev', 'workflow-dev'],
    ['dev', 'workflow-dev'],
    ['workflow fetch', 'workflow-fetch'],
    ['fetch', 'workflow-fetch'],
    ['workflow pull', 'workflow-pull'],
    ['pull', 'workflow-pull'],
    ['workflow push', 'workflow-push'],
    ['push', 'workflow-push'],
  ])('“%s” is %s', (line, command) => {
    expect(read(line)).toMatchObject({ command })
  })

  it('takes --force on a pull, in either place and spelling', () => {
    expect(read('pull --force')).toMatchObject({ command: 'workflow-pull', force: true })
    expect(read('workflow -f pull')).toMatchObject({ command: 'workflow-pull', force: true })
    expect(read('pull')).toMatchObject({ force: false })
    expect(readCommandLine(['workflow', 'new', 'Order follow-up', '--function'])).toMatchObject({
      command: 'workflow-new',
      args: ['Order follow-up'],
      function: true,
    })
    expect(read('workflow new')).toMatchObject({ problem: expect.stringContaining('<name>') })
    expect(read('pull --function')).toMatchObject({ problem: expect.any(String) })
  })

  it('takes the folder of a push, and the names or --all of a project use', () => {
    expect(read('push flows/acme/billing')).toMatchObject({ args: ['flows/acme/billing'] })
    expect(read('project use acme/billing acme/ops')).toMatchObject({
      command: 'project-use',
      args: ['acme/billing', 'acme/ops'],
      all: false,
    })
    expect(read('project use --all')).toMatchObject({ args: [], all: true })
  })

  // A flag or word that would be dropped could hide a mistake such as `push --force`.
  it.each([
    ['push --force', 'awaitstep push doesn’t take --force'],
    ['workflow push --force', 'awaitstep workflow push doesn’t take --force'],
    ['pull --all', 'awaitstep pull doesn’t take --all'],
    ['pull flows', 'awaitstep pull doesn’t take “flows”'],
    ['push a b', 'awaitstep push doesn’t take “b”'],
    ['login now', 'awaitstep login doesn’t take “now”'],
    ['project use --all acme/billing', 'Give project names or --all, not both'],
    ['project rm', 'Unknown command: project rm.'],
    // `ls` is kept free for a real list of workflows.
    ['workflow ls', 'Unknown command: workflow ls.'],
    ['deploy', 'Unknown command: deploy.'],
    ['constructor', 'Unknown command: constructor.'],
    ['project constructor', 'Unknown command: project constructor.'],
    ['pul', 'Unknown command: pul. Did you mean `awaitstep pull`?'],
    ['node ad', 'Unknown command: node ad. Did you mean `awaitstep node add`?'],
    ['pull -v', 'awaitstep pull doesn’t take -v'],
    ['help nothing-known', 'Unknown command: nothing-known.'],
    ['pul --help', 'Unknown command: pul. Did you mean `awaitstep pull`?'],
  ])('refuses “%s”', (line, problem) => {
    expect(read(line)).toMatchObject({ problem })
  })

  it.each([
    ['', undefined],
    ['help', undefined],
    ['pull --help', 'workflow-pull'],
    ['help workflow pull', 'workflow-pull'],
    ['node add -h', 'node-add'],
    ['project -h', 'project'],
    ['workflow', 'workflow'],
    ['node', 'node'],
    ['help init', 'init'],
  ])('“%s” shows help about %s', (line, topic) => {
    const read_ = read(line)
    expect(read_).toMatchObject({ command: 'help' })
    expect('topic' in read_ ? read_.topic : undefined).toBe(topic)
  })

  it('reads the version flag and init with or without an address', () => {
    expect(read('--version')).toMatchObject({ command: 'version' })
    expect(read('-v')).toMatchObject({ command: 'version' })
    expect(read('init')).toMatchObject({ command: 'init', args: [] })
    expect(read('init https://a.example')).toMatchObject({ args: ['https://a.example'] })
  })

  it('names the command to read about when a line is refused', () => {
    expect(read('push a b')).toMatchObject({ about: 'push' })
    expect(read('node ad')).toMatchObject({ about: 'node' })
    expect(read('pul')).not.toHaveProperty('about')
  })
})

describe('the node commands', () => {
  it.each([
    [['node', 'add', 'slack', 'stripe@1.0.0'], 'node-add', ['slack', 'stripe@1.0.0']],
    [['node', 'install'], 'node-install', []],
    [['node', 'ls'], 'node-ls', []],
    [['node', 'list'], 'node-ls', []],
    [['node', 'rm', 'slack'], 'node-rm', ['slack']],
    [['node', 'remove', 'slack'], 'node-rm', ['slack']],
  ])('reads %j', (argv, command, args) => {
    expect(readCommandLine(argv)).toMatchObject({ command, args })
  })

  it.each([
    [['node', 'add'], 'Say which: awaitstep node add <id>'],
    [['node', 'rm'], 'Say which: awaitstep node rm <id>'],
    [['node', 'install', 'slack'], 'awaitstep node install doesn’t take “slack”'],
    [['node', 'add', 'slack', '--force'], 'awaitstep node add doesn’t take --force'],
  ])('refuses %j', (argv, problem) => {
    expect(readCommandLine(argv)).toMatchObject({ problem })
  })
})

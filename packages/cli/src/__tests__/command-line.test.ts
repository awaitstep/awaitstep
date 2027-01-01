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
    ['project', 'Add a command: awaitstep project <ls | use>'],
    [
      'workflow',
      'Add a command: awaitstep workflow <status | check | dev | types | fetch | pull | push>',
    ],
    ['project rm', 'Unknown command: project rm. Try: awaitstep project <ls | use>'],
    // `ls` is kept free for a real list of workflows.
    [
      'workflow ls',
      'Unknown command: workflow ls. Try: awaitstep workflow <status | check | dev | types | fetch | pull | push>',
    ],
    ['deploy', 'Unknown command: deploy'],
    ['constructor', 'Unknown command: constructor'],
    [
      'project constructor',
      'Unknown command: project constructor. Try: awaitstep project <ls | use>',
    ],
  ])('refuses “%s”', (line, problem) => {
    expect(read(line)).toEqual({ problem })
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
    expect(readCommandLine(argv)).toEqual({ problem })
  })
})

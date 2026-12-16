#!/usr/bin/env node
// Regenerates skills/awaitstep-workflows/references/registry-nodes.md from
// registry/nodes/*/base.json plus each node's latest version overrides.
// Usage (repo root): node scripts/build-registry-nodes.mjs
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const NODES = 'registry/nodes'
const OUT = 'skills/awaitstep-workflows/references/registry-nodes.md'
const BT = String.fromCharCode(96)
const PIPE = String.fromCharCode(124)
const BS = String.fromCharCode(92)
const T = (s) => BT + s + BT

const cmp = (a, b) => {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}
// The same rules as registry/scripts/merge.ts: objects merge key by key, and
// `null` removes the key, so a version can move or drop a field.
const merge = (base, over) => {
  const out = { ...base }
  for (const [k, v] of Object.entries(over ?? {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
      throw new Error('Unsafe override key: ' + k)
    }
    if (v === null) {
      delete out[k]
      continue
    }
    out[k] =
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      base[k] &&
      typeof base[k] === 'object' &&
      !Array.isArray(base[k])
        ? merge(base[k], v)
        : v
  }
  return out
}

// A node's fields across its tabs (`{ tab: { label, fields } }`), in order. A
// schema written before tabs is one flat field map.
const fieldsOf = (schema) => {
  const values = Object.values(schema ?? {})
  const tabbed = values.some(
    (v) => v && typeof v === 'object' && v.fields && typeof v.fields === 'object',
  )
  if (!tabbed) return Object.entries(schema ?? {})
  return values.flatMap((tab) =>
    tab && tab.fields && typeof tab.fields === 'object' ? Object.entries(tab.fields) : [],
  )
}

const rows = []
for (const dir of readdirSync(NODES).sort()) {
  const basePath = join(NODES, dir, 'base.json')
  if (!existsSync(basePath)) continue
  const base = JSON.parse(readFileSync(basePath, 'utf8'))
  const versions = readdirSync(join(NODES, dir))
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
    .sort(cmp)
  const latest = versions.length ? versions[versions.length - 1] : ''
  const overPath = latest ? join(NODES, dir, latest, 'overrides.json') : null
  const def =
    overPath && existsSync(overPath)
      ? merge(base, JSON.parse(readFileSync(overPath, 'utf8')))
      : base
  const required = []
  const optional = []
  const env = []
  for (const [field, spec] of fieldsOf(def.configSchema)) {
    if (spec && spec.envVarName) env.push(spec.envVarName)
    if (spec && spec.required) {
      const options = Array.isArray(spec.options) ? ' (' + spec.options.join(' | ') + ')' : ''
      // A hidden field is never required: say which values of the field it
      // watches make it show.
      const when =
        spec.showWhen && Array.isArray(spec.showWhen.in)
          ? ' (only when ' + spec.showWhen.field + ' is ' + spec.showWhen.in.join(' | ') + ')'
          : ''
      required.push(field + options + when)
    } else optional.push(field)
  }
  rows.push({
    id: def.id ?? dir,
    version: latest,
    required,
    optional,
    env,
    output: Object.keys(def.outputSchema ?? {}),
  })
}

const cell = (s) => s.split(PIPE).join(BS + PIPE)
const tick = (list) => (list.length ? list.map((f) => T(f)).join(', ') : '—')
const reqCell = (row) =>
  row.required.length
    ? row.required
        .map((part) => {
          const m = /^(\w+)( \(.*\))?$/.exec(part)
          return m ? T(m[1]) + '*' + (m[2] ?? '') : part
        })
        .join('; ')
    : '—'

const head = [
  '# Registry nodes: data fields',
  '',
  'A registry (marketplace) node is placed with ' + T('type') + ' = the node id below and',
  T('version') + ' = its installed version, or the Ver column when it is not installed yet.',
  'This table is generated from the node definitions; for an installed node ' + T('GET /nodes'),
  'is still the live answer, and it carries the full ' + T('configSchema') + ' for anything',
  'this table abbreviates.',
  '',
  'Regenerate it with ' + T('node scripts/build-registry-nodes.mjs') + ' after a node',
  'changes; do not edit it by hand.',
  '',
  '| Column | Meaning |',
  '| --- | --- |',
  '| Required | fields marked ' +
    T('*') +
    ' must be set; an ' +
    T('action') +
    ' field also lists its exact options |',
  '| Optional | other fields the schema accepts; anything else is passed to the node and ignored |',
  '| Env | the variable the secret field reads at deploy (a workflow variable; the canvas declares it in ' +
    T('runtime.env') +
    ') |',
  '| Output | what downstream ' + T('{{nodeId.field}}') + ' can read |',
  '',
  'Rules that bite:',
  '',
  "- **A node's fields are grouped into tabs, and each field shows only for the actions that use it.**",
  '  The node definition carries a ' + T('showWhen') + ' on such a field; a field that does not',
  '  apply to the chosen action is hidden and is not sent to the node.',
  '- **' +
    T('action') +
    ' options are exact labels** (' +
    T('Send Message') +
    ', not ' +
    T('send_message') +
    ').',
  '- **A secret field carries no value.** Leave it out of ' +
    T('data') +
    ': the node reads the env',
  "  var in the Env column itself. Add that name to the workflow's variables",
  '  (' +
    T('PATCH /workflows/:id') +
    ' ' +
    T('envVars') +
    '; the canvas mirrors it into ' +
    T('runtime.env') +
    ')',
  '  so it has a value in the Worker; a required secret left out saves with a warning',
  '  (' +
    T('Node: Field is required') +
    '), never an error. Never paste a key into ' +
    T('data') +
    '.',
  '- **A node the instance has not installed still saves.** ' + T('GET /marketplace') + ' says',
  '  which are installed; ' + T('source/check') + ', a test session and a deploy refuse the',
  '  workflow until the user installs the node. Place it anyway and report it',
  '  (' + T('node-data.md') + ').',
  '- **Some fields are picky in a way the type does not show.** Slack ' + T('channel') + ' is a',
  '  channel **ID** (' + T('C01234ABCDE') + '), not ' + T('#name') + '.',
  '',
  '| Node | Ver | Required ' + T('data') + ' | Optional ' + T('data') + ' | Env | Output |',
  '| --- | --- | --- | --- | --- | --- |',
]
const body = rows.map(
  (r) =>
    '| ' +
    T(r.id) +
    ' | ' +
    r.version +
    ' | ' +
    cell(reqCell(r)) +
    ' | ' +
    cell(tick(r.optional)) +
    ' | ' +
    tick(r.env) +
    ' | ' +
    tick(r.output) +
    ' |',
)
writeFileSync(OUT, head.concat(body).concat(['']).join('\n'))
console.log('wrote', OUT, rows.length, 'nodes')

/**
 * Links and copy for the home page. Every claim maps to the website facts register in the
 * AwaitStep reference or a v2 release note. The message is provider neutral; Cloudflare is named
 * only where it is the option today: where workflows deploy, and the FAQ on which clouds it runs on.
 */

import { BUILTIN_NODE_COUNT, INTEGRATION_COUNT } from './integrations'

export const META = {
  title: 'AwaitStep: the open-source visual builder for durable workflows',
  description:
    'Design durable workflows on an open-source canvas, write TypeScript where you need it, and deploy to your Cloudflare account. Failed steps retry on their own.',
}

/** Names no AI agents until they ship: the AI steps in the stories are AI model nodes. */
export const HERO = {
  title: 'Durable workflows,',
  /** The headline's second line. */
  titleSecond: 'by design.',
  line: 'Design the steps once. AwaitStep waits for days, retries what fails and picks up right where it stopped.',
  storiesSummary:
    'Four examples play in turn: a refund, a late payment, a new lead and a weekly report. In each, an AI step does part of the work, and the workflow waits as long as it needs to. When a step fails, it is tried again.',
}

export const STACK = {
  label: `${BUILTIN_NODE_COUNT} built-in nodes and ${INTEGRATION_COUNT} integrations, ready to drop in`,
}

/**
 * The canvas and the code of one small workflow, drawn side by side. Each node names the code
 * lines it becomes (`link`), so pointing at one marks the other.
 */
export const PAIR = {
  title: 'Design it, or write it. Same steps.',
  line: 'The canvas and the code edit the same workflow. Switch whenever you like; nothing is lost.',
  /** The canvas, drawn as the dashboard draws it, on a 600 by 560 grid: each node's top-left
      corner, and the `link` that marks it and its lines in the code together. */
  nodes: [
    { link: 'read', name: 'read_cart', kind: 'Step', tone: 'step' as const, x: 170, y: 60, w: 260 },
    {
      link: 'wait',
      name: 'wait_for_purchase',
      kind: 'Wait for Event',
      tone: 'wait' as const,
      note: 'cart-purchased (2 hours)',
      x: 170,
      y: 202,
      w: 260,
    },
    { link: 'done', name: 'purchased', kind: 'Step', tone: 'step' as const, x: 10, y: 440, w: 260 },
    {
      link: 'remind',
      name: 'send_reminder',
      kind: 'Resend',
      tone: 'resend' as const,
      x: 330,
      y: 440,
      w: 260,
    },
  ],
  /** The links between them, with the path label each carries. */
  edges: [
    { d: 'M300 122 L300 194', from: [300, 122] as const, to: [300, 202] as const },
    {
      d: 'M300 295 C300 367, 140 367, 140 432',
      from: [300, 295] as const,
      to: [140, 440] as const,
      label: 'onEvent',
      at: [220, 367] as const,
    },
    {
      d: 'M300 295 C300 367, 460 367, 460 432',
      from: [300, 295] as const,
      to: [460, 440] as const,
      label: 'onTimeout',
      at: [380, 367] as const,
    },
  ],
  /** The workflow file, line by line; a line with a `link` belongs to that node. */
  code: [
    { text: 'export default defineWorkflow<Env>({' },
    { text: "  id: 'abandoned-cart'," },
    { text: '  async run(flow) {' },
    { link: 'read', text: "    const cart = await flow.step('read_cart', readCart)" },
    {
      link: 'wait',
      text: "    const bought = await waitForEventOrTimeout(flow, 'wait_for_purchase', {",
    },
    { link: 'wait', text: "      type: 'cart-purchased'," },
    { link: 'wait', text: "      timeout: '2 hours'," },
    { link: 'wait', text: '    })' },
    { text: "    if (typeof bought === 'symbol') {" },
    { link: 'remind', text: "      await flow.step('send_reminder', retry, () => remind(cart))" },
    { text: '    } else {' },
    { link: 'done', text: "      await flow.step('purchased', () => record(bought))" },
    { text: '    }' },
    { text: '  },' },
    { text: '})' },
  ],
  caption: 'The same workflow on the canvas and in workflow.ts.',
}

/** Steppy, the assistant. Every claim is in the docs' Assistant page. */
export const STEPPY = {
  title: 'Say what should happen. Steppy builds it.',
  line: 'Steppy is AwaitStep’s assistant. Describe a workflow and watch it appear on the canvas.',
  alt: 'Steppy’s chat beside the canvas. The message asks to send an invoice, wait a week and remind the customer. The four nodes Steppy added are marked New.',
  points: [
    {
      title: 'Test, then deploy',
      body: 'Steppy shows the button. Nothing runs or deploys until you press it.',
    },
    {
      title: 'Keep or discard',
      body: 'In a workflow you already have, you decide on each change before it is saved.',
    },
    {
      title: 'Your own model',
      body: 'Connect Anthropic, OpenAI, Google Gemini, DeepSeek or another OpenAI-compatible service.',
    },
  ],
  more: 'Read about Steppy',
  terminal: { line: 'Rather use your terminal?', link: 'Connect Claude Code' },
}

export const LOOP = {
  title: 'From a sketch to work that runs itself.',
  beats: [
    {
      title: 'Build it',
      headline: 'Design it, or write it.',
      body: 'The canvas and the code edit the same steps, so you can switch at any time.',
      points: [
        'Built-in nodes and ready-made integrations',
        'Your own TypeScript inside any step',
        'Templates to start from',
      ],
      alt: 'The AwaitStep canvas: a workflow drawn as connected steps, a sleep and a wait for an event with its two paths.',
    },
    {
      title: 'Test it',
      headline: 'Try it before it ships.',
      body: 'Run one step, or the whole workflow in a sandbox, with a payload you choose.',
      points: [
        'Quick test for a single step',
        'Test sessions run your saved files',
        'Output streams in as it runs',
      ],
      alt: 'A test running under the canvas: the payload it was given, each step ticking off as it finishes, and the output as it streams in.',
    },
    {
      title: 'Ship it',
      headline: 'One page to deploy.',
      body: 'Pick the account, check the settings and see what will change, then deploy.',
      points: [
        'Deploys to your own Cloudflare account',
        'Every deploy is a version',
        'Roll back to an earlier one',
      ],
      alt: 'The deploy page: the account it goes to, the deploy settings, and what the deploy will do before you confirm.',
    },
    {
      title: 'Watch it',
      headline: 'Every step of every run.',
      body: 'See the path a run took, what each step returned, and why one failed.',
      points: [
        'Live status while it runs',
        'Errors and timeouts spelled out',
        'Failures reach your inbox',
      ],
      alt: 'A run page: how long it ran, the version that ran, the path it took and each step with its output.',
    },
  ],
}

/** The cards of the features grid, each drawn with a small picture of the product. */
export const FEATURES = {
  title: 'Made for work that takes time.',
  line: 'Every step is durable. A crash, a deploy or a flaky API never loses your place.',
  retries: {
    title: 'Retries with backoff',
    body: 'A failed step tries again on its own, with the delay and limit you set.',
  },
  waits: {
    title: 'Sleep, or wait for an event',
    body: 'Pause for seconds or up to a year. Wait for an event, with its own path for the timeout.',
  },
  paths: {
    title: 'Parallel paths and try / catch',
    body: 'Run paths side by side, or catch what fails.',
  },
  runs: {
    title: 'A page for every run',
    body: 'Each step, its attempts, its output and the version that ran.',
  },
  versions: {
    title: 'Versions and rollback',
    body: 'Every deploy is a version. Rolling back asks first.',
  },
  alerts: {
    title: 'Failures find you',
    body: 'A failed run lands in your inbox and your email.',
  },
}

export const KINDS = {
  title: 'Long-running work, or a quick request.',
  workflows: {
    title: 'Workflows',
    body: 'Background work that survives restarts and picks up where it stopped.',
    points: [
      'Retries with backoff',
      'Sleep for seconds or up to a year',
      'Wait for an event, with a timeout path',
      'Parallel paths and try / catch',
    ],
  },
  functions: {
    title: 'Functions',
    body: 'A request in, a response out, built and deployed the same way.',
    points: [
      'Your own routes',
      'Steps that retry, inside a request',
      'Choose what it returns',
      'Call it with an access key',
    ],
  },
  more: 'Start from a template, or reuse your own scripts and custom nodes from the Library.',
}

export const TEAMS = {
  title: 'Built for teams, and their agents.',
  line: 'Roles, scoped keys and an MCP server, so people and their agents build in the same place.',
  rows: [
    {
      title: 'Organizations, projects, workspaces',
      body: 'Admin, editor and viewer roles, invites and an audit log.',
    },
    {
      title: 'Access keys scoped to the work',
      body: 'One workspace, or several at once. Start runs from your own systems.',
    },
    {
      title: 'Your agent app',
      body: 'Connect Claude Code, Codex or any MCP app, sign in and approve what it may do. No key to paste.',
    },
  ],
  terminal: {
    install: 'claude mcp add --transport http awaitstep https://awaitstep.example.com/api/mcp',
    connected: 'Signed in. Access approved for one workspace.',
    prompt: 'Email a reminder when a cart sits unpaid for two hours.',
  },
}

export const OPEN_SOURCE = {
  title: 'Open source. Your servers, your data.',
  line: 'Run AwaitStep with Docker, Node or on Cloudflare. Your data stays in your database, and your workflows deploy to your Cloudflare account.',
  facts: [
    { value: 'AGPL-3.0', label: 'Licence' },
    { value: 'SQLite or Postgres', label: 'Database' },
    { value: 'Docker, Node, Workers', label: 'Runs on' },
  ],
  // One command per line; a line ending in a backslash runs on into the next.
  install: `mkdir awaitstep && cd awaitstep
curl -fsSL -o install.sh \\
https://raw.githubusercontent.com/awaitstep/awaitstep/main/scripts/install.sh
bash install.sh`,
}

export const CHANGES_SECTION = {
  title: 'What’s new',
  more: 'Read the changelog',
}

export interface FaqEntry {
  /** Stable, so another page can pick a question without matching its wording. */
  id: string
  q: string
  a: string
}

export const FAQ: readonly FaqEntry[] = [
  {
    id: 'clouds',
    q: 'Which clouds does it run on?',
    a: 'Cloudflare today: your workflows deploy to your own Cloudflare account. More providers are on the way.',
  },
  {
    id: 'where-it-runs',
    q: 'Where does AwaitStep itself run?',
    a: 'Wherever you run it: Docker or Node on your own server with SQLite or Postgres, or Cloudflare Workers with D1 or Postgres.',
  },
  {
    id: 'read-code',
    q: 'Can I read the code?',
    a: 'Yes. Every file AwaitStep generates, before and after you deploy.',
  },
  {
    id: 'write-code',
    q: 'Do I have to write code?',
    a: 'Not for everything. Built-in nodes and integrations need only their fields. Write code when a step needs your own logic.',
  },
  {
    id: 'open-source',
    q: 'Is AwaitStep open source?',
    a: 'Yes, under AGPL-3.0. The SDK, templates, node registry and agent skills are Apache-2.0.',
  },
  {
    id: 'agents',
    q: 'Can my coding agent build with it?',
    a: 'Yes. Connect it over MCP and sign in, or install the skill pack and give it a project access key.',
  },
]

export const CLOSE = {
  statement: 'Get the slow work out of your app.',
}
